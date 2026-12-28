"""The sound processing by itself, on noise that is spread like music."""
import numpy as np
import pytest

from clara_studio.processing import BANDS, BLOCK, CEILING, DEFAULTS, LATENCY, RATE, Processor, clean

ON = {**DEFAULTS, "on": True}


def music(seconds, peak=0.4):
    noise = np.random.default_rng(1).standard_normal((3, seconds * RATE))
    f = np.maximum(np.fft.rfftfreq(noise.shape[1], 1 / RATE), 1)
    a, b, c = np.fft.irfft(np.fft.rfft(noise) * f ** -0.65 * (f > 40), noise.shape[1])
    out = np.stack((c + a * 0.6, c + b * 0.6))
    return out / np.abs(out).max() * peak


def play(processor, sound):
    out, stats = [], []
    for i in range(0, sound.shape[1] - BLOCK + 1, BLOCK):
        out.append(processor.process(sound[:, i:i + BLOCK]))
        stats.append(processor.stats)
    return np.concatenate(out, axis=1), stats


@pytest.mark.parametrize("settings", [{}, {**ON, "level": False, "rumble": False, "loudness": None,
                                           "bands": [{"amount": 0, "gain": 0}] * BANDS}])
def test_off_or_neutral_changes_nothing(settings):
    sound = music(4)
    out, _ = play(Processor(settings), sound)
    late, start = round(LATENCY * RATE), RATE
    assert np.abs(out[:, start + late:] - sound[:, start:-late]).max() < 1e-9


@pytest.mark.parametrize("volume", [0.02, 0.4, 3.0])
def test_quiet_and_loud_come_out_equally_loud(volume):
    out, stats = play(Processor(ON), music(25, volume))
    assert abs(np.mean([s["lufs"] for s in stats[-300:]]) + 16) < 1
    assert np.abs(out).max() <= CEILING


def test_no_peak_gets_through():
    sound = np.zeros((2, RATE * 2))
    sound[:, ::7001] = 8.0
    sound[0, RATE:RATE + 3000] = 4 * np.sin(np.arange(3000) / 5)
    out, stats = play(Processor({}, volume=1.5), sound)
    assert np.abs(out).max() <= CEILING and max(s["limit"] for s in stats) > 10


def test_silence_stays_silent():
    processor = Processor(ON)
    play(processor, music(10))
    before = processor._level
    out, _ = play(processor, np.random.default_rng(2).standard_normal((2, RATE * 20)) * 0.0003)
    assert abs(processor._level - before) < 1.5     # the noise of an empty studio is not turned up
    assert 20 * np.log10(np.abs(out[:, -RATE:]).max()) < -40


def test_only_the_loud_band_is_turned_down():
    t = np.arange(RATE * 5) / RATE
    processor = Processor({**ON, "level": False, "loudness": None})
    _, stats = play(processor, np.stack([0.5 * np.sin(2 * np.pi * 70 * t)] * 2))
    cut = stats[-1]["bands"]
    assert cut[0] > 6 and max(cut[1:]) < 0.5


def test_changing_settings_does_not_click():
    t = np.arange(RATE * 6) / RATE
    sound, processor = np.stack([0.2 * np.sin(2 * np.pi * 200 * t)] * 2), Processor({})
    pieces = []
    for i in range(0, sound.shape[1], RATE):
        pieces.append(play(processor, sound[:, i:i + RATE])[0])
        processor.set({**ON, "width": 60, "bands": [{"amount": i // RATE * 20, "gain": 3 - i // RATE}] * BANDS} if i % (2 * RATE) else {}, 1 - i / RATE / 10)
    steps = np.abs(np.diff(np.concatenate(pieces, axis=1)[0], 2))
    assert steps[RATE // 2:].max() < 0.004


def test_strange_sound_does_no_harm():
    processor = Processor(ON)
    out, _ = play(processor, np.full((2, RATE), np.nan))
    assert np.isfinite(out).all()
    out, _ = play(processor, music(3))
    assert np.isfinite(out).all() and np.abs(out).max() > 0.05


def test_only_settings_that_exist():
    assert clean({"width": 900, "bands": [{"amount": 500, "gain": -99}] * 5})["bands"][0] == {"amount": 100, "gain": -9}
    assert clean({"on": True}, {"loudness": None})["loudness"] is None
    for bad in ({"loudness": -3}, {"bands": []}, {"bands": [1] * 5}, {"width": "x"}, {"width": float("nan")}, {"bands": 7}):
        with pytest.raises(ValueError):
            clean(bad)
