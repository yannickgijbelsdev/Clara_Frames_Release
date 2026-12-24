"""Chooses the camera by who is speaking. Only the decision; the engine does the cut."""

TALKED = 0.5        # seconds of real sound before somebody counts as a speaker, so a cough or "yes" does nothing
PAUSE = 0.8         # a shorter silence is a pause within a sentence
BLEED = 10          # dB: a microphone this much softer than the loudest one hears somebody else
FALL = 40           # dB per second that the measured loudness goes down
TOGETHER = 1.5      # seconds of talking at the same time until the wide shot
SILENCE = 5         # seconds without a speaker until the wide shot


class Director:
    def __init__(self):
        self.loudness = {}      # sound -> dB, up at once and down slowly
        self.voiced = {}        # sound -> seconds of sound since it began to talk
        self.heard_at = {}      # sound -> the last moment with sound
        self.last = None
        self.together_since = None
        self.quiet_since = None
        self.speaking = []

    def look(self, now: float, levels: dict, links: dict, wide: str, live: str, threshold: float):
        """The input that should be live, or None to leave it. `levels` holds the dB of each sound that counts,
        `links` which camera belongs to which sound."""
        passed = min(now - self.last, 1) if self.last is not None else 0
        self.last = now
        self.loudness = {s: max(db, self.loudness.get(s, -90) - FALL * passed) for s, db in levels.items()}
        loudest = max(self.loudness.values(), default=-90)
        for sound in list(self.voiced):
            if sound not in levels:
                del self.voiced[sound]
        for sound, db in levels.items():
            if db >= threshold and self.loudness[sound] >= loudest - BLEED:
                self.voiced[sound] = self.voiced.get(sound, 0) + passed
                self.heard_at[sound] = now
            elif now - self.heard_at.get(sound, -PAUSE) > PAUSE:
                self.voiced[sound] = 0
        self.speaking = [s for s in levels if self.voiced.get(s, 0) >= TALKED]

        cameras = {}
        for sound in self.speaking:
            if links.get(sound):
                cameras[links[sound]] = max(cameras.get(links[sound], -90), self.loudness[sound])
        self.together_since = (self.together_since or now) if len(cameras) > 1 else None
        self.quiet_since = None if self.speaking else (self.quiet_since or now)

        if not cameras:
            return wide if wide and self.quiet_since is not None and now - self.quiet_since >= SILENCE else None
        if len(cameras) == 1:
            camera = next(iter(cameras))
            # Not in a silence, because then the previous speaker may just as well go on.
            heard = any(links.get(s) == camera and now - self.heard_at[s] < 0.25 for s in self.speaking)
            return camera if heard else None
        if wide and (live == wide or now - self.together_since >= TOGETHER):
            return wide
        return None if live in cameras else max(cameras, key=cameras.get)
