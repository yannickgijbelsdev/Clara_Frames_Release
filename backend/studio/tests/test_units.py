import pytest

from clara_studio.devices import pick_caps
from clara_studio.engine import Engine, Problem
from clara_studio.config import Store
from clara_studio.gst import quote
from clara_studio.outputs import clean, rtmp_location, srt_location


def test_camera_mode_with_enough_frames_wins_over_uncompressed():
    modes = [("video/x-raw", 1920, 1080, 5), ("image/jpeg", 1920, 1080, 30), ("video/x-raw", 640, 480, 30)]
    assert pick_caps(modes, 1920, 1080, 25) == 1


def test_camera_mode_uncompressed_wins_when_equal():
    modes = [("image/jpeg", 1280, 720, 60), ("video/x-raw", 1280, 720, 60), ("video/x-raw", 1920, 1080, 60)]
    assert pick_caps(modes, 1280, 720, 50) == 1


def test_camera_mode_skips_what_it_cannot_read():
    assert pick_caps([("video/x-h264", 1920, 1080, 30)], 1920, 1080, 25) is None
    assert pick_caps([], 1920, 1080, 25) is None


def test_rtmp_location():
    assert rtmp_location("rtmp://a.rtmp.youtube.com/live2/", " abc ") == "rtmp://a.rtmp.youtube.com/live2/abc"
    for url, key in (("https://example.com", "k"), ("rtmp://", "k"), ("rtmp://host/app", "")):
        with pytest.raises(ValueError):
            rtmp_location(url, key)


def test_srt_location():
    assert srt_location("srt://host:9000", "a/b") == "srt://host:9000?streamid=a%2Fb"
    assert srt_location("srt://host:9000?latency=200", "") == "srt://host:9000?latency=200"
    with pytest.raises(ValueError):
        srt_location("srt://host", "")


def test_errors_never_show_the_stream_key():
    text = clean("Failed rtmp://host/app/geheim123 (geheim123)", {"key": "geheim123"})
    assert "geheim123" not in text


def test_text_cannot_add_elements_to_a_pipeline():
    assert quote('a" ! filesink location="x') == '"a\\" ! filesink location=\\"x"'


def test_only_overlays_of_clara_frames(tmp_path):
    engine = Engine(Store(tmp_path / "config.json"))
    for url in ("https://example.com/api/public/scene/abc/overlay", "file:///etc/passwd", None,
                "https://frames.koodh.com/dashboard", "https://frames.koodh.com@evil.com/api/public/scene/a/overlay"):
        with pytest.raises(Problem):
            engine.add_overlay("x", url)


def test_a_damaged_config_is_kept_aside(tmp_path):
    path = tmp_path / "config.json"
    path.write_text("{oops")
    assert Store(path).load()["format"] == "1080p25"
    assert (tmp_path / "config.damaged.json").read_text() == "{oops"


def test_the_stream_key_is_saved_but_not_shown(tmp_path):
    engine = Engine(Store(tmp_path / "config.json"))
    engine.save_output(kind="rtmp", name="YouTube", url="rtmp://host/live", key="geheim")
    assert "geheim" in (tmp_path / "config.json").read_text()
    assert "geheim" not in str(engine.state())
    out = engine.state()["outputs"][0]
    assert out["has_key"] and out["state"] == "stopped"
    engine.save_output(id=out["id"], name="YT", url="rtmp://host/live", key="")
    assert engine.conf["outputs"][0]["key"] == "geheim"
