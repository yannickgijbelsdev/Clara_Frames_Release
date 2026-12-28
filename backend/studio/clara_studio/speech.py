"""Writes down what was said in a recording, on this computer and for free.

Runs as a program of its own (python -m clara_studio.speech <model folder> <conversation folder>), so the
broadcast never waits for it and a crash in here cannot take the broadcast along."""
import csv
import hashlib
import json
import os
import shutil
import sys
import tarfile
import urllib.request
import wave
from pathlib import Path

RATE = 16000
# Parakeet TDT 0.6B v3 by NVIDIA (CC-BY-4.0): 25 languages with Dutch, and the time of every word.
MODEL = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8"
MODEL_URL = f"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/{MODEL}.tar.bz2"
MODEL_HASH = "45894326b0394a80b928be7f80dad937e94275acd0ebbd8de356c95f4d539f9d"
SHORTEST_PIECE, LONGEST_PIECE = 12, 24      # seconds that are recognised at once

LINE = 42               # characters on one line of a subtitle
LONGEST_CAPTION = 6     # seconds
PAUSE = 0.7             # a longer silence starts a new subtitle


def fetch_model(folder: Path, progress=lambda part: None, stopped=lambda: False) -> Path:
    """The folder with the model. Downloads it the first time (about 490 MB)."""
    target = folder / MODEL
    if target.is_dir():
        return target
    folder.mkdir(parents=True, exist_ok=True)
    packed, unpacked = folder / "download.part", folder / "unpacked"
    digest, done = hashlib.sha256(), 0
    try:
        with urllib.request.urlopen(MODEL_URL, timeout=30) as answer, open(packed, "wb") as out:
            size = int(answer.headers.get("Content-Length") or 0)
            while piece := answer.read(1 << 20):
                if stopped():
                    raise RuntimeError("The download was stopped")
                out.write(piece)
                digest.update(piece)
                done += len(piece)
                progress(done / size if size else 0)
        if digest.hexdigest() != MODEL_HASH:
            raise RuntimeError("The download of the speech recognition is damaged")
        shutil.rmtree(unpacked, ignore_errors=True)
        with tarfile.open(packed) as tar:
            tar.extractall(unpacked, filter="data")
        os.replace(unpacked / MODEL, target)
    finally:
        packed.unlink(missing_ok=True)
        shutil.rmtree(unpacked, ignore_errors=True)
    return target


def pieces(sound):
    """(start, sound) of pieces that are short enough, cut where it is most quiet."""
    import numpy as np
    start, step = 0, RATE // 5
    while start < len(sound):
        end = len(sound)
        if end - start > LONGEST_PIECE * RATE:
            search = sound[start + SHORTEST_PIECE * RATE:start + LONGEST_PIECE * RATE]
            loudness = (search[:len(search) // step * step].reshape(-1, step) ** 2).mean(axis=1)
            end = start + SHORTEST_PIECE * RATE + int(np.argmin(loudness)) * step + step // 2
        piece = sound[start:end]
        if np.abs(piece).max() > 0.003:     # -50 dB: only noise
            yield start / RATE, piece
        start = end


def words_of(tokens, times, lengths, start: float) -> list:
    """A token is a part of a word. The first part of a word begins with a space."""
    words = []
    for i, (token, at) in enumerate(zip(tokens, times)):
        length = lengths[i] if i < len(lengths) else 0.1
        begins = token[:1] in (" ", "\u2581")
        part = token.lstrip(" \u2581")
        if begins or not words:
            words.append({"text": "", "start": start + at, "end": 0})
        words[-1]["text"] += part
        if any(c.isalnum() for c in part) or not words[-1]["end"]:   # a full stop comes when the voice is long gone
            words[-1]["end"] = start + at + max(length, 0.08)
    return [{"text": w["text"], "start": round(w["start"], 2), "end": round(w["end"], 2)} for w in words if w["text"]]


def recognise(model: Path, sound) -> list:
    import sherpa_onnx
    recogniser = sherpa_onnx.OfflineRecognizer.from_transducer(
        **{part: str(model / f"{part}.int8.onnx") for part in ("encoder", "decoder", "joiner")},
        tokens=str(model / "tokens.txt"), num_threads=max(1, min(4, (os.cpu_count() or 2) // 4)), model_type="nemo_transducer")
    words = []
    for start, piece in pieces(sound):
        stream = recogniser.create_stream()
        stream.accept_waveform(RATE, piece)
        recogniser.decode_stream(stream)
        found = stream.result
        words += words_of(found.tokens, found.timestamps, found.durations, start)
    return words


def add_speakers(words: list, levels: list):
    """`levels` holds (seconds, dB per microphone). A word belongs to the microphone that heard it loudest."""
    at = 0
    for word in words:
        while at < len(levels) and levels[at][0] < word["start"]:
            at += 1
        heard = []
        for seconds, loudness in levels[max(0, at - 1):]:
            if seconds > word["end"] + 0.1:
                break
            heard.append(loudness)
        sums = [sum(mic) for mic in zip(*heard)]
        word["speaker"] = sums.index(max(sums)) if sums and max(sums) > -90 * len(heard) else None
    for before, word, after in zip(words, words[1:], words[2:]):
        # One short word of somebody else within a sentence is a measuring error, not an answer.
        if before["speaker"] == after["speaker"] != word["speaker"] and before["text"][-1:] not in ".?!" and word["text"][-1:] not in ".?!":
            word["speaker"] = before["speaker"]


def captions(words: list) -> list:
    """Subtitles of at most two lines, that end where a sentence, a breath or a speaker ends."""
    def said(some):
        return " ".join(w["text"] for w in some)

    def fits(some):
        return some[-1]["end"] - some[0]["start"] <= LONGEST_CAPTION and len(lines(said(some))) <= 2
    groups = []
    for word in words:
        now = groups[-1] if groups else None
        if (not now or word["start"] - now[-1]["end"] > PAUSE or word.get("speaker") != now[0].get("speaker")
                or (now[-1]["text"][-1] in ".?!" and len(said(now)) > 15)):
            groups.append([word])
        elif fits([*now, word]):
            now.append(word)
        else:
            groups.append([word])
            word["goes_on"] = True
    for before, now in zip(groups, groups[1:]):
        # Not one lonely word on the screen at the end of a long sentence.
        while now[0].pop("goes_on", False) and len(before) > 1 and len(said(before[:-1])) > len(said(now)) and fits([before[-1], *now]):
            now.insert(0, before.pop())
            now[0]["goes_on"] = True
    out = [{"start": g[0]["start"], "end": g[-1]["end"], "speaker": g[0].get("speaker"), "text": said(g)} for g in groups]
    for word in words:
        word.pop("goes_on", None)
    for caption, following in zip(out, [*out[1:], None]):
        # Long enough to read, but never over the next one.
        end = max(caption["end"], caption["start"] + 1)
        caption["end"] = round(min(end, following["start"]) if following else end, 2)
    return out


def lines(text: str) -> list:
    out = [""]
    for word in text.split():
        if out[-1] and len(out[-1]) + 1 + len(word) > LINE:
            out.append("")
        out[-1] = f"{out[-1]} {word}".strip()
    return out


def srt(items: list, shift: float) -> str:
    """The subtitles for a video that starts `shift` seconds after the sound."""
    def clock(seconds):
        ms = round(max(0, seconds) * 1000)
        return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"
    seen = [c for c in items if c["end"] > shift]
    return "".join(f"{n}\n{clock(c['start'] - shift)} --> {clock(c['end'] - shift)}\n" + "\n".join(lines(c["text"])) + "\n\n"
                   for n, c in enumerate(seen, 1))


def read_sound(path: Path):
    import numpy as np
    with wave.open(str(path)) as f:
        if (f.getnchannels(), f.getsampwidth(), f.getframerate()) != (1, 2, RATE):
            raise RuntimeError("The sound of this recording cannot be read")
        return np.frombuffer(f.readframes(f.getnframes()), "<i2").astype(np.float32) / 32768


def read_levels(path: Path) -> list:
    if not path.exists():
        return []
    with open(path, newline="", encoding="utf-8") as f:
        rows = [[float(v) for v in row] for row in csv.reader(f)]
    return [(row[0], row[1:]) for row in rows]


def write_down(model: Path, folder: Path):
    details = json.loads((folder / "conversation.json").read_text("utf-8"))
    words = recognise(model, read_sound(folder / "sound.wav"))
    add_speakers(words, read_levels(folder / "levels.csv"))
    found = captions(words)
    for camera in details["cameras"]:
        (folder / camera["file"]).with_suffix(".srt").write_text(srt(found, camera["start"]), "utf-8")
    (folder / "text.json").write_text(json.dumps({"words": words, "captions": found}, ensure_ascii=False), "utf-8")


if __name__ == "__main__":
    if hasattr(os, "nice"):     # on Windows the Studio starts it with a low priority
        os.nice(10)
    write_down(Path(sys.argv[1]), Path(sys.argv[2]))
