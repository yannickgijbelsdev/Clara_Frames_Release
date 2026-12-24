"""Message bubbles: only approved messages, and never anything to contact a visitor with."""
import server

FIELDS = [{"key": "naam", "label": "Naam", "type": "text"}, {"key": "bericht", "label": "Bericht", "type": "textarea"},
          {"key": "phone", "label": "Phone", "type": "tel"}, {"key": "gsm_nummer", "label": "Nummer", "type": "text"},
          {"key": "mail", "label": "E-mail", "type": "text"}]


def setup(c, api, text="hello", name_field="naam", text_field="bericht"):
    form = c.post("/api/forms", json={"name": "f", "fields": FIELDS}).json()
    r = api.session().post(f"/api/public/form/{form['public_token']}/submit", json={
        "naam": "Jon", "bericht": text, "phone": "0470123456", "gsm_nummer": "0470999999", "mail": "jon@example.com", "bubble_at": 5})
    assert r.status_code == 200
    el = {"id": "b1", "type": "messages", "x": 0, "y": 0, "w": 10, "h": 10,
          "props": {"formId": form["id"], "nameField": name_field, "textField": text_field}}
    scene = c.post("/api/scenes", json={"name": "s", "elements": [el]}).json()
    return form, r.json()["id"], el, f"/api/public/scene/{scene['public_token']}/messages/b1"


def test_only_after_approval_and_until_taken_off(api, victim):
    form, sub, _, url = setup(victim, api)
    pub = api.session()
    assert pub.get(url).json()["items"] == []
    at = victim.post(f"/api/submissions/{sub}/bubble", json={"on": True}).json()["bubble_at"]
    d = pub.get(url).json()
    assert d["items"] == [{"id": sub, "at": at, "name": "Jon", "text": "hello"}]
    assert d["hold"] is False and d["now"] >= at
    assert victim.get(f"/api/forms/{form['id']}/bubbles", params={"text": "bericht"}).json()["items"][0]["text"] == "hello"
    victim.post(f"/api/submissions/{sub}/bubble", json={"on": False})
    assert pub.get(url).json()["items"] == []


def test_contact_fields_never_come_out(api, victim):
    for field in ("phone", "gsm_nummer", "mail"):
        _, sub, _, url = setup(victim, api, name_field=field)
        victim.post(f"/api/submissions/{sub}/bubble", json={"on": True})
        assert api.session().get(url).json()["items"][0]["name"] == ""
        form, sub, _, url = setup(victim, api, text_field=field)
        victim.post(f"/api/submissions/{sub}/bubble", json={"on": True})
        assert api.session().get(url).json()["items"] == []
        assert [f["key"] for f in victim.get(f"/api/forms/{form['id']}/bubbles").json()["fields"]] == ["naam", "bericht"]


def test_contact_details_inside_the_text_are_masked():
    for secret in ("0470 12 34 56", "0470/12.34.56", "+32 470 12 34 56", "32470123456", "011 22 33 44", "jon.p@example.co.uk"):
        assert server._for_screen(f"bel {secret} aub") == "bel \u2022\u2022\u2022 aub", secret
    for fine in ("Tot 24/12/2026 om 20:00", "Al 10 000 euro opgehaald", "31/12/2026 20:00", "Top 2000, nummer 1", "2026 - 2027"):
        assert server._for_screen(fine) == fine


def test_field_names_that_only_look_private_are_allowed():
    fields = [{"key": k, "label": k, "type": "text"} for k in ("hotel", "stelling", "voornaam", "wens")]
    assert len(server._bubble_fields({"fields": fields})) == 4


def test_not_for_other_accounts_or_elements(api, victim, attacker):
    form, sub, el, url = setup(victim, api)
    assert attacker.post(f"/api/submissions/{sub}/bubble", json={"on": True}).status_code == 404
    assert attacker.get(f"/api/forms/{form['id']}/bubbles").status_code == 404
    victim.post(f"/api/submissions/{sub}/bubble", json={"on": True})
    assert api.session().get(url.replace("/b1", "/other")).status_code == 404
    for fid in (form["id"], {"$ne": None}):
        s = attacker.post("/api/scenes", json={"name": "s", "elements": [{**el, "props": {**el["props"], "formId": fid}}]}).json()
        assert api.session().get(f"/api/public/scene/{s['public_token']}/messages/b1").json()["items"] == []


def test_in_an_overlay_and_in_a_flow(api, victim):
    _, sub, el, _ = setup(victim, api)
    victim.post(f"/api/submissions/{sub}/bubble", json={"on": True})
    p = victim.post("/api/pancartes", json={"name": "p", "elements": [{**el, "id": "b2"}]}).json()
    f = victim.post("/api/flows", json={"name": "f", "pancarte_ids": [p["id"]]}).json()
    s = victim.post("/api/scenes", json={"name": "s", "flows": [{"flow_id": f["id"]}]}).json()
    for path in (f"overlay/{p['public_token']}", f"scene/{s['public_token']}"):
        assert api.session().get(f"/api/public/{path}/messages/b2").json()["items"][0]["text"] == "hello"


def test_a_long_message_stays_whole(api, victim):
    text = "groetjes " * 500 + "einde"
    _, sub, _, url = setup(victim, api, text=text)
    victim.post(f"/api/submissions/{sub}/bubble", json={"on": True})
    assert api.session().get(url).json()["items"][0]["text"] == text
