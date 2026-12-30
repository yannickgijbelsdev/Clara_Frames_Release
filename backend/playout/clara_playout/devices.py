"""The sound cards of this computer, and the audio networks of a studio, which show themselves as sound cards.

Windows Audio: every card, also Axia ("Axia Wave01"), Lawo ("R3LAY WDM Driver 1"), DHD and Dante. ASIO: the same networks
with all their channels in one driver. An id is the name of the card, or "asio:<name>#<first channel>"."""
import re
import sys

from clara_studio.gst import Gst, has, set_props

MAKES = (("axia", "Axia", r"axia|livewire|telos"), ("dhd", "DHD", r"\bdhd\b|52-7140"), ("lawo", "Lawo", r"lawo|r[3eǝƎ]lay|\bjade\b"),
         ("dante", "Dante", r"dante"))


def make_of(name: str) -> str:
    return next((id for id, _, words in MAKES if re.search(words, name, re.IGNORECASE)), "")


def _windows(kind: str) -> list:
    """What Windows itself plays on or records from, once for every card."""
    monitor = Gst.DeviceMonitor.new()
    monitor.add_filter(f"Audio/{kind}", None)
    if not monitor.start():
        return []
    try:
        rows = []
        for d in monitor.get_devices() or []:
            props = d.get_properties()
            api = (props.get_string("device.api") if props else "") or ""
            again = props is not None and props.has_field("wasapi2.device.loopback") and props.get_boolean("wasapi2.device.loopback")[1]
            if api != "asio" and not again and not d.get_display_name().startswith("Monitor of "):
                rows.append((api, d))
    finally:
        monitor.stop()
    if any(api == "wasapi2" for api, _ in rows):
        rows = [r for r in rows if r[0] == "wasapi2"]
    found = {}
    for _, d in rows:
        found.setdefault(d.get_display_name(), d)
    return [{"id": name, "name": name, "driver": "windows", "make": make_of(name), "device": d} for name, d in found.items()]


def _asio() -> list:
    """The ASIO drivers that are installed, from the list that Windows keeps of them."""
    if sys.platform != "win32" or not has("asiosink"):
        return []
    import winreg
    found = []
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\ASIO") as root:
            for n in range(winreg.QueryInfoKey(root)[0]):
                key = winreg.EnumKey(root, n)
                try:
                    with winreg.OpenKey(root, key) as k:
                        clsid = winreg.QueryValueEx(k, "CLSID")[0]
                except OSError:
                    continue
                found.append({"id": f"asio:{key}", "name": key, "driver": "asio", "make": make_of(key), "clsid": str(clsid)})
    except OSError:
        pass        # no ASIO driver on this computer
    return found


def find(kind: str = "Sink") -> list:
    return _windows(kind) + _asio()


def listed(kind: str = "Sink") -> list:
    """For the page."""
    return [{k: d[k] for k in ("id", "name", "driver", "make")} for d in find(kind)]


def element(id: str, kind: str = "Sink"):
    """The element that plays on this card or records from it. An empty id is the one Windows uses itself."""
    sink = kind == "Sink"
    if id == "test" and sink:
        return Gst.parse_launch("fakesink name=test sync=true signal-handoffs=true")
    if id == "test":
        return Gst.parse_launch("audiotestsrc is-live=true freq=700 volume=0.2")
    if id.startswith("asio:"):
        name, _, first = id.partition("#")
        first = int(first or 0)
        driver = next((d for d in _asio() if d["id"] == name), None)
        if driver is None:
            raise RuntimeError(f"The ASIO driver {name[5:]} is not on this computer")
        made = Gst.ElementFactory.make("asiosink" if sink else "asiosrc", None)
        if made is None:
            raise RuntimeError("This computer cannot use ASIO")
        # All channels at once: then more outputs can each use their own channels of one driver.
        made.set_property("device-clsid", driver["clsid"])
        made.set_property("output-channels" if sink else "input-channels", f"{first},{first + 1}")
        made.set_property("occupy-all-channels", True)
    elif id:
        device = next((d["device"] for d in _windows(kind) if d["id"] == id), None)
        if device is None:
            raise RuntimeError("The sound card is gone")
        made = device.create_element(None)
    else:
        names = ("wasapi2sink", "pulsesink", "osxaudiosink") if sink else ("wasapi2src", "pulsesrc", "osxaudiosrc")
        made = Gst.ElementFactory.make(next((s for s in names if has(s)), "autoaudiosink" if sink else "autoaudiosrc"), None)
    if made is None:
        raise RuntimeError("The sound card does not work")
    if sink:    # Sound is stretched very slightly to stay exact on the clock, instead of a jump now and then.
        set_props(made, slave_method="resample", low_latency="false")
    return made


def beep(id: str, seconds: float = 2.0):
    """A soft tone on one card, to hear which one it is."""
    pipeline = Gst.Pipeline.new(None)
    source = Gst.parse_bin_from_description(f"audiotestsrc freq=440 volume=0.1 num-buffers={round(seconds * 100)} samplesperbuffer=480 ! "
                                            "audio/x-raw,rate=48000,channels=2 ! audioconvert ! audioresample", True)
    sink = element(id)
    pipeline.add(source)
    pipeline.add(sink)
    try:
        if not source.link(sink):
            raise RuntimeError("The sound card does not accept this sound")
        pipeline.set_state(Gst.State.PLAYING)
        msg = pipeline.get_bus().timed_pop_filtered(round((seconds + 5) * Gst.SECOND), Gst.MessageType.ERROR | Gst.MessageType.EOS)
        if not msg:
            raise RuntimeError("The sound card stands still")
        if msg.type == Gst.MessageType.ERROR:
            raise RuntimeError(msg.parse_error()[0].message)
    finally:
        pipeline.set_state(Gst.State.NULL)
