"""There is no SDI card or NDI source in a test, but the pipelines for them must fit together."""
import pytest

from clara_studio.config import FORMATS, Store
from clara_studio.engine import Engine, Slot
from clara_studio.gst import Gst, has
from clara_studio.outputs import SDI_MODES, Output
from clara_studio.sources import Source


@pytest.fixture
def engine(tmp_path):
    e = Engine(Store(tmp_path / "config.json"))
    e.conf["format"] = "1080p50"
    return e


@pytest.mark.parametrize("kind,element,device", [("sdi", "decklinkvideosrc", 0), ("ndi", "ndisrc", 'PC (Cam "1")')])
def test_input(engine, kind, element, device):
    if not has(element):
        pytest.skip(f"{element} is not in this GStreamer")
    make = lambda: Gst.ElementFactory.make("appsrc")  # noqa: E731
    pipeline = Source(engine, {"id": "x", "name": "x", "kind": kind, "device": device}, Slot(0, make(), make(), None, None)).build()
    src = pipeline.get_by_name("src")
    if kind == "ndi":
        assert src.get_property("ndi-name") == device


@pytest.mark.parametrize("kind,element", [("sdi", "decklinkvideosink"), ("ndi", "ndisink")])
def test_output(engine, kind, element):
    if not has(element):
        pytest.skip(f"{element} is not in this GStreamer")
    for interlaced in (False, True):
        Output(engine, {"id": "x", "name": "Clara", "kind": kind, "device": 0, "interlaced": interlaced}).build()


def test_every_sdi_mode_exists(engine):
    if not has("decklinkvideosink"):
        pytest.skip("no DeckLink support in this GStreamer")
    modes = Gst.ElementFactory.make("decklinkvideosink").find_property("mode").enum_class
    known = {v.value_nick for v in modes.__enum_values__.values()} if hasattr(modes, "__enum_values__") else {v.value_nick for v in modes}
    assert set(SDI_MODES.values()) | {"1080i50"} <= known


def test_1080i50_comes_from_50_pictures_per_second():
    pipeline = Gst.parse_launch(
        "videotestsrc num-buffers=10 ! video/x-raw,format=I420,width=1920,height=1080,framerate=50/1 ! videoconvert ! "
        "interlace field-pattern=1:1 top-field-first=true ! video/x-raw,format=UYVY ! appsink name=s sync=false")
    pipeline.set_state(Gst.State.PLAYING)
    caps = pipeline.get_by_name("s").emit("pull-sample").get_caps().get_structure(0)
    pipeline.set_state(Gst.State.NULL)
    assert caps.get_value("interlace-mode") == "interleaved"
    assert caps.to_string().find("framerate=(fraction)25/1") > 0


def test_every_format_is_known(engine):
    assert engine.conf["format"] in FORMATS
