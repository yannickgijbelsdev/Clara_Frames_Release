"""Sound processing for a whole broadcast, like the processor of a radio station: it levels the input, compresses
limits five bands by themselves, brings the result to one loudness and never lets a peak through.

The Studio uses it inside its mixer. The Clara Frames server runs this file as a program of its own between two
sound devices of PulseAudio (cloud.py), so it may only need numpy."""
import json
import math
import os
import sys
import threading

import numpy as np

RATE = 48000
BLOCK = 480                 # samples in 10 ms
BANDS = 5
CROSSOVERS = (150, 500, 2000, 6000)     # Hz
LOUDNESS = (None, -14, -16, -18, -23)   # LUFS. None: leave it as it comes out of the bands
CEILING = 10 ** (-1 / 20)   # the loudest sample that goes out: -1 dB

_TAPS = 2049                # the band filters, all of the same length, so together they give back the original
_FFT = 2560                 # one block and the band filters just fit. Larger only costs time
_PART = 30                  # samples. The limiters work in parts of this size
_AHEAD, _BAND_AHEAD = 8, 4  # parts that the limiter at the end and those of the bands look ahead
LATENCY = (_TAPS // 2 + (_AHEAD + _BAND_AHEAD) * _PART) / RATE  # seconds

_WORK = -20.0               # LUFS, what the level control brings to the bands
_GATE = -50.0               # LUFS. Quieter is no programme, so the gains stay where they are
_TYPICAL = np.array([-25.0, -28.0, -30.0, -34.0, -37.0])    # dB, a band of music or speech at _WORK
_RATIO, _KNEE = 3.0, 6.0
_ATTACK = np.array([0.020, 0.012, 0.008, 0.005, 0.003])
_RELEASE = np.array([0.350, 0.280, 0.220, 0.170, 0.130])
_LIMIT_RELEASE = np.array([0.250, 0.180, 0.120, 0.090, 0.070])

DEFAULTS = {"on": False, "preset": "balanced", "level": True, "rumble": True, "width": 100, "loudness": -16,
            "bands": [{"amount": 45, "gain": 0, "limit": 0} for _ in range(BANDS)]}


def _number(value, low, high):
    value = float(value)
    if not math.isfinite(value):
        raise ValueError("not a number")
    return round(min(high, max(low, value)), 1)


def clean(changes: dict, old: dict = None) -> dict:
    """Complete and safe settings. Raises ValueError for something that is no setting."""
    out = {**DEFAULTS, **(old or {})}
    try:
        for name in ("on", "level", "rumble"):
            if changes.get(name) is not None:
                out[name] = bool(changes[name])
        if changes.get("preset") is not None:
            out["preset"] = str(changes["preset"])[:30]
        if changes.get("width") is not None:
            out["width"] = _number(changes["width"], 0, 150)
        if "loudness" in changes:
            if changes["loudness"] not in LOUDNESS:
                raise ValueError("unknown loudness")
            out["loudness"] = changes["loudness"]
        if changes.get("bands") is not None:
            if len(changes["bands"]) != BANDS:
                raise ValueError("there are five bands")
            out["bands"] = changes["bands"]
        # limit: the loudest peak of the band in dB, just before the volume. 0: no limiter, as in settings from before it existed.
        out["bands"] = [{"amount": _number(b["amount"], 0, 100), "gain": _number(b["gain"], -9, 9),
                         "limit": _number(b.get("limit") or 0, -30, 0)} for b in out["bands"]]
    except (TypeError, KeyError, AttributeError) as e:
        raise ValueError(str(e)) from None
    return out


def _db(power):
    return 10 * np.log10(np.maximum(power, 1e-12))


def _responses():
    """The five bands without and with the rumble filter, and the weighting of loudness (ITU-R BS.1770)."""
    n = np.arange(_TAPS) - _TAPS // 2
    window = np.blackman(_TAPS)

    def low(hz):
        taps = np.sinc(2 * hz / RATE * n) * window
        return taps / taps.sum()
    whole = (n == 0).astype(float)
    lows = [np.zeros(_TAPS), *(low(hz) for hz in CROSSOVERS), whole]
    bands = np.fft.rfft([b - a for a, b in zip(lows, lows[1:])], _FFT)
    z = np.exp(-2j * np.pi * np.arange(_FFT // 2 + 1) / _FFT)
    shelf = (1.53512485958697 - 2.69169618940638 * z + 1.19839281085285 * z**2) / (1 - 1.69065929318241 * z + 0.73248077421585 * z**2)
    high = (1 - 2 * z + z**2) / (1 - 1.99004745483398 * z + 0.99007225036621 * z**2)
    # The filter is longer than what fits in one block of the FFT, so it is cut to the part that does.
    taps = np.fft.irfft(shelf * high, _FFT)[:_FFT - BLOCK]
    # The rumble filter sits in the lowest band, so the delay of all bands stays the same.
    lowest = np.fft.rfft(low(CROSSOVERS[0]) - low(35), _FFT)
    return bands, np.concatenate(([lowest], bands[1:])), np.fft.rfft(taps, _FFT)


_BANDS_FFT, _RUMBLE_FFT, _WEIGHT_FFT = _responses()


class _Meter:
    """Loudness of the last 0.4 seconds in LUFS."""
    def __init__(self):
        self.past = np.zeros((2, _FFT - BLOCK))
        self.powers = np.zeros(40)
        self.at = 0
        self.lufs = -90.0

    def add(self, block):
        samples = np.concatenate((self.past, block), axis=1)
        self.past = samples[:, BLOCK:]
        return self.add_spectrum(np.fft.rfft(samples))

    def add_spectrum(self, spectrum):
        """The same, for who already has the spectrum of the last _FFT samples."""
        weighted = np.fft.irfft(spectrum * _WEIGHT_FFT)[:, -BLOCK:]
        self.powers[self.at] = np.mean(weighted * weighted, axis=1).sum()
        self.at = (self.at + 1) % len(self.powers)
        self.lufs = max(-90.0, float(-0.691 + _db(self.powers.mean())))
        return self.lufs


def _ramp(old, new, count):
    """From the gain of the last block to the new one, without a click."""
    return old + (new - old) * (np.arange(1, count + 1) / count)


class _Limiter:
    """Looks a little ahead, so the gain is already down when a peak arrives. For sound of (2 channels, count, samples),
    each of `count` with its own gain. The sound comes out `ahead` parts late."""
    def __init__(self, count: int, ahead: int, release):
        self.ahead = ahead
        self.back = 1 - np.exp(-_PART / RATE / np.broadcast_to(release, count))
        self.delay = np.zeros((2, count, ahead * _PART))
        self.need = np.ones((ahead, count))
        self.held = np.ones((ahead, count))
        self.gain = np.ones((1, count))

    def __call__(self, sound, ceiling):
        """Gives the sound and the lowest gain of each."""
        n, parts = self.ahead, sound.shape[2] // _PART
        late = np.concatenate((self.delay, sound), axis=2)
        self.delay = late[:, :, sound.shape[2]:]
        late = late[:, :, :sound.shape[2]]
        peaks = np.abs(sound).max(axis=0).reshape(-1, parts, _PART).max(axis=2).T
        need = np.concatenate((self.need, np.minimum(1, ceiling / np.maximum(peaks, 1e-9))))
        self.need = need[-n:]
        if min(need.min(), self.held.min(), self.gain.min()) > 0.99999:     # nothing to do
            self.held, self.gain = np.ones_like(self.held), np.ones_like(self.gain)
            return late, np.ones(len(self.back))
        held, value = list(self.held), self.held[-1]
        for i in range(parts):
            value = np.minimum(need[i:i + n + 1].min(axis=0), value + (1 - value) * self.back)
            held.append(value)
        held = np.array(held)
        self.held = held[-n:]
        total = np.concatenate((np.zeros((1, held.shape[1])), np.cumsum(held, axis=0)))
        gains = (total[n + 1:] - total[1:-n]) / n      # the average of the last ones
        points = np.concatenate((self.gain, gains)).T
        self.gain = gains[-1:]
        shape = (points[:, :-1, None] + np.diff(points)[:, :, None] * (np.arange(1, _PART + 1) / _PART)).reshape(-1, sound.shape[2])
        return late * shape, gains.min(axis=0)


class Processor:
    """Takes and gives blocks of 10 ms: two channels of BLOCK samples. What comes out is LATENCY late."""
    def __init__(self, settings: dict = None, volume: float = 1.0):
        self.settings = clean(settings or {})
        self.volume = volume
        self._past = np.zeros((2, _FFT - BLOCK))
        self._in, self._out = _Meter(), _Meter()
        self._mix = 1.0 if self.settings["on"] else 0.0     # 0: the sound as it came in, 1: processed
        self._level = self._makeup = 0.0                    # dB
        self._gains = (1.0, 1.0, self.volume)               # of the last block: level, makeup, volume
        self._band_cut = np.zeros(BANDS)                    # dB, what the compressors take away
        self._band_gain = np.ones(BANDS)
        self._band_limited = np.zeros(BANDS)                # dB, what the limiters of the bands take away
        self._band_limiter = _Limiter(BANDS, _BAND_AHEAD, _LIMIT_RELEASE)
        self._limiter = _Limiter(1, _AHEAD, 0.078)
        self.stats = {}

    def set(self, settings: dict = None, volume: float = None):
        if settings is not None:
            self.settings = clean(settings)
        if volume is not None:
            self.volume = volume

    def process(self, block):
        s = self.settings
        block = np.nan_to_num(np.asarray(block, dtype=np.float64), nan=0.0, posinf=1.0, neginf=-1.0)
        samples = np.concatenate((self._past, block), axis=1)
        self._past = samples[:, BLOCK:]
        middle = _FFT - BLOCK - _TAPS // 2 - _BAND_AHEAD * _PART
        out = samples[:, middle:middle + BLOCK]     # as it came in, as late as the bands
        mix = min(1.0, self._mix + 0.05) if s["on"] else max(0.0, self._mix - 0.05)
        cut, band_limited, heard, busy = np.zeros(BANDS), np.zeros(BANDS), -90.0, bool(mix or self._mix)
        if busy:
            spectrum = np.fft.rfft(samples)
            heard = self._in.add_spectrum(spectrum)
            out = out + (self._bands(spectrum, heard, s) - out) * _ramp(self._mix, mix, BLOCK)
            cut, band_limited = self._band_cut, self._band_limited
        self._mix = mix
        out = out * _ramp(self._gains[2], self.volume, BLOCK)
        self._gains = (*self._gains[:2], self.volume)
        out, limited = self._limiter(out[:, None], CEILING)
        out, limited = np.clip(out[:, 0], -CEILING, CEILING), limited[0]
        said = self._out.add(out) if busy else -90.0
        if s["on"] and s["loudness"] is not None and heard > _GATE and self.volume > 0.001:
            # Slowly to the loudness that was asked, whatever the bands do. The volume comes on top of it.
            missing = s["loudness"] - (said - 20 * math.log10(self.volume))
            self._makeup = min(15.0, max(-15.0, self._makeup + min(0.03, max(-0.05, missing * 0.004))))
        elif s["loudness"] is None:
            self._makeup *= 0.99
        on = s["on"]
        self.stats = {"in": [round(float(v), 1) for v in _db(np.max(np.abs(block), axis=1) ** 2)],
                      "out": [round(float(v), 1) for v in _db(np.max(np.abs(out), axis=1) ** 2)],
                      "level": round(self._level, 1) if on else 0, "makeup": round(self._makeup, 1) if on else 0,
                      "bands": [round(float(v), 1) for v in cut], "band_limits": [round(float(v), 1) for v in band_limited],
                      "limit": round(max(0.0, -20 * math.log10(max(limited, 1e-4))), 1),
                      "lufs_in": round(heard, 1), "lufs": round(said, 1)}
        return out

    def _bands(self, spectrum, heard, s):
        bands = np.fft.irfft(spectrum[:, None, :] * (_RUMBLE_FFT if s["rumble"] else _BANDS_FFT))[:, :, -BLOCK:]
        if not s["level"]:
            self._level *= 0.99
        elif heard > _GATE:
            missing = min(15.0, max(-20.0, _WORK - heard)) - self._level
            self._level += min(0.02, max(-0.06, missing * 0.02))     # up 2 dB a second, down 6
        level = 10 ** (self._level / 20)
        bands = bands * _ramp(self._gains[0], level, BLOCK)

        amounts = np.array([b["amount"] for b in s["bands"]]) / 100
        gains = np.array([b["gain"] for b in s["bands"]])
        threshold = _TYPICAL + 6 - 21 * amounts
        slope = np.where(amounts > 0, 1 - 1 / _RATIO, 0)
        # What the compressor takes from an average programme is given back, so a band stays as strong.
        back = slope * np.maximum(0, _TYPICAL - threshold)
        steps = 8
        power = np.mean(bands.reshape(2, BANDS, steps, -1) ** 2, axis=3).max(axis=0)
        over = _db(power) - threshold[:, None]
        wanted = slope[:, None] * np.where(over > _KNEE / 2, over, np.where(over < -_KNEE / 2, 0, (over + _KNEE / 2) ** 2 / (2 * _KNEE)))
        seconds = BLOCK / steps / RATE
        attack, release = np.exp(-seconds / _ATTACK), np.exp(-seconds / _RELEASE)
        points = [self._band_gain]
        for i in range(steps):
            new = wanted[:, i]
            keep = np.where(new > self._band_cut, attack, release)
            self._band_cut = new + (self._band_cut - new) * keep
            points.append(10 ** ((back + gains - self._band_cut) / 20))
        self._band_gain = points[-1]
        points = np.array(points).T
        size = BLOCK // steps
        part = np.arange(1, size + 1) / size
        shape = (points[:, :-1, None] + (points[:, 1:] - points[:, :-1])[:, :, None] * part).reshape(BANDS, BLOCK)
        makeup = 10 ** (self._makeup / 20)
        bands = bands * shape * _ramp(self._gains[1], makeup, BLOCK)
        self._gains = (level, makeup, self._gains[2])

        side = (bands[0] - bands[1]) / 2 * (s["width"] / 100)
        both = (bands[0] + bands[1]) / 2
        limits = np.array([b["limit"] for b in s["bands"]])
        bands, limited = self._band_limiter(np.stack((both + side, both - side)), np.where(limits < 0, 10 ** (limits / 20), np.inf))
        self._band_limited = -20 * np.log10(np.maximum(limited, 1e-4))
        return bands.sum(axis=1)


# -- as a program between two devices of PulseAudio
QUEUE = 50      # blocks that wait to be played, so nobody hears it when the server is busy for a moment


def run(source: str, sink: str):
    """Settings come in as lines of JSON, the meters go out the same way, ten times a second."""
    import ctypes

    class Spec(ctypes.Structure):
        _fields_ = [("format", ctypes.c_int), ("rate", ctypes.c_uint32), ("channels", ctypes.c_uint8)]

    class Buffer(ctypes.Structure):
        _fields_ = [(n, ctypes.c_uint32) for n in ("maxlength", "tlength", "prebuf", "minreq", "fragsize")]
    pulse = ctypes.CDLL("libpulse-simple.so.0")
    pulse.pa_simple_new.restype = ctypes.c_void_p
    pulse.pa_simple_get_latency.restype = ctypes.c_uint64
    size, usual, error = BLOCK * 2 * 4, 2**32 - 1, ctypes.c_int()

    def connect(direction, device, buffer):
        found = pulse.pa_simple_new(None, b"Clara Frames", direction, device.encode(), b"processing", ctypes.byref(Spec(5, RATE, 2)),
                                    None, ctypes.byref(buffer), ctypes.byref(error))
        if not found:
            raise SystemExit(f"PulseAudio: error {error.value}")
        return ctypes.c_void_p(found)
    processor = Processor(**json.loads(sys.stdin.readline()))

    def listen():
        for line in sys.stdin:
            processor.set(**json.loads(line))
        os._exit(0)     # the server is gone
    threading.Thread(target=listen, daemon=True).start()
    out = connect(1, sink, Buffer(usual, size * (QUEUE + 2), size * QUEUE, size, usual))
    listener = connect(2, source, Buffer(usual, usual, usual, usual, size))
    data = ctypes.create_string_buffer(size)

    def read():
        if pulse.pa_simple_read(listener, data, size, ctypes.byref(error)) < 0:
            raise SystemExit(f"PulseAudio: error {error.value}")
        return np.frombuffer(data, dtype="<f4").reshape(-1, 2).T.astype(np.float64)

    def waiting():
        """Seconds of sound that are on their way in the two devices."""
        return (pulse.pa_simple_get_latency(listener, ctypes.byref(error)) + pulse.pa_simple_get_latency(out, ctypes.byref(error))) / 1e6
    fade = np.arange(1, BLOCK + 1) / BLOCK
    count, dropped, usual_wait, least = 0, 0, None, math.inf
    while True:
        block = read()
        count += 1
        least = min(least, waiting())
        if count % 200 == 0:
            # After a hitch of a busy server the sound would stay behind the picture for good. So catch up, unheard.
            usual_wait = least if usual_wait is None else min(usual_wait, least)
            if least > usual_wait + 0.012:
                block = block * (1 - fade) + read() * fade
                dropped += 1
            least = math.inf
        block = processor.process(block)
        if pulse.pa_simple_write(out, block.T.astype("<f4").tobytes(), size, ctypes.byref(error)) < 0:
            raise SystemExit(f"PulseAudio: error {error.value}")
        if count % 10 == 0:
            print(json.dumps({**processor.stats, "waiting": round(waiting(), 3), "dropped": dropped}), flush=True)


if __name__ == "__main__":
    run(*sys.argv[1:3])
