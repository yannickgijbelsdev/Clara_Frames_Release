"""Finds the cameras, capture cards, NDI sources and sound inputs of this computer."""
import logging
import threading

from .gst import Gst, has

log = logging.getLogger("studio")

# Windows also offers SDI cards from Blackmagic as a webcam. The card itself works better.
DECKLINK_AS_WEBCAM = ("decklink video capture", "blackmagic wdm capture")


def kind_of(factory: str, properties: dict) -> str:
    if factory.startswith("decklink"):
        return "sdi"
    if factory.startswith("ndi"):
        return "ndi"
    return "camera"


def pick_caps(structures: list, width: int, height: int, fps: float):
    """The index of the camera mode that fits the broadcast best: first enough frames per second,
    then the size closest to the broadcast, then uncompressed. `structures` holds
    (media type, width, height, highest fps)."""
    best, best_score = None, None
    for i, (media, w, h, rate) in enumerate(structures):
        if media not in ("video/x-raw", "image/jpeg") or not w or not h:
            continue
        smooth = min(rate or fps, fps) / fps
        size = min(w * h, width * height) / max(w * h, width * height)
        shape = 0 if abs(w / h - width / height) < 0.05 else 1
        score = (smooth >= 0.95, size - 0.3 * shape, smooth, media == "video/x-raw")
        if best_score is None or score > best_score:
            best, best_score = i, score
    return best


def _highest(value, default=0):
    """The highest value of a caps field, which can be one value, a list or a range."""
    if value is None:
        return default
    if isinstance(value, (int, float)):
        return value
    if isinstance(value, Gst.IntRange):
        return value.range.stop - 1 if hasattr(value, "range") else default
    if isinstance(value, Gst.Fraction):
        return value.num / value.denom if value.denom else default
    if isinstance(value, Gst.FractionRange):
        return _highest(value.stop, default)
    if isinstance(value, (list, tuple, Gst.ValueList, Gst.ValueArray)):
        return max((_highest(v) for v in value), default=default)
    return default


def modes(caps) -> list:
    out = []
    for i in range(caps.get_size() if caps else 0):
        s = caps.get_structure(i)
        get = lambda k: s.get_value(k) if s.has_field(k) else None  # noqa: E731
        try:
            out.append((s.get_name(), _highest(get("width")), _highest(get("height")),
                        _highest(get("framerate"))))
        except TypeError:  # a kind of value that the bindings cannot read
            out.append((s.get_name(), 0, 0, 0))
    return out


class Devices:
    def __init__(self):
        self._lock = threading.Lock()
        self._monitor = None
        self._found = {}

    def start(self):
        monitor = Gst.DeviceMonitor.new()
        monitor.add_filter("Video/Source", None)
        monitor.add_filter("Source/Video", None)
        monitor.add_filter("Audio/Source", None)
        monitor.add_filter("Source/Audio/Video/Network", None)
        monitor.set_show_all_devices(False)
        if not monitor.start():
            log.warning("This computer has no way to find cameras")
            return
        self._monitor = monitor

    def stop(self):
        if self._monitor:
            self._monitor.stop()
            self._monitor = None

    def refresh(self) -> list:
        """The devices as plain data. The device objects stay here, for `source`."""
        if not self._monitor:
            return []
        found = {}
        for dev in self._monitor.get_devices() or []:
            entry = self._describe(dev)
            if entry:
                found.setdefault(entry["id"], (entry, dev))
        if any(e["kind"] == "sdi" for e, _ in found.values()):
            found = {k: v for k, v in found.items()
                     if not (v[0]["kind"] == "camera" and v[0]["name"].lower().startswith(DECKLINK_AS_WEBCAM))}
        with self._lock:
            self._found = found
        return sorted((e for e, _ in found.values()), key=lambda e: (e["kind"], e["name"].lower()))

    @staticmethod
    def _describe(dev):
        name, classes = dev.get_display_name(), dev.get_device_class()
        element = dev.create_element(None)
        if element is None:
            return None
        factory = element.get_factory().get_name()
        props = dev.get_properties()
        prop = lambda k: props.get_value(k) if props and props.has_field(k) else None  # noqa: E731
        audio = "Audio" in classes and "Video" not in classes
        kind = kind_of(factory, {})
        if kind == "sdi":
            if audio:  # the sound of an SDI input comes along with its picture
                return None
            number = element.get_property("device-number")
            return {"id": f"sdi:{number}", "kind": "sdi", "name": name, "device": number}
        if kind == "ndi":
            ndi_name = element.get_property("ndi-name") or name
            return {"id": f"ndi:{ndi_name}", "kind": "ndi", "name": ndi_name, "device": ndi_name}
        if audio and (prop("device.class") == "monitor" or prop("wasapi2.device.loopback")):
            return None  # what the speakers play is not an input
        path = None
        for key in ("device-path", "device.path", "api.v4l2.path", "device.id", "device.strid", "node.name"):
            path = path or prop(key)
        if path is None:
            for key in ("device-path", "device", "unique-id"):
                if element.find_property(key) is not None and isinstance(element.get_property(key), str):
                    path = path or element.get_property(key)
        kind = "audio" if audio else "camera"
        return {"id": f"{kind}:{path or name}", "kind": kind, "name": name, "device": path or name}

    def source(self, device_id: str, width: int, height: int, fps: float):
        """A new source element for a camera or sound input, and the camera mode to use."""
        with self._lock:
            item = self._found.get(device_id)
        if not item:
            self.refresh()
            with self._lock:
                item = self._found.get(device_id)
        if not item:
            raise RuntimeError("Not connected")
        entry, dev = item
        caps = None
        if entry["kind"] == "camera":
            all_caps = dev.get_caps()
            best = pick_caps(modes(all_caps), width, height, fps)
            if best is not None:
                caps = Gst.Caps.new_empty()
                caps.append_structure(all_caps.get_structure(best).copy())
                features = all_caps.get_features(best)
                if features:
                    caps.set_features(0, features.copy())
        return dev.create_element(None), caps


def capabilities() -> dict:
    """Which kinds of input and output this computer can use."""
    return {"ndi_in": has("ndisrc"), "ndi_out": has("ndisink"), "sdi": has("decklinkvideosrc"),
            "srt": has("srtsink"), "sdi_outputs": sdi_outputs()}


def sdi_outputs() -> list:
    if not has("decklinkvideosink"):
        return []
    monitor = Gst.DeviceMonitor.new()
    monitor.add_filter("Video/Sink", None)
    out = []
    for dev in monitor.get_devices() or []:
        element = dev.create_element(None)
        if element and element.get_factory().get_name() == "decklinkvideosink":
            out.append({"device": element.get_property("device-number"), "name": dev.get_display_name()})
    return out
