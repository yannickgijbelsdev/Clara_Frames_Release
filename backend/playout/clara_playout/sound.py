"""Reads files: decodes them to plain sound in advance, and finds how loud they are and where they start and end."""
import logging
import os
import shutil
import time
from pathlib import Path

import numpy as np
from clara_studio import processing

from .clock import RATE

log = logging.getLogger("playout")

VIDEO = {".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi", ".mpg", ".mpeg", ".ts", ".wmv"}
AUDIO = {".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg", ".oga", ".opus", ".wma", ".aif", ".aiff", ".mp2"}
SILENCE = -90.0     # LUFS of a file without any sound
LOUDNESS = -16.0    # LUFS that every file is brought to
STEP = 480          # samples per point when looking for the start and the end
SHORT = 150         # steps, 1.5 seconds: the shortest item of the news
PEAKS = 50          # points per second of the drawing


def decode(path: Path, target: Path, stop=lambda: False) -> dict:
    """The sound of a file as 16 bit stereo. Gives its tags. Raises RuntimeError with a readable reason."""
    from clara_studio.gst import Gst, quote
    # Sound that starts later than the picture, or has a hole in it, stays exactly at its place.
    seen = film_length(path) if path.suffix.lower() in VIDEO else 0
    exact = "audiorate tolerance=2000000 ! " if seen else ""
    part = target.with_suffix(f".{os.getpid()}.part")      # another edition can be busy with the same file
    pipeline = Gst.parse_launch(
        f'filesrc location={quote(path)} ! decodebin name=d expose-all-streams=false caps="audio/x-raw(ANY)" '
        f"d. ! queue ! {exact}audioconvert ! audioresample quality=8 ! audio/x-raw,format=S16LE,rate={RATE},channels=2,layout=interleaved ! "
        f"filesink name=out location={quote(part)} sync=false")
    begins = []         # seconds in the film where its sound starts

    def first(_pad, info):
        begins.append(_pad.get_sticky_event(Gst.EventType.SEGMENT, 0).parse_segment().to_stream_time(Gst.Format.TIME, info.get_buffer().pts) / Gst.SECOND)
        return Gst.PadProbeReturn.REMOVE
    if seen:
        pipeline.get_by_name("out").get_static_pad("sink").add_probe(Gst.PadProbeType.BUFFER, first)
    tags, bus = {}, pipeline.get_bus()
    try:
        pipeline.set_state(Gst.State.PLAYING)
        size, moved = -1, time.monotonic()
        while True:
            if stop():
                raise RuntimeError("Stopped")
            msg = bus.timed_pop_filtered(500 * Gst.MSECOND, Gst.MessageType.ERROR | Gst.MessageType.EOS | Gst.MessageType.TAG)
            now = part.stat().st_size if part.exists() else 0
            if now != size:
                size, moved = now, time.monotonic()
            elif time.monotonic() - moved > 30:
                raise RuntimeError("This file does not give any sound")
            if not msg:
                continue
            if msg.type == Gst.MessageType.ERROR:
                log.info("%s: %s", path.name, msg.parse_error())
                if seen and size <= 0 and "audio/" not in str(msg.parse_error()[1]):
                    break       # only a picture
                raise RuntimeError("This file has no sound" if "not-linked" in str(msg.parse_error()[1]) else "This file is damaged or of an unknown kind")
            if msg.type == Gst.MessageType.TAG:
                found = msg.parse_tag()
                for name in ("title", "artist"):
                    ok, text = found.get_string(name)
                    if ok and text.strip():
                        tags.setdefault(name, text.strip()[:200])
            else:
                break
    finally:
        pipeline.set_state(Gst.State.NULL)
        if seen and not stop():     # quiet until the picture is over
            whole = round(seen * RATE) * 4
            if begins and 0.001 < begins[0] < seen:
                late = part.with_suffix(".late.part")
                part.replace(late)
                with open(late, "rb") as old, open(part, "wb") as f:
                    f.write(bytes(round(begins[0] * RATE) * 4))
                    shutil.copyfileobj(old, f, 1 << 22)
                late.unlink()
            with open(part, "ab") as f:
                while (missing := whole - f.tell()) > 0:
                    f.write(bytes(min(missing, 1 << 22)))
        if part.exists() and part.stat().st_size < RATE // 100 * 4:
            part.unlink()
    if not part.exists():
        raise RuntimeError("This file has no sound")
    try:
        part.replace(target)
    except OSError:     # Windows: another edition was first and plays it already
        part.unlink(missing_ok=True)
        if not target.exists():
            raise
    return tags


def film_length(path: Path) -> float:
    """Seconds of a file with a picture, 0 without one."""
    from clara_studio.gst import Gst, quote
    pipeline = Gst.parse_launch(f'filesrc location={quote(path)} ! decodebin expose-all-streams=false caps="video/x-raw(ANY)" ! fakesink')
    try:
        pipeline.set_state(Gst.State.PAUSED)
        if pipeline.get_state(15 * Gst.SECOND)[0] != Gst.StateChangeReturn.SUCCESS:
            return 0
        ok, length = pipeline.query_duration(Gst.Format.TIME)
        return length / Gst.SECOND if ok else 0
    finally:
        pipeline.set_state(Gst.State.NULL)


def load(path: Path, whole=True):
    data = np.memmap(path, dtype="<i2", mode="r")
    data = data[:len(data) // 2 * 2].reshape(-1, 2)
    return np.array(data) if whole else data


def _loudness(sound) -> float:
    """Integrated loudness in LUFS (ITU-R BS.1770)."""
    taps = np.fft.irfft(processing._WEIGHT_FFT, processing._FFT)[:processing._FFT - processing.BLOCK]
    size = 1 << 16      # small enough for the memory next to the processor
    step = size - len(taps) + 1
    filter_ = np.fft.rfft(taps, size).astype(np.complex64)
    hop = RATE // 10
    powers, rest = [], np.zeros((2, 0), np.float32)
    for at in range(0, len(sound), step):
        first = max(0, at - len(taps) + 1)
        part = sound[first:at + step].T.astype(np.float32) / 32768
        done = np.fft.irfft(np.fft.rfft(part, size) * filter_, size)[:, at - first:part.shape[1]]
        rest = np.concatenate((rest, done), axis=1)
        whole = rest.shape[1] // hop
        powers.append((rest[:, :whole * hop].reshape(2, whole, hop) ** 2).mean(axis=2).sum(axis=0))
        rest = rest[:, whole * hop:]
    powers = np.concatenate(powers) if powers else np.zeros(0)
    if len(powers) < 4:
        power = float((sound / 32768.0).__pow__(2).mean() * 2) if len(sound) else 0
        return -0.691 + 10 * np.log10(max(power, 1e-9))
    blocks = np.convolve(powers, np.ones(4) / 4, "valid")
    level = -0.691 + 10 * np.log10(np.maximum(blocks, 1e-12))
    heard = level > -70
    if not heard.any():
        return -90.0
    gate = -0.691 + 10 * np.log10(blocks[heard].mean()) - 10
    return float(-0.691 + 10 * np.log10(blocks[heard & (level > gate)].mean()))


def pieces(sound, silence: float, lufs: float) -> list:
    """The parts of a recording with a silence of so many seconds between them, as (from, until) in samples.
    A breath, a click or a short pause does not count."""
    count = len(sound) // STEP
    parts = sound[:count * STEP].reshape(count, -1).astype(np.float32) / 32768
    level = 10 * np.log10((parts ** 2).mean(axis=1) + 1e-10)
    # A room is never completely silent: just above its own noise, but always well below the voice.
    quiet = level < min(lufs - 14, max(lufs - 28, float(np.percentile(level, 3)) + 6))
    edges = np.flatnonzero(np.diff(np.concatenate(([True], quiet, [True])).astype(np.int8)))
    runs = [[a, b] for a, b in edges.reshape(-1, 2) if b - a >= 6]
    found = []
    for a, b in runs:
        # Something very short is not an item of its own: it belongs to what comes next to it.
        if found and (a - found[-1][1] < silence * RATE / STEP or found[-1][1] - found[-1][0] < SHORT or (b - a < SHORT and b == runs[-1][1])):
            found[-1][1] = b
        else:
            found.append([a, b])
    return [(max(0, a - 5) * STEP, min(count, b + 12) * STEP) for a, b in found]


def analyse(sound, kind: str) -> dict:
    """Where it starts and ends, where the next item may start, and how much louder or softer it has to be."""
    count = len(sound) // STEP
    if not count:
        raise RuntimeError("This file is too short")
    total = len(sound) / RATE
    lufs = _loudness(sound)
    if lufs < -65 and kind == "video":
        return {"seconds": round(total, 3), "cue_in": 0.0, "cue_out": round(total, 3), "next": round(total, 3), "lufs": SILENCE, "gain": 0.0, "wave": bytes(max(1, round(total * PEAKS)))}
    if lufs < -65:
        raise RuntimeError("This file is silent")
    parts = sound[:count * STEP].reshape(count, -1).astype(np.float32)
    level = 10 * np.log10(np.maximum((parts / 32768) ** 2, 0).mean(axis=1) + 1e-10)
    first = np.flatnonzero(level > lufs - 30)
    last = np.flatnonzero(level > lufs - 34)
    cue_in = max(0.0, first[0] * STEP / RATE - 0.01) if len(first) else 0.0
    cue_out = min(total, (last[-1] + 1) * STEP / RATE + 0.05) if len(last) else total
    if kind in ("video", "news"):     # the picture counts too, and a bulletin was already cut to size
        cue_in, cue_out, next_ = 0.0, total, total
    else:
        smooth = np.convolve(level, np.ones(20) / 20, "same")
        full = np.flatnonzero(smooth > lufs - (9 if kind == "song" else 14))
        next_ = (full[-1] + 1) * STEP / RATE if len(full) else cue_out
        longest = {"song": 12.0, "voice": 0.3}.get(kind, 1.5)
        next_ = min(cue_out, max(next_, cue_out - longest, cue_in + (cue_out - cue_in) / 2))
    peak = max(1, int(np.abs(sound.astype(np.int32)).max())) / 32768
    # Not so much louder that the limiter has to work hard.
    gain = max(-20.0, min(LOUDNESS - lufs, 12.0, 20 * float(np.log10(1 / peak)) + 3))
    size = RATE // PEAKS
    drawn = np.abs(sound[:len(sound) // size * size].astype(np.int32)).reshape(-1, size * 2).max(axis=1)
    return {"seconds": round(total, 3), "cue_in": round(cue_in, 3), "cue_out": round(cue_out, 3), "next": round(next_, 3),
            "lufs": round(lufs, 1), "gain": round(gain, 1), "wave": (drawn >> 7).clip(0, 255).astype(np.uint8).tobytes()}
