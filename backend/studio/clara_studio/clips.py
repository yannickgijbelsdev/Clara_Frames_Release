"""Records conversations by itself: every camera in a file of its own, without overlays, with subtitles.

While this is on, the cameras are compressed all the time and the last seconds stay in memory. So when
it turns out to be a conversation, its beginning is still there."""
import csv
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
import wave
from collections import deque
from datetime import datetime
from pathlib import Path

from .autocut import Director
from .config import config_dir
from .gst import Gst
from .outputs import APPSRC, Output, h264_text, pick_encoder, set_encoder
from .problem import Problem
from .runner import CLOCK, Runner
from .sources import AUDIO_CAPS
from .speech import RATE, fetch_model

log = logging.getLogger("studio")

BITRATE = 8000                  # kbit/s per camera
MIX_LATENCY = 80 * Gst.MSECOND
MAX_CAMERAS = 6
EXTRA = 8                       # seconds in memory on top of the time in which the people have to speak
BEFORE = 5                      # seconds of the recording before the first voice
SHORTEST = 10                   # seconds between the first and the last voice. Less is a greeting: thrown away
LONGEST = 2 * 3600
ROOM_TO_START, ROOM_TO_GO_ON = 5 * 10 ** 9, 2 * 10 ** 9     # free bytes on the disk
SLOW = 0.85                     # part of the pictures that has to be recorded in time
DETAILS = "conversation.json"


class Talk:
    """Decides what a conversation is: `people` microphones that speak within `window` seconds (one is enough
    when somebody may also speak alone), until nobody has spoken for `quiet` seconds. Only the decision."""
    def __init__(self):
        self.director = Director()
        self.spoke = {}         # microphone -> the last moment that it heard a voice
        self.began = 0          # the first voice after a silence
        self.going = False

    def look(self, now: float, levels: dict, threshold: float, people: int, window: float, quiet: float):
        """True when a conversation starts, False when it ends, otherwise None."""
        self.director.look(now, levels, {}, "", None, threshold)
        if self.director.speaking and now - self.last >= quiet:
            self.began = now
        for mic in self.director.speaking:
            self.spoke[mic] = now
        if self.going:
            if now - self.last >= quiet:
                self.end()
                return False
        elif sum(now - at <= window for at in self.spoke.values()) >= people:
            self.going = True
            return True
        return None

    @property
    def last(self) -> float:
        return max(self.spoke.values(), default=float("-inf"))

    def end(self):
        self.going = False
        self.spoke = {}


class Tape(Runner):
    """Compresses the chosen cameras and the sound of the microphones, all the time."""
    def __init__(self, clips, key):
        super().__init__("conversations")
        self.clips, self.engine, self.key = clips, clips.engine, key
        self.cameras, self.sounds, self.base_time, self.fmt = key
        self.broken, self.used = set(), ""
        self.came, self.done = 0, 0     # pictures
        self._in = {}                   # (input, is it video) -> appsrc

    def build(self):
        encoder, aac = pick_encoder(self.broken)
        self.used = encoder[0]
        sink = "sync=false async=false emit-signals=true"
        parts = [f"appsrc name=v{i} {APPSRC} max-buffers=10 leaky-type=downstream ! queue max-size-buffers=3 ! {h264_text(encoder, f'enc{i}')}"
                 f"appsink name=vout{i} {sink} " for i in range(len(self.cameras))]
        parts += [f"appsrc name=a{i} {APPSRC} max-buffers=200 leaky-type=downstream ! amix. " for i in range(len(self.sounds))]
        parts.append(
            f"audiomixer name=amix force-live=true ignore-inactive-pads=true latency={MIX_LATENCY} ! {AUDIO_CAPS} ! tee name=t "
            f"t. ! queue ! audioconvert ! audioresample ! {aac} name=aenc ! aacparse ! audio/mpeg,mpegversion=4,stream-format=raw ! "
            f"identity single-segment=true ! appsink name=aout {sink} "
            f"t. ! queue ! audioconvert ! audioresample ! audio/x-raw,format=S16LE,rate={RATE},channels=1 ! "
            f"identity single-segment=true ! appsink name=speech {sink} "
            f"audiotestsrc is-live=true wave=silence ! {AUDIO_CAPS} ! queue ! amix. ")
        pipeline = Gst.parse_launch("".join(parts))
        get = pipeline.get_by_name
        fps = self.fmt[2] / self.fmt[3]
        for i, camera in enumerate(self.cameras):
            set_encoder(get(f"enc{i}"), encoder, BITRATE, round(fps))
            get(f"vout{i}").connect("new-sample", self._out, camera)
        get("aenc").set_property("bitrate", 160000)
        get("aout").connect("new-sample", self._out, "sound")
        get("speech").connect("new-sample", self._out, "speech")
        # Same zero point as the mixer, so the times of the inputs count here too.
        pipeline.set_start_time(Gst.CLOCK_TIME_NONE)
        pipeline.set_base_time(self.base_time)
        self._in = {**{(c, True): get(f"v{i}") for i, c in enumerate(self.cameras)},
                    **{(s, False): get(f"a{i}") for i, s in enumerate(self.sounds)}}
        return pipeline

    def push(self, input_id, is_video, sample, offset):
        appsrc = self._in.get((input_id, is_video))
        if appsrc is None:
            return
        if is_video:
            self.came += 1
        pad = appsrc.get_static_pad("src")
        if abs(pad.get_offset() - offset) > Gst.MSECOND:
            pad.set_offset(offset)
        appsrc.emit("push-sample", sample)

    def _out(self, sink, name):
        sample = sink.emit("pull-sample")
        if sample:
            self.done += name in self.cameras
            self.clips.on_tape(name, sample)
        return Gst.FlowReturn.OK

    def set_volumes(self):
        for (input_id, is_video), appsrc in list(self._in.items()):
            source = self.engine.sources.get(input_id)
            pad = appsrc.get_static_pad("src").get_peer()
            if not is_video and source and pad:
                pad.set_property("volume", 0.0 if source.spec["muted"] else float(source.spec["volume"]))

    def on_playing(self):
        self.state, self.error = "running", ""

    def failed(self, message):
        self.broken.add(self.used)

    def _teardown(self):
        self._in = {}
        super()._teardown()


class Take(Output):
    """One camera of one conversation in a file."""
    def __init__(self, engine, folder: Path, name: str):
        super().__init__(engine, {"name": name, "kind": "record"})
        self.folder, self.base = folder, name
        self.files = []         # [file name, time of its first picture]. More than one after an error
        self._backlog = deque()

    def new_file(self) -> Path:
        name = self.base + (f" ({len(self.files) + 1})" if self.files else "") + ".mp4"
        self.files.append([name, None])
        return self.folder / name

    def push(self, sample, is_video):
        """What was in memory comes before the file is open."""
        with self._order:
            self._backlog.append((sample, is_video))
            while self._video is not None and self._audio is not None and self._backlog:
                self._push(*self._backlog.popleft())
            if self.files and self.files[-1][1] is None:
                self.files[-1][1] = self._offset


class Conversation:
    """What is being recorded now."""
    def __init__(self, engine, root: Path, cameras: list, mics: list, zero: int, started: float):
        name = f"{datetime.fromtimestamp(started):%Y-%m-%d %H.%M.%S}"
        self.folder = root / name
        self.folder.mkdir(parents=True)
        self.zero = zero                            # running time of the first sound, in nanoseconds
        self.mics = [m["id"] for m in mics]
        self.takes = {c["id"]: Take(engine, self.folder, f"{n} {file_name(c['name'])}") for n, c in enumerate(cameras, 1)}
        self.details = {"id": uuid.uuid4().hex, "started": round(started), "seconds": 0, "state": "recording", "error": "",
                        "cameras": [], "mics": mics}
        self.sound = wave.open(str(self.folder / "sound.wav"), "wb")
        self.sound.setnchannels(1)
        self.sound.setsampwidth(2)
        self.sound.setframerate(RATE)
        self.samples = 0
        self._levels = open(self.folder / "levels.csv", "w", newline="", encoding="utf-8")
        self.levels = csv.writer(self._levels)
        self.names = {c["id"]: c["name"] for c in cameras}
        for take in self.takes.values():
            take.start()

    def add_sound(self, pts: int, data: bytes):
        """On its place in time: after an error in the sound there is silence, not a shift."""
        place = round((pts - self.zero) * RATE / Gst.SECOND)
        if place - self.samples > RATE // 20:
            self.sound.writeframes(bytes(2 * (place - self.samples)))
            self.samples = place
        self.sound.writeframes(data)
        self.samples += len(data) // 2

    def add_levels(self, now: float, levels: dict):
        self.levels.writerow([round(now - self.zero / Gst.SECOND, 2), *(levels.get(m, -90) for m in self.mics)])

    def close(self):
        stopping = [threading.Thread(target=t.stop, kwargs={"wait": 20}) for t in self.takes.values()]
        for t in stopping:
            t.start()
        for t in stopping:
            t.join()
        self.sound.close()
        self._levels.close()
        self.details["seconds"] = round(self.samples / RATE)
        self.details["cameras"] = [{"id": i, "name": self.names[i], "file": file, "start": round((offset - self.zero) / Gst.SECOND, 3)}
                                   for i, take in self.takes.items() for file, offset in take.files if offset is not None]


class Clips:
    def __init__(self, engine):
        self.engine = engine
        self.guard = threading.RLock()
        self.tape = None
        self.now = None             # the Conversation that is being recorded
        self.saved = {}             # id -> (folder, details)
        self.error = ""
        self.slow = False
        self.progress = None        # of the download of the speech recognition, 0 to 1
        self._talk = Talk()
        self._memory = {}           # camera, "sound" or "speech" -> what was on the tape in the last seconds
        self._levels = deque()
        self._loaded = None
        self._cleaned = float("-inf")
        self._measured = (0, 0, 0)  # when, and how many pictures came in and were done
        self._again_at = 0          # the next attempt to download
        self.speech_error = ""
        self._job = None            # (id, process) of the speech recognition
        self._model = None
        self._stopped = threading.Event()
        self._thread = None

    @property
    def conf(self) -> dict:
        return self.engine.conf["clips"]

    @property
    def root(self) -> Path:
        return Path(self.engine.conf["record_dir"]) / "Conversations"

    # -- settings
    def set(self, on=None, cameras=None, sounds=None, people=None, window=None, quiet=None, keep_days=None, **_):
        engine = self.engine
        with engine.lock:
            conf = dict(self.conf)
            inputs = {s["id"]: s for s in engine.conf["inputs"]}
            if cameras is not None:
                conf["cameras"] = [c for c in dict.fromkeys(cameras) if c in inputs and inputs[c]["kind"] != "audio"] or None
                if len(conf["cameras"] or []) > MAX_CAMERAS:
                    raise Problem(f"Choose at most {MAX_CAMERAS} cameras")
            if sounds is not None:
                conf["sounds"] = [s for s in dict.fromkeys(sounds) if s in inputs] or None
            for name, value, low, high in (("people", people, 1, 2), ("window", window, 5, 120), ("quiet", quiet, 5, 120), ("keep_days", keep_days, 0, 365)):
                if value is not None:
                    conf[name] = int(min(max(float(value), low), high))
            if on is not None:
                conf["on"] = bool(on)
            before, engine.conf["clips"] = self.conf, conf
            try:
                if conf["on"]:
                    if not self.cameras():
                        raise Problem("Add a camera to the Studio first")
                    if len(engine.talk_mics()) < conf["people"]:
                        raise Problem("Choose your microphones first, so the Studio hears who is speaking")
                    if not self.sounds():
                        raise Problem("Choose the sound that has to be recorded first")
            except Problem:
                engine.conf["clips"] = before
                raise
            engine._save()

    def cameras(self) -> list:
        """Not chosen yet: the cameras of the automatic cuts, or else the first ones."""
        engine, chosen = self.engine, self.conf["cameras"]
        pictures = [s["id"] for s in list(engine.conf["inputs"]) if s["kind"] != "audio"]
        if chosen is None:
            auto = engine.conf["auto_cut"]
            chosen = ([p for p in pictures if p in auto["links"].values() or p == auto["wide"]] or pictures)[:MAX_CAMERAS]
        return chosen

    def sounds(self) -> list:
        """Not chosen yet: the microphones that are in the Studio itself, or else every sound input."""
        engine, chosen = self.engine, self.conf["sounds"]
        if chosen is None:
            inputs = list(engine.conf["inputs"])
            mics = engine.talk_mics()
            chosen = [s["id"] for s in inputs if s["id"] in mics] or [s["id"] for s in inputs if s["kind"] == "audio"]
        return chosen

    # -- start and stop
    def start(self):
        self._thread = threading.Thread(target=self._keep, name="conversations", daemon=True)
        self._thread.start()
        threading.Thread(target=self._listen, name="conversation ears", daemon=True).start()

    def _listen(self):
        while not self._stopped.wait(0.1):
            try:
                self.step()
            except Exception:  # noqa: BLE001 - the broadcast goes on
                log.exception("Listening for a conversation failed")

    def stop(self):
        self._stopped.set()
        if self._thread:
            self._thread.join(30)
        self._end()
        if self.tape:
            self.tape.stop()
        if self._job:
            self._job[1].kill()
            self._job[1].wait(10)

    def _keep(self):
        """Everything that may take a while, so the cuts and the broadcast never wait for it."""
        while not self._stopped.is_set():
            for task in (self._keep_tape, self._keep_list, self._keep_speech):
                try:
                    task()
                except Exception as e:  # noqa: BLE001 - the broadcast goes on
                    self.error = str(e)
                    log.exception("Conversations")
            self._stopped.wait(1)

    def _keep_tape(self):
        """A tape that fits the settings, the inputs and the mixer of this moment."""
        engine = self.engine
        ready = engine.program and engine.program.ready.is_set()
        key = (tuple(self.cameras()), tuple(self.sounds()), engine.base_time, engine.fmt) if self.conf["on"] and ready else None
        if key and not (key[0] and key[1]):
            key = None
        if (self.tape.key if self.tape else None) != key:
            self._end()
            if self.tape:
                tape, self.tape = self.tape, None
                tape.stop()
            with self.guard:
                self._memory, self._talk = {}, Talk()
                self._levels.clear()
            if key:
                tape = Tape(self, key)
                tape.start()
                self.tape = tape
            self._measured = (time.monotonic(), 0, 0)
            self.slow = False
        tape = self.tape
        if tape and time.monotonic() - self._measured[0] >= 10:
            _, came, done = self._measured
            self.slow = tape.state == "running" and tape.came - came > 50 and (tape.done - done) / (tape.came - came) < SLOW
            self._measured = (time.monotonic(), tape.came, tape.done)
        if tape:
            tape.set_volumes()
            room = free(self.root)
            if room < ROOM_TO_START:
                self.error = "The disk is almost full, so nothing is recorded"
                if room < ROOM_TO_GO_ON:
                    self._end()
            elif self.error:
                self.error = ""

    # -- what comes from the tape
    def push(self, input_id, is_video, sample, offset):
        tape = self.tape
        if tape:
            tape.push(input_id, is_video, sample, offset)

    def on_tape(self, name, sample):
        buf = sample.get_buffer()
        item = (buf.pts, buf.extract_dup(0, buf.get_size())) if name == "speech" else (buf.pts, sample)
        with self.guard:
            memory = self._memory.setdefault(name, deque())
            memory.append(item)
            oldest = buf.pts - (self.conf["window"] + EXTRA) * Gst.SECOND
            while memory[0][0] < oldest:
                memory.popleft()
            if self.now:
                self._record(name, item)

    def _record(self, name, item):
        conversation = self.now
        if name == "speech":
            if item[0] >= conversation.zero:
                conversation.add_sound(*item)
        elif name == "sound":
            for take in conversation.takes.values():
                take.push(item[1], False)
        elif name in conversation.takes:
            conversation.takes[name].push(item[1], True)

    # -- ten times a second
    def step(self):
        tape = self.tape
        if not tape or tape.state != "running":
            return
        now = (CLOCK.get_time() - tape.base_time) / Gst.SECOND
        engine, conf = self.engine, self.conf
        mics = engine.talk_mics()
        heard = engine.heard_levels()
        levels = {m: heard[m] for m in mics if m in heard}
        with self.guard:
            if self._talk.going and not self.now:       # it was ended by something else
                self._talk.end()
            self._levels.append((now, levels))
            while self._levels[0][0] < now - conf["window"] - EXTRA:
                self._levels.popleft()
            if self.now:
                self.now.add_levels(now, levels)
            changed = self._talk.look(now, levels, engine.conf["talk"]["threshold"], conf["people"], conf["window"], conf["quiet"])
            if changed:
                self._begin(now, mics)
            long = self.now and now - self.now.zero / Gst.SECOND > LONGEST
        if changed is False or long:
            threading.Thread(target=self._end, daemon=True).start()

    def _begin(self, now, mics):
        speech = self._memory.get("speech")
        if not speech or self.error:
            self._talk.end()
            return
        engine, start = self.engine, (self._talk.began - BEFORE) * Gst.SECOND
        zero = next((pts for pts, _ in speech if pts >= start), speech[-1][0])
        names = {s["id"]: s["name"] for s in list(engine.conf["inputs"])}
        seen = engine.vmix.seen
        heard = {**{i["id"]: i["name"] for i in (seen["inputs"] if seen else [])}, **names}
        links = engine.conf["auto_cut"]["links"]
        self.now = Conversation(
            engine, self.root, [{"id": c, "name": names.get(c, "Camera")} for c in self.tape.cameras],
            [{"id": m, "name": heard.get(m, "Microphone"), "camera": links.get(m, "")} for m in mics],
            zero, time.time() - (now - zero / Gst.SECOND))
        self._write(self.now.folder, self.now.details)
        # In the order of time, as it would have come.
        everything = [(item[0], name, item) for name, memory in self._memory.items() for item in memory if item[0] >= zero]
        for _, name, item in sorted(everything, key=lambda e: e[:2]):
            self._record(name, item)
        for at, levels in self._levels:
            if at >= zero / Gst.SECOND:
                self.now.add_levels(at, levels)
        engine.on_change()

    def _end(self):
        with self.guard:
            conversation, self.now = self.now, None
            spoken = self._talk.last - self._talk.began if self._talk.going else None
            self._talk.end()
        if not conversation:
            return
        conversation.close()
        details, folder = conversation.details, conversation.folder
        if not details["cameras"] or (spoken is not None and spoken < SHORTEST):
            remove(folder)
            return
        details["state"] = "waiting"
        self._write(folder, details)
        self.saved[details["id"]] = (folder, details)
        self.engine.on_change()

    # -- the recordings on the disk
    @staticmethod
    def _write(folder: Path, details: dict):
        new = folder / (DETAILS + ".new")
        new.write_text(json.dumps(details, ensure_ascii=False, indent=2), "utf-8")
        os.replace(new, folder / DETAILS)

    def _keep_list(self):
        root = self.root
        if self._loaded != root:
            found = {}
            for file in root.glob(f"*/{DETAILS}"):
                try:
                    details = json.loads(file.read_text("utf-8"))
                    if self.now and file.parent == self.now.folder:
                        continue
                    if details["state"] == "recording":     # the computer stopped in the middle of it
                        details.update(cameras=details["cameras"] or [
                            {"id": "", "name": video.stem, "file": video.name, "start": 0} for video in sorted(file.parent.glob("*.mp4"))])
                    if details["state"] in ("recording", "writing"):
                        details["state"] = "waiting"
                    found[details["id"]] = (file.parent, details)
                except (OSError, ValueError, KeyError, TypeError):
                    log.warning("This recording cannot be read: %s", file.parent.name)
            self.saved, self._loaded = found, root
            self.engine.on_change()
        if time.monotonic() - self._cleaned > 3600 and self.conf["keep_days"]:
            self._cleaned = time.monotonic()
            for item_id, (folder, details) in list(self.saved.items()):
                if time.time() - details["started"] > self.conf["keep_days"] * 86400 and details["state"] in ("ready", "failed"):
                    remove(folder)
                    self.saved.pop(item_id, None)

    def _keep_speech(self):
        """Writes down one conversation at a time, and starts only when nobody is being recorded."""
        if self._job:
            item_id, process = self._job
            if process.poll() is None:
                return
            self._job = None
            if item_id in self.saved:
                folder, details = self.saved[item_id]
                fine = process.returncode == 0
                if not fine:
                    log.warning("Speech recognition: %s", (config_dir() / "speech.log").read_text("utf-8", "replace")[-2000:])
                details.update(state="ready" if fine else "failed", error="" if fine else "The subtitles could not be made")
                self._write(folder, details)
                self.engine.on_change()
        waiting = [i for i, (_, d) in self.saved.items() if d["state"] == "waiting"]
        if not self._model and (waiting or self.conf["on"]):
            self._get_model()
        if not waiting or self.now or not self._model:
            return
        folder, details = self.saved[waiting[0]]
        details["state"] = "writing"
        package = Path(__file__).parent.parent
        extra = {"creationflags": subprocess.BELOW_NORMAL_PRIORITY_CLASS | subprocess.CREATE_NO_WINDOW} if sys.platform == "win32" else {}
        with open(config_dir() / "speech.log", "w", encoding="utf-8") as out:
            process = subprocess.Popen([sys.executable, "-m", "clara_studio.speech", str(self._model), str(folder)], cwd=package,
                                       stdin=subprocess.DEVNULL, stdout=out, stderr=out, env={**os.environ, "PYTHONIOENCODING": "utf-8"}, **extra)
        self._job = (waiting[0], process)
        self.engine.on_change()

    def _get_model(self):
        """In a thread of its own, because the first time it is a big download."""
        if self.progress is not None or time.monotonic() < self._again_at:
            return
        self.progress = 0

        def get():
            try:
                self._model = fetch_model(config_dir() / "speech", lambda part: setattr(self, "progress", round(part, 2)), self._stopped.is_set)
                self.speech_error = ""
            except Exception as e:  # noqa: BLE001 - recording goes on without it
                log.warning("Speech recognition: %s", e)
                self.speech_error = "The speech recognition could not be downloaded. The Studio tries again in a minute"
                self._again_at = time.monotonic() + 60
            finally:
                self.progress = None
        threading.Thread(target=get, name="speech download", daemon=True).start()

    # -- for the Studio page
    def _find(self, item_id):
        if item_id not in self.saved:
            raise Problem("This recording no longer exists")
        return self.saved[item_id]

    def text(self, item_id) -> list:
        folder, details = self._find(item_id)
        try:
            found = json.loads((folder / "text.json").read_text("utf-8"))["captions"]
        except (OSError, ValueError, KeyError):
            raise Problem("There is no text for this recording yet") from None
        names = [m["name"] for m in details["mics"]]
        return [{"start": c["start"], "text": c["text"], "speaker": names[c["speaker"]] if c["speaker"] is not None else ""} for c in found]

    def open(self, item_id):
        folder, _ = self._find(item_id)
        if not folder.is_dir():
            raise Problem("This folder no longer exists")
        if sys.platform == "win32":
            os.startfile(folder)
        else:
            subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", str(folder)])

    def delete(self, item_id):
        folder, details = self._find(item_id)
        if details["state"] == "writing":
            raise Problem("The subtitles are being made. Try again in a moment")
        remove(folder)
        self.saved.pop(item_id, None)
        self.engine.on_change()

    def state(self) -> dict:
        now, tape = self.now, self.tape
        newest = sorted(list(self.saved.values()), key=lambda s: -s[1]["started"])[:50]
        return {**self.conf, "cameras": self.cameras(), "sounds": self.sounds(), "mics": len(self.engine.talk_mics()),
                "since": now.details["started"] if now else None,
                "error": self.error or (tape.error if tape and tape.state == "retrying" else ""), "slow": self.slow,
                "download": self.progress, "speech_error": self.speech_error,
                "saved": [{**{k: d[k] for k in ("id", "started", "seconds", "state", "error")}, "cameras": len({c["name"] for c in d["cameras"]})}
                          for _, d in newest]}


def file_name(name: str) -> str:
    return " ".join(re.sub(r"[^\w()-]+", " ", name).split())[:60].strip() or "Camera"


def free(folder: Path) -> int:
    while not folder.exists() and folder != folder.parent:
        folder = folder.parent
    return shutil.disk_usage(folder).free


def remove(folder: Path):
    try:
        shutil.rmtree(folder)
    except FileNotFoundError:
        pass
    except OSError as e:
        raise Problem("This recording is still open in another program") from e
