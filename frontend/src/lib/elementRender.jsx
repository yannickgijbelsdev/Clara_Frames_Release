import { formatClock } from "@/lib/clock";
import { useEffect, useState, useRef } from "react";
import Hls from "hls.js";
import api from "@/lib/api";
import { NowPlayingElement } from "@/components/NowPlayingView";
import { MessageBubblesElement } from "@/components/MessageBubbles";

function vimeoId(url) {
  if (!url) return "";
  const m = url.match(/vimeo\.com\/(?:video\/)?(\d+)/) || url.match(/(\d{6,})/);
  return m ? m[1] : "";
}

export function StreamBackground({ background }) {
  const bg = background || {};
  const videoRef = useRef(null);
  const isHls = bg.stream === "hls";
  useEffect(() => {
    if (!isHls || !videoRef.current || !bg.src) return;
    const video = videoRef.current;
    let hls;
    if (Hls.isSupported()) {
      hls = new Hls();
      hls.loadSource(bg.src);
      hls.attachMedia(video);
    } else {
      video.src = bg.src;
    }
    return () => { if (hls) hls.destroy(); };
  }, [isHls, bg.src]);
  if (!bg.src) return null;
  if (bg.stream === "vimeo") {
    const id = vimeoId(bg.src);
    return (
      <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
        <iframe title="vimeo-bg" src={`https://player.vimeo.com/video/${id}?background=1&autoplay=1&loop=1&muted=1&autopause=0`}
          allow="autoplay; fullscreen; encrypted-media; picture-in-picture" frameBorder="0"
          style={{ position: "absolute", top: "50%", left: "50%", width: "100vw", height: "56.25vw", minHeight: "100%", minWidth: "177.78vh", transform: "translate(-50%,-50%)", border: 0, pointerEvents: "none" }} />
      </div>
    );
  }
  return <video ref={videoRef} autoPlay loop muted playsInline
    style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: bg.fit === "contain" ? "contain" : "cover" }} />;
}


function Ticker({ el }) {
  const p = el.props || {};
  const [items, setItems] = useState([]);
  const lastSig = useRef("");
  useEffect(() => {
    if (!p.formId) { setItems([]); lastSig.current = ""; return; }
    let alive = true;
    const fq = (p.fields && p.fields.length) ? `?fields=${encodeURIComponent(p.fields.join(","))}` : "";
    const pull = () => api.get(`/forms/${p.formId}/ticker-items${fq}`).then(({ data }) => {
      if (!alive) return;
      const list = data.items || [];
      const sig = list.join("\u0001");
      if (sig === lastSig.current) return;   // only update when a message was shown/hidden
      lastSig.current = sig;
      setItems(list);
    }).catch(() => {});
    pull();
    const t = setInterval(pull, 3000);
    return () => { alive = false; clearInterval(t); };
  }, [p.formId, (p.fields || []).join(",")]);
  const sep = ` \u00A0${p.icon || "\u25CF"}\u00A0 `;
  const base = [];
  if (p.freeText) base.push(p.freeText);
  items.forEach((s) => s && base.push(s));
  const one = base.length ? base.join(sep) + sep : "";
  const secs = Math.max(8, Math.round((one.length || 20) * (parseFloat(p.speed) || 0.35)));
  return (
    <div style={{ width: "100%", height: "100%", overflow: "hidden", whiteSpace: "nowrap", display: "flex", alignItems: "center" }}>
      {one ? (
        <div style={{ display: "inline-block", whiteSpace: "nowrap", animation: `clara-ticker ${secs}s linear infinite` }}>{one + one}</div>
      ) : <span style={{ opacity: .6 }}>ticker — choose a form or add free text</span>}
    </div>
  );
}

const ANIM_MAP = { pulse: "clara-pulse", fade: "clara-fade", spin: "clara-spin", bounce: "clara-bounce", float: "clara-float", blink: "clara-blink", slide: "clara-slide" };
export function animStyle(el) {
  const a = el.props?.animation;
  if (!a || a === "none" || !ANIM_MAP[a]) return {};
  const dur = el.props?.animationDuration || 2;
  const timing = a === "spin" ? "linear" : "ease-in-out";
  const dir = a === "slide" ? " alternate" : "";
  return { animation: `${ANIM_MAP[a]} ${dur}s ${timing} infinite${dir}` };
}

const ENTRANCE_MAP = { fade: "clara-in-fade", "slide-up": "clara-in-up", "slide-down": "clara-in-down", "slide-left": "clara-in-left", "slide-right": "clara-in-right", zoom: "clara-in-zoom" };
export function entranceStyle(el) {
  const e = el.props?.entrance;
  if (!e || e === "none" || !ENTRANCE_MAP[e]) return {};
  const dur = el.props?.entranceDuration || 0.6;
  const delay = el.props?.entranceDelay || 0;
  return { animation: `${ENTRANCE_MAP[e]} ${dur}s ease-out ${delay}s both` };
}

export function flowEntranceStyle(flow) {
  const e = flow?.entrance;
  if (!e || e === "none" || !ENTRANCE_MAP[e]) return {};
  const dur = flow.entranceDuration || 0.6;
  return { animation: `${ENTRANCE_MAP[e]} ${dur}s ease-out both` };
}

export function elBoxStyle(el) {
  const st = el.style || {};
  return {
    position: "absolute",
    left: el.x, top: el.y, width: el.w, height: el.h,
    transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
    opacity: el.opacity != null ? el.opacity : 1,
    background: st.backgroundColor || undefined,
    borderRadius: st.borderRadius != null ? st.borderRadius : undefined,
    border: st.borderWidth ? `${st.borderWidth}px solid ${st.borderColor || "#fff"}` : undefined,
    padding: st.padding != null ? st.padding : undefined,
    color: st.color || "#ffffff",
    fontSize: st.fontSize || 40,
    fontFamily: st.fontFamily || "'Plus Jakarta Sans', sans-serif",
    fontWeight: st.fontWeight || 600,
    fontStyle: st.fontStyle || undefined,
    letterSpacing: st.letterSpacing || undefined,
    lineHeight: st.lineHeight || undefined,
    textShadow: st.textShadow || undefined,
    textAlign: st.textAlign || "left",
    display: "flex",
    justifyContent: st.textAlign === "center" ? "center" : st.textAlign === "right" ? "flex-end" : "flex-start",
    alignItems: st.verticalAlign === "top" ? "flex-start" : st.verticalAlign === "bottom" ? "flex-end" : "center",
    overflow: el.type === "messages" ? "visible" : "hidden", // a bubble grows with its text
    boxSizing: "border-box",
  };
}

export function ElementContent({ el, sourceValues }) {
  const p = el.props || {};
  if (el.type === "image") {
    const bound = p.sourceId && p.fieldKey ? sourceValues?.[`${p.sourceId}:${p.fieldKey}`] : "";
    const src = bound || p.src;
    return src ? <img src={src} alt="" draggable={false} style={{ width: "100%", height: "100%", objectFit: (el.style?.objectFit) || "contain", pointerEvents: "none", userSelect: "none", WebkitUserDrag: "none" }} /> :
      <span style={{ fontSize: 16, opacity: .6 }}>image</span>;
  }
  if (el.type === "clock") return <span>{formatClock(p.timezone, p.format)}</span>;
  if (el.type === "now_playing") return <NowPlayingElement designId={p.designId} sourceValues={sourceValues} />;
  if (el.type === "messages") return <MessageBubblesElement el={el} />;
  if (el.type === "ticker") return <Ticker el={el} />;
  if (el.type === "overlay") {
    const fit = el.style?.objectFit || "contain";
    if (!p.url) return <span style={{ fontSize: 16, opacity: .6 }}>overlay</span>;
    if (p.kind === "html") return <iframe title="overlay" src={p.url} scrolling="no" style={{ width: "100%", height: "100%", border: 0, background: "transparent", pointerEvents: "none" }} />;
    if (p.kind === "video") return <video src={p.url} autoPlay loop muted playsInline style={{ width: "100%", height: "100%", objectFit: fit, pointerEvents: "none" }} />;
    return <img src={p.url} alt="" style={{ width: "100%", height: "100%", objectFit: fit, pointerEvents: "none" }} />;
  }
  if (el.type === "api_field") {
    const key = `${p.sourceId}:${p.fieldKey}`;
    const v = sourceValues?.[key];
    if (p.display === "image") {
      return v ? <img src={v} alt="" draggable={false} style={{ width: "100%", height: "100%", objectFit: (el.style?.objectFit) || "contain", pointerEvents: "none", userSelect: "none", WebkitUserDrag: "none" }} /> :
        <span style={{ fontSize: 16, opacity: .6 }}>image field</span>;
    }
    return <span>{(p.prefix || "") + (v != null && v !== "" ? v : "…") + (p.suffix || "")}</span>;
  }
  if (el.type === "timed_text") {
    return (
      <div style={{ display: "flex", flexDirection: p.imagePosition === "top" ? "column" : "row", alignItems: "center", gap: 16, width: "100%", height: "100%" }}>
        {p.image && <img src={p.image} alt="" style={{ objectFit: "cover", height: p.imagePosition === "top" ? "60%" : "100%", borderRadius: 12 }} />}
        <div style={{ flex: 1 }}>{p.text || "Timed text"}</div>
      </div>
    );
  }
  return <span>{p.text || "Text"}</span>;
}

export function BackgroundLayer({ background }) {
  const bg = background;
  if (bg?.type === "stream" && bg?.src) return <StreamBackground background={bg} />;
  if (!bg?.src) return null;
  const fit = bg.fit || "cover";
  if (bg.type === "video") {
    return <video key={bg.src} src={bg.src} autoPlay loop muted playsInline style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: fit === "contain" ? "contain" : "cover" }} />;
  }
  if (fit === "repeat") {
    return <div style={{ position: "absolute", inset: 0, backgroundImage: `url(${bg.src})`, backgroundRepeat: "repeat" }} />;
  }
  return <img src={bg.src} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: fit === "contain" ? "contain" : "cover" }} />;
}
