"""One account must never reach the data of another, also not through a public link."""
import server

EL = {"id": "e1", "type": "api_field", "x": 0, "y": 0, "w": 10, "h": 10}


def make_source(c, text="victim song"):
    c.post("/api/sources/live", json={"workspace_id": "w", "title": text})
    return c.get("/api/sources/live", params={"workspace_id": "w"}).json()["id"]


def scene(c, **kw):
    r = c.post("/api/scenes", json={"name": "s", **kw})
    assert r.status_code == 200, r.text
    return r.json()


def test_other_users_objects_are_not_found(victim, attacker):
    s = scene(victim)
    p = victim.post("/api/pancartes", json={"name": "p"}).json()
    f = victim.post("/api/flows", json={"name": "f"}).json()
    fo = victim.post("/api/forms", json={"name": "fo"}).json()
    for path, body in ((f"scenes/{s['id']}", {"name": "x"}), (f"pancartes/{p['id']}", {"name": "x"}),
                       (f"flows/{f['id']}", {"name": "x"}), (f"forms/{fo['id']}", {"name": "x"})):
        assert attacker.get(f"/api/{path}").status_code == 404
        assert attacker.put(f"/api/{path}", json=body).status_code == 404
        attacker.delete(f"/api/{path}")
        assert victim.get(f"/api/{path}").status_code == 200


def test_source_of_other_user_by_id(api, victim, attacker):
    sid = make_source(victim)
    s = scene(attacker, elements=[{**EL, "props": {"name": "n", "sourceId": sid, "fieldKey": "title"}}])
    t = s["public_token"]
    pub = api.session()
    for path in ("data.json", "values.json", "element/e1.txt", "element/e1.json", "data.xml"):
        assert "victim song" not in pub.get(f"/api/public/scene/{t}/{path}").text


def test_source_of_other_user_by_operator_injection(api, victim, attacker):
    make_source(victim)
    s = scene(attacker, elements=[{**EL, "props": {"name": "n", "sourceId": {"$ne": None}, "fieldKey": "title"}}])
    pub = api.session()
    for path in ("data.json", "values.json", "element/e1.txt"):
        r = pub.get(f"/api/public/scene/{s['public_token']}/{path}")
        assert r.status_code == 200 and "victim song" not in r.text


def test_flow_of_other_user(api, victim, attacker):
    p = victim.post("/api/pancartes", json={"name": "victim card"}).json()
    f = victim.post("/api/flows", json={"name": "victim flow", "pancarte_ids": [p["id"]]}).json()
    for fid in (f["id"], {"$ne": None}):
        s = scene(attacker, flows=[{"flow_id": fid}])
        r = api.session().get(f"/api/public/scene/{s['public_token']}/overlay")
        assert r.status_code == 200
        assert "victim flow" not in r.text and "victim card" not in r.text
        assert api.session().get(f"/api/public/scene/{s['public_token']}/version").status_code == 200


def test_own_flow_and_source_still_work(api, victim):
    sid = make_source(victim, "my song")
    p = victim.post("/api/pancartes", json={"name": "my card", "elements": [
        {**EL, "props": {"sourceId": sid, "fieldKey": "title"}}]}).json()
    f = victim.post("/api/flows", json={"name": "my flow", "pancarte_ids": [p["id"]]}).json()
    s = scene(victim, flows=[{"flow_id": f["id"]}],
              elements=[{**EL, "props": {"name": "n", "sourceId": sid, "fieldKey": "title"}}])
    pub, t = api.session(), s["public_token"]
    html = pub.get(f"/api/public/scene/{t}/overlay").text
    assert "my flow" in html and "my card" in html
    assert pub.get(f"/api/public/scene/{t}/values.json").json() == {f"{sid}:title": "my song"}
    assert pub.get(f"/api/public/scene/{t}/data.json").json() == [{"n": "my song"}]
    assert pub.get(f"/api/public/overlay/{p['public_token']}/values.json").json() == {f"{sid}:title": "my song"}


def test_public_output_has_no_account_ids(api, victim):
    f = victim.post("/api/flows", json={"name": "f"}).json()
    s = scene(victim, flows=[{"flow_id": f["id"]}])
    uid = victim.get("/api/auth/me").json()["id"]
    for path in ("overlay", "settings"):
        assert uid not in api.session().get(f"/api/public/scene/{s['public_token']}/{path}").text


def test_fonts_of_other_user(api, victim, attacker):
    uid = victim.get("/api/auth/me").json()["id"]

    async def go():
        await server.db.fonts.insert_one({"id": "f1", "user_id": uid, "workspace_id": "w",
                                          "family": "VictimFont", "url": "https://s3.test/a.woff2", "format": "woff2"})
    api.db(go)
    s = scene(attacker, workspace_id="w")
    assert "VictimFont" not in api.session().get(f"/api/public/scene/{s['public_token']}/overlay").text
    s = scene(victim, workspace_id="w")
    assert "VictimFont" in api.session().get(f"/api/public/scene/{s['public_token']}/overlay").text


def ticker_setup(victim, element_fields):
    form = victim.post("/api/forms", json={"name": "f", "fields": [
        {"key": "msg", "label": "Message", "type": "text"}, {"key": "phone", "label": "Phone", "type": "tel"}]}).json()
    victim.post(f"/api/public/form/{form['public_token']}/submit", json={"msg": "hello", "phone": "0470123456"})
    sub = victim.get("/api/submissions").json()[0]
    victim.post(f"/api/submissions/{sub['id']}/ticker", json={"on": True})
    s = scene(victim, elements=[{**EL, "type": "ticker", "props": {"formId": form["id"], "fields": element_fields}}])
    return form, s["public_token"]


def test_ticker_shows_only_the_chosen_fields(api, victim):
    form, t = ticker_setup(victim, ["msg"])
    url, pub = f"/api/public/scene/{t}/ticker/{form['id']}", api.session()
    assert pub.get(url, params={"fields": "msg"}).json() == {"items": ["hello"]}
    for params in ({}, {"fields": "phone"}, {"fields": "msg,phone"}):
        assert "0470123456" not in pub.get(url, params=params).text


def test_ticker_only_for_forms_in_the_scene(api, victim):
    form, _ = ticker_setup(victim, ["msg"])
    empty = scene(victim)
    r = api.session().get(f"/api/public/scene/{empty['public_token']}/ticker/{form['id']}")
    assert "hello" not in r.text
