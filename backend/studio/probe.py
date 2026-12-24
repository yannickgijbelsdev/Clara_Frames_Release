import sys, time, urllib.parse
from clara_studio.gst import Gst
page = "data:text/html," + urllib.parse.quote("<body style='margin:0;background:transparent'><div style='width:100vw;height:50vh;background:rgba(255,0,0,.5)'></div><div style='width:100vw;height:25vh;background:rgba(255,255,255,.25)'>")
H = "video/x-raw(memory:D3D11Memory),width=640,height=360,framerate=25/1"
for name, mid in {
  "raw": "d3d11download",
  "rgba": "d3d11convert src-alpha-mode=premultiplied dest-alpha-mode=straight ! video/x-raw(memory:D3D11Memory),format=RGBA ! d3d11download",
  "bgra": "d3d11convert src-alpha-mode=premultiplied dest-alpha-mode=straight ! video/x-raw(memory:D3D11Memory),format=BGRA ! d3d11download",
}.items():
    p = Gst.parse_launch(f'webview2src location="{page}" ! {H} ! {mid} ! appsink name=s max-buffers=1 drop=true sync=false')
    p.set_state(Gst.State.PLAYING); time.sleep(5)
    s = p.get_by_name("s").emit("try-pull-sample", 5 * Gst.SECOND)
    if s:
        b = s.get_buffer().extract_dup(0, 640 * 360 * 4)
        print("PROBE", name, s.get_caps().get_structure(0).get_value("format"), [tuple(b[(y * 640 + 300) * 4:][:4]) for y in (50, 220, 340)], flush=True)
    else: print("PROBE", name, "no sample", flush=True)
    p.set_state(Gst.State.NULL)
