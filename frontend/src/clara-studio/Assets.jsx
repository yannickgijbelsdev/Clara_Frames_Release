import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Code2, Film, Image as Still, Search } from "lucide-react";
import { now, useAnswer, useStudio } from "./connection";
import { Btn, Dialog, Switch } from "./parts";

const KIND = { html: ["HTML", Code2], video: ["Video", Film], image: ["Image", Still] };
const only = (url) => (/^https?:\/\//.test(url || "") ? url : undefined);

/** The asset itself, small, from the moment that its sound began. */
export function Seen({ asset, at }) {
  const box = useRef(null);
  const [scale, setScale] = useState(0);
  useLayoutEffect(() => { setScale(box.current.clientHeight / 1080); }, []);
  const place = (e) => {
    const v = e.currentTarget, t = Math.max(0, now() - at);
    if (asset.loop && v.duration) v.currentTime = t % v.duration;
    else if (t < v.duration) v.currentTime = t;
    else return;
    v.play().catch(() => {});
  };
  return (
    <span className="vpic seen" ref={box} data-testid="seen" title={asset.name}>
      {asset.kind === "video" && <video src={only(asset.url)} muted playsInline loop={asset.loop} onLoadedMetadata={place} />}
      {asset.kind === "image" && <img src={only(asset.url)} alt="" />}
      {asset.kind === "html" && scale > 0 && <iframe title={asset.name} src={only(asset.url)} sandbox="allow-scripts" scrolling="no" tabIndex={-1} style={{ transform: `scale(${scale})` }} />}
    </span>
  );
}

function Pick({ value, onPick, onClose }) {
  const [assets] = useAnswer("assets", {}, []);
  const [text, setText] = useState("");
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = (assets || []).filter((a) => words.every((w) => `${a.name} ${a.project}`.toLowerCase().includes(w)));
  const several = new Set((assets || []).map((a) => a.project)).size > 1;
  return (
    <Dialog wide title="Assets of Clara Frames" onClose={onClose}>
      <div className="finder"><div className="srch"><Search size={17} /><input autoFocus placeholder="Search" aria-label="Search the assets" value={text} onChange={(e) => setText(e.target.value)} /></div></div>
      <div className="assets">
        {rows.map((a) => {
          const [label, Icon] = KIND[a.kind] || KIND.image;
          return (
            <button type="button" key={a.id} data-testid={`asset-${a.id}`} className={a.id === value ? "on" : ""} aria-pressed={a.id === value} onClick={() => onPick(a)}>
              <span className="pic">{a.kind === "image" ? <img src={only(a.url)} alt="" loading="lazy" /> : a.kind === "video" ? <video src={`${only(a.url)}#t=1`} muted playsInline preload="metadata" /> : <Icon size={28} />}</span>
              <b className="el">{a.name}</b><span className="dim el">{several && a.project ? `${label}, ${a.project}` : label}</span></button>
          );
        })}
      </div>
      {assets && !rows.length && <p className="dim none">{assets.length ? "Nothing found" : "There are no assets yet. Upload them in Clara Frames, under Assets."}</p>}
    </Dialog>
  );
}

/** What is seen while this sounds. `block`: over a whole block of commercials. */
export function AssetOfSound({ asset, old, loop, under, block, onChange }) {
  const { assets, video } = useStudio();
  const [open, setOpen] = useState(false);
  const [Icon, setIcon] = useState(() => Film);
  useEffect(() => { setIcon(() => (asset ? KIND[asset.kind]?.[1] || Film : Film)); }, [asset]);
  const part = asset && video && assets?.busy[asset.id];
  const wrong = asset && video && assets?.trouble[asset.id];
  const about = wrong || (asset && assets && !assets.linked && "Scenes do not show it yet. In Settings, Accounts, put “Open in the browser of another computer” on") || (part !== undefined && part !== false && part !== null && part !== "" ? `Getting it ready for the video outputs, ${Math.round(part * 100)}%` : asset ? block ? `${KIND[asset.kind]?.[0]}, over the whole block, without sound` : `${KIND[asset.kind]?.[0]}, seen while this sounds. Only its picture, not its sound` : old ? "A video that was imported before" : block ? "One asset, seen from the first until the last sound" : "Seen while this sounds, in scenes and on video outputs");
  return (
    <div className="vclip"><div className="row g10"><Icon size={20} /><div className="grow el"><b className="el">{asset ? asset.name : block ? "Video over the whole block" : "Video with this sound"}</b><div className={wrong || (asset && !assets?.linked) ? "el bad" : "dim el"}>{about}</div></div>
      {(asset || old) && <Btn onClick={() => onChange({ asset: null })}>Remove</Btn>}
      <Btn data-testid="choose-asset" onClick={() => setOpen(true)}>{asset ? "Change" : "Choose from assets"}</Btn></div>
      {(block ? asset?.kind === "video" : asset || old) && <div className="row g10 rep"><Switch label={`Repeat until the ${block ? "block" : "sound"} ends`} on={!!loop} onChange={(on) => onChange({ clip_loop: on ? 1 : 0 })} /><span>Repeat until the {block ? "block" : "sound"} ends</span></div>}
      {asset && <div className="row g10 rep"><Switch label="Elements of the scene on top" on={!!under} onChange={(on) => onChange({ under: on })} /><span>Elements of the scene on top</span></div>}
      {open && <Pick value={asset?.id} onClose={() => setOpen(false)} onPick={(a) => { onChange({ asset: a }); setOpen(false); }} />}</div>
  );
}
