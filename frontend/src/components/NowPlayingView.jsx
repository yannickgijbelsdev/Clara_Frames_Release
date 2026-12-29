import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useDesign, useEngine } from "@/lib/nowPlaying";

/** A Now playing design with a song, scaled to fit its container. The vMix page draws it with the same engine.
 * `hold` keeps the "song" or the "presenter" on screen, to style it. `viewRef` gets what the engine returns. */
export default function NowPlayingView({ design, song, hold: held = null, viewRef }) {
  const engine = useEngine();
  const box = useRef(null);
  const hold = useRef(null);
  const view = useRef(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    // The size without the scale of a canvas around it.
    const measure = () => { if (box.current) setRoom({ w: box.current.clientWidth, h: box.current.clientHeight }); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!engine) return undefined;
    view.current = engine.mount(hold.current, design);
    if (viewRef) viewRef.current = view.current;
    return () => { view.current.destroy(); view.current = null; if (viewRef) viewRef.current = null; };
    // Only for the first drawing; the effects below keep it up to date.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine]);
  useEffect(() => { view.current?.setDesign(design); }, [design, engine]);
  const { title, artist, artwork, onAir, snow } = song || {};
  const live = onAir ? JSON.stringify(onAir) : "";
  useEffect(() => { view.current?.update({ title, artist, artwork, onAir: live ? JSON.parse(live) : null, snow }); }, [title, artist, artwork, live, snow, engine]);
  useEffect(() => { view.current?.hold(held); }, [held, engine]);

  const k = Math.min(room.w / design.width, room.h / design.height) || 0;
  return (
    <div ref={box} className="overlay-surface" style={{ position: "absolute", inset: 0, overflow: "hidden", pointerEvents: "none" }}>
      <div ref={hold} style={{ position: "absolute", width: design.width, height: design.height, transformOrigin: "top left", transform: `scale(${k})`,
        left: (room.w - design.width * k) / 2, top: (room.h - design.height * k) / 2 }} />
    </div>
  );
}

/** The "now_playing" element on a scene or overlay canvas. */
export function NowPlayingElement({ designId, sourceValues }) {
  const engine = useEngine();
  const design = useDesign(designId);
  if (!design || !engine) {
    return <span style={{ fontSize: 24, opacity: 0.6 }}>{!designId ? "Choose a Now playing design" : design === null ? "This Now playing design was deleted" : ""}</span>;
  }
  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <NowPlayingView design={design} song={engine.songOf(design, sourceValues)} />
    </div>
  );
}
