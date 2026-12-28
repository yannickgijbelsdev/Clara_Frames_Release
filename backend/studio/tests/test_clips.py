"""Conversations are recorded by themselves, and written down."""
import json
import shutil
import subprocess
import time
import wave
from pathlib import Path

import pytest

from clara_studio import clips, speech
from clara_studio.clips import Talk
from clara_studio.config import config_dir
from clara_studio.engine import Problem
from clara_studio.speech import RATE, add_speakers, captions, srt, words_of
from test_broadcast import engine, probe, serve, sound_after_picture, sync_video, wait_for  # noqa: F401

LOUD, SOFT = -20, -70


def hear(talk, script, people=2, start=0.0):
    """`script` is a list of (seconds, microphones that hear a voice). Returns [(moment, started or ended)]."""
    now, out = start, []
    for seconds, speaking in script:
        for _ in range(round(seconds * 10)):
            now += 0.1
            found = talk.look(now, {m: LOUD if m in speaking else SOFT for m in "ab"}, -40, people, 30, 20)
            if found is not None:
                out.append((round(now), found))
    return out


def test_what_a_conversation_is():
    assert hear(Talk(), [(300, "a"), (60, "")]) == []                                   # a presenter alone
    assert hear(Talk(), [(10, "a"), (40, ""), (10, "b"), (30, "")]) == []               # two people, but far apart
    assert hear(Talk(), [(60, "a"), (0.3, "b"), (60, "a")]) == []                       # a cough
    assert hear(Talk(), [(10, "a"), (5, "b"), (15, ""), (5, "a"), (40, "")]) == [(11, True), (56, False)]
    assert hear(Talk(), [(5, ""), (60, "a"), (60, "")], people=1) == [(6, True), (86, False)]   # alone is fine here
    twice = [(5, "a"), (5, "b"), (30, "")]
    assert [f for _, f in hear(Talk(), twice + twice)] == [True, False, True, False]


def test_a_neighbouring_microphone_is_no_conversation():
    talk = Talk()
    for i in range(600):
        assert talk.look(i / 10, {"a": -15, "b": -30}, -40, 2, 30, 20) is None


def test_words_and_subtitles():
    words = words_of([" Go", "ed", "en", "dag", ".", " Hal", "lo", "."], [0, .2, .3, .4, 1.5, 2, 2.2, 2.4], [.2] * 8, 10)
    assert [w["text"] for w in words] == ["Goedendag.", "Hallo."]
    assert (words[0]["start"], words[0]["end"], words[1]["start"]) == (10, 10.6, 12)
    add_speakers(words, [(t / 10, [-20, -60] if t < 115 else [-60, -20]) for t in range(90, 140)])
    assert [w["speaker"] for w in words] == [0, 1]
    found = captions(words)
    assert [c["text"] for c in found] == ["Goedendag.", "Hallo."]
    assert srt(found, 9).startswith("1\n00:00:01,000 --> 00:00:02,000\nGoedendag.\n\n2\n00:00:03,000")
    assert srt(found, 11.5).startswith("1\n00:00:00,500")

    long = [{"text": f"woord{i}", "start": i / 5, "end": i / 5 + .2, "speaker": 0} for i in range(100)]
    found = captions(long)
    assert all(len(speech.lines(c["text"])) <= 2 and c["end"] - c["start"] <= 6.01 for c in found)
    assert " ".join(c["text"] for c in found) == " ".join(w["text"] for w in long)
    assert all(a["end"] <= b["start"] for a, b in zip(found, found[1:]))


@pytest.fixture
def talk_page(tmp_path):
    """Two people who speak in turns, each with a microphone and a camera that shows whether they speak."""
    sound = Path(__file__).parent / "talk.ogg"
    for i, colour in enumerate(("red", "blue")):
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", f"color={colour}:s=1280x720:r=25", "-i", str(sound),
                        "-af", f"adelay=4000:all=1,pan=mono|c0=c{i},apad", "-c:v", "libx264", "-preset", "ultrafast", "-g", "25", "-c:a", "aac",
                        "-t", "70", "-f", "mpegts", str(tmp_path / f"{i}.ts")], check=True)
    server = serve(tmp_path)
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()


def saved(engine):  # noqa: F811
    return engine.state()["clips"]["saved"]


def test_a_conversation_is_recorded_and_written_down(engine, talk_page, monkeypatch):  # noqa: F811
    monkeypatch.setattr(clips, "fetch_model", lambda *a: speech.fetch_model(config_dir() / "speech"))
    with pytest.raises(Problem, match="camera"):
        engine.set_clips(on=True)
    a, b = (engine.add_input("url", name, device=f"{talk_page}/{i}.ts") for i, name in enumerate(("Anna: 1", "Bert")))
    with pytest.raises(Problem):
        engine.set_clips(on=True)
    engine.set_auto_cut(links={a: a, b: b})
    engine.set_clips(on=True, quiet=5)
    assert engine.state()["clips"]["cameras"] == [a, b]
    assert wait_for(lambda: engine.state()["clips"]["since"], 40)
    assert not saved(engine)
    assert wait_for(lambda: saved(engine), 90)
    item = saved(engine)[0]
    assert item["cameras"] == 2 and item["seconds"] > 25
    engine.set_clips(on=False)
    folder, details = engine.clips.saved[item["id"]]
    for camera in details["cameras"]:
        streams = probe(folder / camera["file"])
        assert streams["h264"]["width"] == 1280 and float(streams["h264"]["duration"]) > 25 and "aac" in streams
    assert {c["file"] for c in details["cameras"]} == {"1 Anna 1.mp4", "2 Bert.mp4"}
    with wave.open(str(folder / "sound.wav")) as f:
        assert abs(f.getnframes() / RATE - item["seconds"]) < 1

    assert wait_for(lambda: saved(engine)[0]["state"] == "ready", 240), (saved(engine), (config_dir() / "speech.log").read_text())
    text = engine.conversation_text(item["id"])
    print(*[f"{t['start']:6.2f} {t['speaker']}: {t['text']}" for t in text], sep="\n")
    said = {name: " ".join(t["text"] for t in text if t["speaker"] == name).lower() for name in ("Anna: 1", "Bert")}
    assert "studio" in said["Anna: 1"] and "luister elke dag" in said["Bert"] and "februari" in said["Bert"]
    assert "februari" not in said["Anna: 1"]
    # The subtitle comes when the voice is heard in the video itself.
    first = details["cameras"][0]
    volume = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(folder / first["file"]), "-af", "silencedetect=n=-35dB:d=0.3", "-f", "null", "-"],
                            capture_output=True, text=True).stderr
    voice = float(volume.split("silence_end: ")[1].split()[0])
    subtitle = (folder / first["file"]).with_suffix(".srt").read_text("utf-8").splitlines()[1]
    seconds = int(subtitle[3:5]) * 60 + float(subtitle[6:12].replace(",", "."))
    print("voice at", voice, "subtitle at", seconds)
    assert abs(voice - seconds) < 0.6

    engine.delete_conversation(item["id"])
    assert not folder.exists() and not saved(engine)
    with pytest.raises(Problem):
        engine.conversation_text(item["id"])


def test_picture_and_sound_of_a_conversation_stay_together(engine, tmp_path, monkeypatch):  # noqa: F811
    monkeypatch.setattr("clara_studio.autocut.TALKED", 0)
    monkeypatch.setattr(clips, "SHORTEST", 3)
    sync_video(tmp_path / "sync.ts")
    server = serve(tmp_path)
    cam = engine.add_input("url", "Sync", device=f"http://127.0.0.1:{server.server_port}/sync.ts")
    engine.set_talk(mics=[cam])
    engine.set_clips(on=True)
    assert wait_for(lambda: engine.state()["clips"]["since"], 20)
    time.sleep(8)
    engine.set_clips(on=False)
    assert wait_for(lambda: saved(engine), 20)
    server.shutdown()
    folder, details = next(iter(engine.clips.saved.values()))
    assert max(map(abs, sound_after_picture(folder / details["cameras"][0]["file"]))) <= 0.06


def test_a_recording_that_was_cut_off_is_finished_later(engine):  # noqa: F811
    root = engine.clips.root
    old, broken = root / "old", root / "broken"
    for folder in (old, broken):
        folder.mkdir(parents=True)
    (old / "1 Anna.mp4").write_bytes(b"")
    details = {"id": "x", "started": round(time.time()), "seconds": 0, "state": "recording", "error": "", "cameras": [], "mics": []}
    (old / "conversation.json").write_text(json.dumps(details))
    (broken / "conversation.json").write_text("{")
    engine.clips._loaded = None
    assert wait_for(lambda: saved(engine))
    assert [(s["id"], s["cameras"]) for s in saved(engine)] == [("x", 1)]
    assert saved(engine)[0]["state"] in ("waiting", "writing", "failed")


def test_old_recordings_are_thrown_away(engine):  # noqa: F811
    engine.clips.stop()
    now = time.time()
    for name, age, state in (("new", 1, "ready"), ("old", 20, "ready"), ("busy", 20, "waiting")):
        folder = engine.clips.root / name
        folder.mkdir(parents=True)
        clips.Clips._write(folder, {"id": name, "started": now - age * 86400, "seconds": 9, "state": state, "error": "", "cameras": [], "mics": []})
    other = engine.clips.root / "my own folder"
    other.mkdir()
    engine.conf["clips"]["keep_days"] = 0
    engine.clips._loaded, engine.clips._cleaned = None, float("-inf")
    engine.clips._keep_list()
    assert set(engine.clips.saved) == {"new", "old", "busy"}
    engine.conf["clips"]["keep_days"] = 14
    engine.clips._keep_list()
    assert set(engine.clips.saved) == {"new", "busy"} and other.exists()
    shutil.rmtree(engine.clips.root)
