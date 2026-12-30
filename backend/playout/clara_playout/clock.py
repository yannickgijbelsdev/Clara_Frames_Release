"""The exact time. The computer keeps the rhythm (monotonic), servers on the internet say what time it is."""
import logging
import os
import socket
import struct
import threading
import time

log = logging.getLogger("playout")

RATE = 48000
SERVERS = ("time.cloudflare.com", "time.google.com", "pool.ntp.org", "time.windows.com")
EVERY = 300         # seconds between two questions
_1900 = 2208988800  # seconds from 1900 to 1970


def ask(server: str, timeout: float = 2.0) -> tuple:
    """How far this computer is behind the server in seconds, and how long the question took."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.settimeout(timeout)
        s.connect((server, 123))
        # The server repeats this number, so an answer to something else is not used.
        mark = os.urandom(8)
        sent_wall, sent = time.time(), time.monotonic()
        s.send(b"\x23" + bytes(39) + mark)
        data = s.recv(512)
        took = time.monotonic() - sent
    if len(data) < 48 or data[24:32] != mark or data[0] & 7 != 4 or not 1 <= data[1] <= 15 or data[0] >> 6 == 3:
        raise ValueError("no usable answer")
    got, back = (s - _1900 + f / 2**32 for s, f in (struct.unpack("!II", data[i:i + 8]) for i in (32, 40)))
    return (got + back) / 2 - (sent_wall + took / 2), took


class Clock:
    """now() is the time on the internet, in seconds since 1970. It never jumps back more than a correction."""
    def __init__(self, ask=ask, servers=SERVERS):
        self._ask, self._servers = ask, servers
        self.offset = time.time() - time.monotonic()    # what to add to the rhythm of the computer
        self.synced_at = None       # monotonic
        self.error = None           # seconds, how wrong it can still be
        self._stop = threading.Event()

    def now(self) -> float:
        return time.monotonic() + self.offset

    def samples(self) -> int:
        return round(self.now() * RATE)

    def start(self):
        threading.Thread(target=self._loop, name="clock", daemon=True).start()

    def stop(self):
        self._stop.set()

    def _loop(self):
        while not self._stop.is_set():
            self._stop.wait(EVERY if self.sync() else 20)

    def sync(self) -> bool:
        answers = []
        for server in self._servers:
            for _ in range(3):
                try:
                    late, took = self._ask(server)
                    answers.append((took, late + time.time() - time.monotonic()))
                except (OSError, ValueError):
                    break
        if not answers:
            if self.synced_at is None:
                self.offset = time.time() - time.monotonic()
            return False
        # The quickest answers are the most exact ones. The middle one of them, so one wrong server does no harm.
        best = sorted(sorted(answers)[:5], key=lambda a: a[1])
        took, offset = best[len(best) // 2]
        if abs(offset - self.offset) > 0.05:
            log.info("The clock was %.0f ms wrong", (offset - self.offset) * 1000)
        self.offset, self.error, self.synced_at = offset, took / 2, time.monotonic()
        return True

    def state(self) -> dict:
        fresh = self.synced_at is not None and time.monotonic() - self.synced_at < 4 * EVERY
        return {"synced": fresh, "error_ms": round(self.error * 1000, 1) if fresh else None}
