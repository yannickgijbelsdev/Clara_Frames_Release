import { ImageUpload } from "@/components/ImageUpload";
import { Color, Pick, Range, Row } from "@/components/fields";
import { Input } from "@/components/ui/input";

const BACKGROUNDS = [["transparent", "Transparent"], ["color", "Colour"], ["media", "Picture or video"], ["stream", "Stream"]];

function backgroundMode(bg = {}) {
  if (bg.mode) return bg.mode;
  if (bg.type === "stream") return "stream";
  if (bg.type === "color") return "color";
  return bg.src ? "media" : "transparent";
}

export default function BackgroundPanel({ background, onChange }) {
  const bg = background || {};
  const mode = backgroundMode(bg);
  const setMode = (next) => {
    if (next === mode) return;
    if (next === "transparent") onChange({ mode: "transparent" });
    if (next === "color") onChange({ mode: "color", color: bg.color || "#0b1020" });
    if (next === "media") onChange({ mode: "media", type: "image", src: "", fit: bg.fit || "cover" });
    if (next === "stream") onChange({ mode: "stream", type: "stream", stream: "vimeo", src: "", fit: bg.fit || "cover" });
  };
  return (
    <div className="space-y-3" data-testid="background-panel">
      <div className="text-[15px] font-semibold text-zinc-900 h-9 flex items-center">Background</div>
      <Pick label="Behind everything" value={mode} onChange={setMode} options={BACKGROUNDS} testId="bg-mode" />
      {mode === "transparent" && <p className="text-xs text-zinc-500">vMix shows your cameras behind this scene.</p>}
      {mode === "color" && <Color label="Colour" value={bg.color || "#0b1020"} onChange={(color) => onChange({ mode: "color", color })} />}
      {mode === "media" && (
        <>
          <ImageUpload accept="image/*,video/*" maxMB={50} previewClass="h-20" value={bg.src || ""} testid="bg-media"
            onChange={(url) => onChange({ ...bg, mode: "media", type: /\.(mp4|webm|mov|ogg)$/i.test(url || "") ? "video" : "image", src: url || "", fit: bg.fit || "cover" })} />
          {bg.src && (
            <>
              <Pick label="Fit" value={bg.fit || "cover"} onChange={(fit) => onChange({ ...bg, fit })} testId="bg-fit"
                options={[["cover", "Fill the screen"], ["contain", "Show all of it"], ["repeat", "Repeat"]]} />
              <Range label="Darken" unit="%" min={0} max={100} step={5} value={(bg.overlayOpacity ?? 0) * 100} testId="bg-overlay-opacity"
                onChange={(v) => onChange({ ...bg, overlayColor: bg.overlayColor || "#000000", overlayOpacity: v / 100 })} />
              {(bg.overlayOpacity ?? 0) > 0 && <Color label="Darken with" value={bg.overlayColor || "#000000"} onChange={(overlayColor) => onChange({ ...bg, overlayColor })} />}
            </>
          )}
        </>
      )}
      {mode === "stream" && (
        <Row label="Address of the stream">
          <Input data-testid="bg-stream" placeholder="https://vimeo.com/123 or https://…/stream.m3u8" value={bg.src || ""} className="text-sm"
            onChange={(e) => { const src = e.target.value.trim(); onChange({ mode: "stream", type: "stream", stream: /vimeo\.com/i.test(src) ? "vimeo" : "hls", src, fit: bg.fit || "cover" }); }} />
          <p className="text-xs text-zinc-500">Vimeo or HLS. Plays without sound.</p>
        </Row>
      )}
    </div>
  );
}
