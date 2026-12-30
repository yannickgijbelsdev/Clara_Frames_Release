"""How late the sound reaches a listener: a microphone next to a radio or a phone hears the programme, and the
programme itself says which second that was. Nothing extra goes on air."""
import time

import numpy as np

from .clock import RATE
from .config import Problem
from .render import render

LOW = 8000                  # Hz, enough to recognise music
LONGEST = 70                # seconds that a stream can be behind
AFTER = 10


def microphones() -> list:
    from clara_studio.gst import Gst
    monitor = Gst.DeviceMonitor.new()
    monitor.add_filter("Audio/Source", None)
    if not monitor.start():
        return []
    try:
        names = [d.get_display_name() for d in monitor.get_devices() or []]
        return [{"id": n, "name": n} for n in dict.fromkeys(names)]
    finally:
        monitor.stop()


def record(clock, device: str, seconds: float) -> tuple:
    """(the time of the first sample, the sound in mono)."""
    from clara_studio.gst import Gst, has
    pipeline = Gst.Pipeline.new(None)
    if device:
        monitor = Gst.DeviceMonitor.new()
        monitor.add_filter("Audio/Source", None)
        monitor.start()
        found = next((d for d in monitor.get_devices() or [] if d.get_display_name() == device), None)
        source = found and found.create_element(None)
        monitor.stop()
    else:
        source = Gst.ElementFactory.make(next((s for s in ("wasapi2src", "pulsesrc", "osxaudiosrc") if has(s)), "autoaudiosrc"), None)
    if not source:
        raise Problem("This microphone is gone")
    rest = Gst.parse_bin_from_description(f"audioconvert ! audioresample ! audio/x-raw,format=F32LE,rate={LOW},channels=1 ! appsink name=out sync=false", True)
    pipeline.add(source)
    pipeline.add(rest)
    source.link(rest)
    sink = rest.get_by_name("out")
    pipeline.use_clock(Gst.SystemClock.obtain())
    pipeline.set_start_time(Gst.CLOCK_TIME_NONE)
    pipeline.set_base_time(0)
    try:
        pipeline.set_state(Gst.State.PLAYING)
        parts, first, count, end = [], None, 0, time.monotonic() + seconds + 5
        while count < seconds * LOW:
            sample = sink.emit("try-pull-sample", 500 * Gst.MSECOND)
            if not sample:
                msg = pipeline.get_bus().pop_filtered(Gst.MessageType.ERROR)
                if msg or time.monotonic() > end:
                    raise Problem("The microphone does not work. Is another program using it, or does Windows block it?")
                continue
            buffer = sample.get_buffer()
            data = np.frombuffer(buffer.extract_dup(0, buffer.get_size()), dtype="<f4")
            if first is None:
                first = buffer.pts / Gst.SECOND
            parts.append(data)
            count += len(data)
        return first + clock.offset, np.concatenate(parts).astype(np.float64)
    finally:
        pipeline.set_state(Gst.State.NULL)


def compare(heard, programme) -> tuple:
    """Where `heard` is in `programme`, in samples, and how sure that is. Only the melody counts, not how loud it was."""
    size = 1 << int(np.ceil(np.log2(len(heard) + len(programme))))
    a, b = np.fft.rfft(heard - heard.mean(), size), np.fft.rfft(programme - programme.mean(), size)
    cross = b * np.conj(a)
    hz = np.fft.rfftfreq(size, 1 / LOW)
    cross = np.where((hz > 150) & (hz < 3500), cross / (np.abs(cross) + 1e-9 * np.abs(cross).max() + 1e-20), 0)
    found = np.fft.irfft(cross, size)[:len(programme) - len(heard) + 1]
    found = np.abs(found)       # a loudspeaker can be connected the other way round
    best = int(found.argmax())
    other = found.copy()
    other[max(0, best - LOW // 10):best + LOW // 10] = 0
    return best, float(found[best] / (other.max() + 1e-12))


def measure(engine, output, device: str, seconds: float, record=record) -> float:
    """How many seconds a listener hears the programme too late. Negative: too early."""
    lead, plan = output.head.lead, engine.plan
    begin, heard = record(engine.clock, device, seconds)
    if np.abs(heard).max() < 0.001:
        raise Problem("The microphone hears nothing. Put it next to the radio or the phone that plays this output")
    if output.head is None or abs(output.head.lead - lead) > RATE * 0.05 or engine.plan.action != plan.action:
        raise Problem("Something changed on air while measuring. Try again")
    # Listening through the programme as it went, from a minute before what was recorded.
    first = round((begin - LONGEST) * RATE)
    step = RATE // LOW
    count = round((LONGEST + AFTER) * RATE) + len(heard) * step
    parts = []
    plans = engine.past(first)
    for at in range(first, first + count, RATE * 5):
        sound = render(plans(at).voices, at, min(RATE * 5, first + count - at), engine.library.sound).mean(axis=0)
        parts.append(sound[:len(sound) // step * step].reshape(-1, step).mean(axis=1))
    found, sure = compare(heard, np.concatenate(parts))
    if sure < 1.6:
        raise Problem("The programme was not recognised. Let it play a bit louder next to the microphone, with a song that is on air")
    programme = first / RATE + found / LOW      # the second of the programme that the microphone heard at `begin`
    return begin - programme
