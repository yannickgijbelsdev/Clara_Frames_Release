"""The branding of an environment: who may change it, and that nothing strange gets in."""
import pytest

BRAND = {"background": "#0a3a6b", "main": "#1d5fa8", "accent": "#5fa8ff", "text": "#ffffff", "soft": "#d5def0",
         "extra": ["#ffc24b"], "logo": "https://s3.test/bucket/logo.png", "logoRatio": 2.5, "titleFont": "'Outfit', sans-serif"}


def ws_of(c):
    return c.get("/api/workspaces").json()[0]


def test_branding_is_kept_with_the_environment(victim):
    ws = ws_of(victim)
    assert "branding" not in ws
    saved = victim.put(f"/api/workspaces/{ws['id']}/branding", json=BRAND)
    assert saved.status_code == 200, saved.text
    assert ws_of(victim)["branding"] == saved.json()
    assert BRAND.items() <= saved.json().items()
    victim.put(f"/api/workspaces/{ws['id']}", json={"name": "Other name"})
    assert ws_of(victim)["branding"] == saved.json()
    assert victim.delete(f"/api/workspaces/{ws['id']}/branding").status_code == 200
    assert "branding" not in ws_of(victim)


def test_nobody_else_can_change_it(victim, attacker):
    ws = ws_of(victim)
    victim.put(f"/api/workspaces/{ws['id']}/branding", json=BRAND)
    assert attacker.put(f"/api/workspaces/{ws['id']}/branding", json={**BRAND, "main": "#000000"}).status_code == 404
    assert attacker.delete(f"/api/workspaces/{ws['id']}/branding").status_code == 404
    assert ws_of(victim)["branding"]["main"] == BRAND["main"]


@pytest.mark.parametrize("wrong", [
    {"main": "red"}, {"text": "#fff"}, {"extra": ["#ffc24b"] * 9}, {"extra": ["url(x)"]}, {"logo": "javascript:alert(1)"},
    {"logo": "https://x.test/a.png\" onerror=\"x"}, {"titleFont": "x;}</style><script>"}, {"logoPlace": "middle"}, {"logoRatio": -1},
])
def test_only_colours_addresses_and_fonts(victim, wrong):
    assert victim.put(f"/api/workspaces/{ws_of(victim)['id']}/branding", json={**BRAND, **wrong}).status_code == 422
