"""vMix: cuts by hand, sound and automatic cuts, against a small stand-in for vMix."""
import socketserver
import threading
import time
from urllib.parse import parse_qs

import pytest

from clara_studio import vmix as vmix_module
from clara_studio.engine import Problem
from clara_studio.vmix import decibels, read
from test_broadcast import engine, wait_for  # noqa: F401

QUIET, TALK = "0.0001", "0.2"


class FakeVmix(socketserver.ThreadingTCPServer):
    allow_reuse_address = daemon_threads = True

    def __init__(self):
        super().__init__(("127.0.0.1", 0), Handler)
        self.live, self.black, self.functions = 1, False, []
        self.sound = {"a": QUIET, "b": QUIET}
        self.muted = set()
        threading.Thread(target=self.serve_forever, daemon=True).start()

    def xml(self):
        inputs = [("cam-a", "Camera", "Capture"), ("cam-b", "Camera <b>", "Capture"), ("wide", "Wide", "NDI"), ("a", "Mic A", "Audio"), ("b", "Mic B", "Audio")]
        rows = "".join(
            f'<input key="{k}" number="{n}" type="{t}" title="{title.replace("<", "&lt;")}" state="Running" '
            + (f'muted="{k in self.muted}" volume="100" meterF1="{self.sound[k]}" meterF2="0"' if t == "Audio" else "") + f">{title.replace('<', '&lt;')}é</input>"
            for n, (k, title, t) in enumerate(inputs, 1))
        return (f"<vmix><version>28.0.0.39</version><inputs>{rows}</inputs><preview>2</preview><active>{self.live}</active>"
                f'<fadeToBlack>{self.black}</fadeToBlack><mix number="2"><active>5</active></mix></vmix>\r\n').encode()


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        self.wfile.write(b"VERSION OK 28.0.0.39\r\n")
        for line in self.rfile:
            word, _, rest = line.decode().strip().partition(" ")
            if word == "XML":
                body = self.server.xml()
                self.wfile.write(f"XML {len(body)}\r\n".encode() + body)
            elif word == "FUNCTION":
                name, _, query = rest.partition(" ")
                key = parse_qs(query).get("Input", [""])[0]
                self.server.functions.append((name, key))
                if name in ("CutDirect", "Fade"):
                    self.server.live = ["cam-a", "cam-b", "wide"].index(key) + 1
                self.wfile.write(f"FUNCTION OK {name}\r\n".encode())


@pytest.fixture
def vmix(monkeypatch):
    server = FakeVmix()
    monkeypatch.setattr(vmix_module, "PORT", server.server_address[1])
    monkeypatch.setattr(vmix_module, "RETRY", 0.2)
    yield server
    server.shutdown()


def test_reading():
    assert decibels("0.1") == decibels("0,1") == -20 and decibels("0") == decibels("x") == decibels(None) == -90
    with pytest.raises(ValueError):
        read(b"<html/>")


def test_a_cut_by_hand_pauses_everything_automatic(vmix, engine):  # noqa: F811
    assert wait_for(lambda: engine.state()["vmix"]["connected"])
    state = engine.state()["vmix"]
    assert [(i["id"], i["name"]) for i in state["inputs"] if i["sound"]] == [("a", "Mic A"), ("b", "Mic B")]
    assert state["live"] == "cam-a" and not engine.hands_on     # connecting is not a cut

    with pytest.raises(Problem):
        engine.set_vmix(on=True)
    engine.set_vmix(links={"a": "cam-a", "b": "cam-b", "gone": "cam-a"}, wide="wide", min_shot=1)
    engine.set_vmix(on=True)
    vmix.sound["b"] = TALK
    assert wait_for(lambda: vmix.functions == [("CutDirect", "cam-b")], 5)
    time.sleep(0.5)
    assert not engine.hands_on                                  # its own cut does not count

    vmix.live = 3                                               # somebody cuts in vMix
    assert wait_for(lambda: engine.hands_on, 2)
    assert engine.state()["paused_until"] > time.time() + 290
    time.sleep(1.5)
    assert len(vmix.functions) == 1 and engine.state()["vmix"]["on"]

    engine.end_pause()                                          # the five minutes are over
    assert wait_for(lambda: vmix.functions[1:] == [("CutDirect", "cam-b")], 5)
    assert not engine.hands_on and engine.state()["paused_until"] is None


def test_black_and_muted_microphones(vmix, engine):  # noqa: F811
    assert wait_for(lambda: engine.state()["vmix"]["connected"])
    engine.set_vmix(links={"b": "cam-b"}, min_shot=1, on=True)
    vmix.muted.add("b")
    vmix.sound["b"] = TALK
    time.sleep(1.5)
    assert vmix.functions == [] and "b" not in engine.levels()
    vmix.black = True
    assert wait_for(lambda: engine.hands_on, 2)
    engine.end_pause()
    vmix.muted.clear()
    time.sleep(1.5)
    assert vmix.functions == []


def test_vmix_that_stops_and_comes_back(vmix, engine):  # noqa: F811
    assert wait_for(lambda: engine.state()["vmix"]["connected"])
    engine.set_vmix(host="nobody.invalid")
    assert wait_for(lambda: not engine.state()["vmix"]["connected"])
    with pytest.raises(Problem):
        engine.set_vmix(links={})
    with pytest.raises(Problem):
        engine.set_vmix(host="a b;c")
    vmix.live = 2                                               # nobody saw this, so it is not a cut
    engine.set_vmix(host="127.0.0.1")
    assert wait_for(lambda: engine.state()["vmix"]["connected"], 10)
    assert not engine.hands_on


def test_a_show_cuts_in_vmix(vmix, engine):  # noqa: F811
    assert wait_for(lambda: engine.state()["vmix"]["connected"])
    assert {"id": "cam-b", "name": "Camera <b>", "picture": True, "sound": False} in engine.usable()["vmix"]
    engine.set_vmix(links={"a": "cam-a"}, on=True)
    assert engine.cue("camera", "cut", "cam-b", vmix=True) == {}
    assert wait_for(lambda: vmix.functions == [("CutDirect", "cam-b")], 2)
    time.sleep(0.5)
    assert not engine.hands_on and not engine.state()["vmix"]["on"]     # not a cut by hand, and the show decides now
    engine.cue("camera", "cut", "wide", vmix=True, fade=True)
    engine.cue("sound", "off", "a", vmix=True)
    engine.cue("sound", "volume", "a", vmix=True, volume=40)
    engine.cue("broadcast", "on", "recording", vmix=True)
    assert wait_for(lambda: vmix.functions[1:] == [("Fade", "wide"), ("AudioOff", "a"), ("SetVolume", "a"), ("StartRecording", "")], 2)
    engine.cue("camera", "follow", vmix=True)
    assert engine.state()["vmix"]["on"]
    for wrong in ("gone", "a&Function=Quit"):
        with pytest.raises(Problem):
            engine.cue("camera", "cut", wrong, vmix=True)
    vmix.live = 1
    assert wait_for(lambda: engine.hands_on, 2)
    assert engine.cue("camera", "cut", "cam-b", vmix=True) == {"busy": True}
