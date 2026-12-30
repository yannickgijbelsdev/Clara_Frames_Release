"""The screens of this computer, and a window that fills one of them completely."""
import ctypes
import sys
import threading
import time

from clara_studio.gst import has

SINK = next((s for s in ("d3d11videosink", "glimagesink", "ximagesink") if has(s)), "autovideosink") if sys.platform == "win32" else "ximagesink"
FULL_HD = (1920, 1080)


def fps_of(rate: int) -> tuple:
    """Pictures per second for a screen: as many as it shows, 60 at most."""
    return {59: (60000, 1001), 29: (30000, 1001), 23: (24000, 1001)}.get(rate, (rate, 1) if 24 <= rate <= 60 else (60, 1) if rate > 60 else (50, 1))


def screens() -> list:
    if sys.platform != "win32":
        return []
    from ctypes import wintypes

    class Info(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("all", wintypes.RECT), ("work", wintypes.RECT), ("flags", wintypes.DWORD), ("name", wintypes.WCHAR * 32)]
    user32, found = ctypes.WinDLL("user32"), []
    user32.SetThreadDpiAwarenessContext.argtypes, user32.SetThreadDpiAwarenessContext.restype = [ctypes.c_void_p], ctypes.c_void_p
    before = user32.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4))      # real pixels, also when Windows shows everything larger
    kind = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HMONITOR, wintypes.HDC, ctypes.POINTER(wintypes.RECT), wintypes.LPARAM)

    def one(monitor, _dc, _rect, _data):
        info = Info(size=ctypes.sizeof(Info))
        if user32.GetMonitorInfoW(wintypes.HMONITOR(monitor), ctypes.byref(info)):
            mode = ctypes.create_string_buffer(220)     # DEVMODEW: its own size at 68, the refresh rate at 184
            ctypes.c_uint16.from_buffer(mode, 68).value = 220
            user32.EnumDisplaySettingsW(info.name, wintypes.DWORD(0xFFFFFFFF), mode)
            r = info.all
            found.append({"id": info.name, "name": "Display " + "".join(c for c in info.name if c.isdigit()), "x": r.left, "y": r.top, "width": r.right - r.left, "height": r.bottom - r.top,
                          "rate": ctypes.c_uint32.from_buffer(mode, 184).value, "main": bool(info.flags & 1)})
        return True
    user32.EnumDisplayMonitors.argtypes = [wintypes.HDC, ctypes.c_void_p, kind, wintypes.LPARAM]
    user32.EnumDisplayMonitors(None, None, kind(one), 0)
    if before:
        user32.SetThreadDpiAwarenessContext(before)
    return sorted(found, key=lambda s: s["id"])


class Window:
    """Without a border and without the mouse. On the main screen, where people work, another window can go in front of it."""
    def __init__(self, screen: str, title: str, on_close):
        self.screen, self.title, self.on_close = screen, title, on_close
        self.place = next((s for s in screens() if s["id"] == screen), None)
        if not self.place:
            raise RuntimeError("This screen is not connected")
        self.handle, self._made, self._looked, self._there = 0, threading.Event(), time.monotonic(), True
        threading.Thread(target=self._run, name="window", daemon=True).start()
        if not self._made.wait(10) or not self.handle:
            raise RuntimeError("Windows does not give a window")

    def there(self) -> bool:
        """Is the screen still connected, with the same size?"""
        if time.monotonic() - self._looked > 2:
            self._looked = time.monotonic()
            self._there = next((s for s in screens() if s["id"] == self.screen), None) == self.place
        return self._there

    def _run(self):
        from ctypes import wintypes
        user32, kernel32 = ctypes.WinDLL("user32"), ctypes.WinDLL("kernel32")
        user32.SetThreadDpiAwarenessContext.argtypes = [ctypes.c_void_p]
        user32.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4))
        procedure = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)
        user32.DefWindowProcW.argtypes, user32.DefWindowProcW.restype = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM], ctypes.c_ssize_t
        kernel32.GetModuleHandleW.argtypes, kernel32.GetModuleHandleW.restype = [wintypes.LPCWSTR], wintypes.HMODULE
        user32.CreateWindowExW.argtypes = [wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD, *[ctypes.c_int] * 4, wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, ctypes.c_void_p]
        user32.CreateWindowExW.restype = wintypes.HWND

        class Class(ctypes.Structure):
            _fields_ = [("style", wintypes.UINT), ("run", procedure), ("a", ctypes.c_int), ("b", ctypes.c_int), ("instance", wintypes.HINSTANCE), ("icon", wintypes.HANDLE),
                        ("cursor", wintypes.HANDLE), ("brush", wintypes.HANDLE), ("menu", wintypes.LPCWSTR), ("name", wintypes.LPCWSTR)]

        def answer(window, message, w, data):
            if message == 0x20:     # the mouse is over it
                user32.SetCursor(None)
                return 1
            if message == 0x10 or (message == 0x100 and w == 0x1B):      # closed, or Escape
                self.on_close()
                return 0
            return user32.DefWindowProcW(window, message, w, data)
        self._answer = procedure(answer)       # kept, because Windows calls it
        gdi32 = ctypes.WinDLL("gdi32")
        gdi32.GetStockObject.restype = wintypes.HANDLE
        made = Class(run=self._answer, instance=kernel32.GetModuleHandleW(None), brush=gdi32.GetStockObject(4), name="ClaraStudioPicture")
        user32.RegisterClassW(ctypes.byref(made))
        s = self.place
        extra = 0x40000 if s["main"] else 0x8 | 0x80 | 0x8000000       # a normal window, or: always on top, not in the task bar, never takes the keyboard
        self.handle = user32.CreateWindowExW(extra, "ClaraStudioPicture", f"{self.title} - Clara Studio", 0x92000000, s["x"], s["y"], s["width"], s["height"], None, None, made.instance, None)
        user32.ShowWindow(wintypes.HWND(self.handle), 5 if s["main"] else 8)
        self._made.set()
        message = wintypes.MSG()
        while user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
            user32.TranslateMessage(ctypes.byref(message))
            user32.DispatchMessageW(ctypes.byref(message))
