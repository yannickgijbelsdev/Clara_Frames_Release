"""Loads GStreamer. Import Gst from here, never from gi directly."""
import os
import sys

# Overlays are drawn on a transparent page, otherwise they would cover the cameras.
os.environ.setdefault("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "0x00000000")

if sys.platform != "linux":
    # Windows and macOS use the GStreamer wheels from PyPI, which need their paths set first.
    import gstreamer_libs
    gstreamer_libs.setup_python_environment()

import gi  # noqa: E402

gi.require_version("Gst", "1.0")
gi.require_version("GstVideo", "1.0")
from gi.repository import Gst, GstVideo  # noqa: E402,F401

Gst.init(None)


def has(element: str) -> bool:
    return Gst.ElementFactory.find(element) is not None


def quote(value) -> str:
    """A property value inside a pipeline description, so no text can add elements to it."""
    return '"' + str(value).replace("\\", "\\\\").replace('"', '\\"') + '"'


def set_props(element: Gst.Element, **props):
    """Set properties by their text form. A property that this version does not know is skipped."""
    for name, value in props.items():
        name = name.replace("_", "-")
        if element.find_property(name) is not None:
            Gst.util_set_object_arg(element, name, str(value))
