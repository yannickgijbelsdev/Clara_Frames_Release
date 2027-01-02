"""From the plan to sound, for one output. Every output leaves early by its own delay, so listeners of the radio, the
webstream and the video all hear the same second at the same time."""
import numpy as np

from .clock import RATE

SWITCH = round(0.02 * RATE)     # when the plan changes under what already plays
CATCH_UP = round(1.5 * RATE)    # when a stream goes back to its full lead


def render(voices, first: int, count: int, pcm, split=False) -> np.ndarray:
    """The sound of the programme from sample `first`. pcm(media) gives (samples, 2) as int16, or None.
    split: the sound of each player apart, A to D, and then what has no player."""
    parts = np.zeros((5 if split else 1, 2, count))
    for v in voices:
        if v.start >= first + count or v.end <= first:
            continue
        sound = pcm(v.media)
        if sound is None:
            continue
        out = parts["ABCD".index(v.letter) if v.letter else 4] if split else parts[0]
        a, b = max(first, v.start), min(first + count, v.end)
        gain = v.gain(a, b - a)
        put = a - first
        at = v.offset + a - v.start
        if v.loop:
            begin = v.offset
            at = begin + (at - begin) % v.loop
        todo = b - a
        done = 0
        while todo > 0:
            room = (v.offset + v.loop - at) if v.loop else todo
            take = min(todo, room, max(0, len(sound) - at))
            if take > 0:
                part = sound[at:at + take].T * (1 / 32768)
                out[:, put + done:put + done + take] += part * (gain if np.isscalar(gain) else gain[done:done + take])
            step = min(todo, room)
            done, todo = done + step, todo - step
            if not v.loop:
                break
            at = v.offset
    return parts if split else parts[0]


def _same(one, two, here):
    """The same sound as loud as before."""
    def heard(voices):
        return [(v.key, v.start, v.offset, round(float(np.ravel(v.gain(here, 1))[0]), 4)) for v in voices]
    return heard(one) == heard(two)


class Head:
    """Where one output is in the programme. `wall` is the moment a sample leaves this computer."""
    def __init__(self, pcm, lead: int = 0):
        self.pcm = pcm
        self.lead = lead            # how far ahead it is now
        self.plan = None
        self.hurry = False          # somebody wants the full lead at once, in the middle of an item
        self.next = None            # the first sample of the programme that was not made yet
        self.made = None            # until which moment of the clock there is sound, so without the lead
        self.split = False          # each player apart, see render
        self._tail = None           # (plan, lead, samples done, samples in total): the sound that disappears

    def _leave(self, total):
        if self.plan is not None:
            self._tail = (self.plan, self.lead, 0, total)

    def block(self, wall: int, count: int, plan, target: int) -> np.ndarray:
        if self.plan is None:
            self.lead, self.plan = target, plan
        elif plan is not self.plan:
            self._change(wall, count, plan)
        parts, left = [], count
        while left:
            size, jump = left, False
            if self.lead != target:
                here = wall + self.lead
                for join in plan.joins:
                    # The new item starts at its first sample, exactly on time from here on.
                    if self.lead < target and here < join and wall <= join - target < wall + left:
                        size, jump = join - target - wall, True
                        break
                    if self.lead > target and here <= join < here + left:
                        size, jump = join - here, True
                        break
                if not plan.at(here, left) and not plan.at(wall + target, left):
                    size, jump = 0, True        # nobody hears it now
                if self.hurry:
                    size, jump = 0, True
            if size:
                parts.append(self._make(wall, size))
                wall, left = wall + size, left - size
            if jump:
                self._leave(CATCH_UP)
                self.lead = target
        self.hurry = False
        self.next, self.made = wall + self.lead, wall
        return parts[0] if len(parts) == 1 else np.concatenate(parts, axis=-1)

    def _change(self, wall, count, plan):
        here = wall + self.lead
        old = self.plan
        acted = plan.action if plan.action != old.action else None
        if acted and here > acted[1]:
            # Somebody pressed a button after this stream already went past that moment. It gives up its lead, so its
            # listeners still hear the start of the song, and catches up where the next item starts.
            self._leave(SWITCH)
            self.lead = acted[1] - wall
        elif not _same(old.at(here, count), plan.at(here, count), here):
            self._leave(SWITCH)
        self.plan = plan

    def _make(self, wall, count):
        out = render(self.plan.voices, wall + self.lead, count, self.pcm, self.split)
        if self._tail:
            plan, lead, done, total = self._tail
            old = render(plan.voices, wall + lead, count, self.pcm, self.split)
            left = np.clip(1 - np.arange(done, done + count) / total, 0, 1)
            if total == SWITCH:     # the same music may be in both, so together never louder than one
                out *= 1 - left
            out += old * left
            self._tail = (plan, lead, done + count, total) if done + count < total else None
        return out
