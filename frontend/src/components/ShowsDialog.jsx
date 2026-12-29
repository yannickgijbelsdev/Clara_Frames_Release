import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import api from "@/lib/api";
import { Pick } from "@/components/fields";
import NowPlayingView from "@/components/NowPlayingView";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import ShowPicker, { OneShow, useGuide } from "@/components/ShowPicker";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PHOTO_SHAPES, keepDesign, photoLook, previewShow, snowIn, useEngine } from "@/lib/nowPlaying";

/** Which shows are on an overlay that has the programme, or which one it is about. */
export default function ShowsDialog({ design, onClose }) {
  const one = design.style.content === "presenter";
  const engine = useEngine();
  const [chosen, setChosen] = useState((one ? design.style.ofShow : design.style.gShows) || []);
  const [shape, setShape] = useState(design.style.photoShape || "rings");
  const [busy, setBusy] = useState(false);
  const [onAir, setOnAir] = useState(null);
  const { guide, values } = useGuide(design.workspace_id);
  useEffect(() => { if (guide !== null) if (!one) setOnAir(previewShow(design, { guide })); }, [design, guide, one]);
  const pick = one ? { ofShow: chosen, ...(shape !== design.style.photoShape && photoLook(shape)) } : { gShows: chosen };
  const styled = { ...design, style: { ...design.style, ...pick } };
  const shown = one ? engine && values && engine.songOf(styled, values).onAir : onAir;
  const save = async () => {
    setBusy(true);
    try {
      // As it is now, somebody can be styling it.
      const { data: d } = await api.get(`/now-playing/${design.id}`);
      const { data } = await api.put(`/now-playing/${d.id}`, { name: d.name, width: d.width, height: d.height, source_id: d.source_id, show_source_id: d.show_source_id || "", fields: d.fields || {}, style: { ...d.style, ...pick } });
      keepDesign(data); toast.success(one ? "Show saved. It is on air right away." : "Shows saved. They are on air right away."); onClose();
    } catch (e) { toast.error("Could not save the shows"); setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{one ? "Show" : "Shows"} on “{design.name}”</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="relative overflow-hidden rounded-xl bg-zinc-700" style={{ aspectRatio: `${design.width} / ${design.height}`, maxHeight: 260, margin: "0 auto", maxWidth: "100%" }}>{shown && <NowPlayingView design={styled} song={{ onAir: shown, snow: snowIn(values) }} />}</div>
          {one && <Pick label="Photo" value={shape} onChange={setShape} testId="show-photo" options={PHOTO_SHAPES} />}
          {one ? <OneShow now={false} guide={guide} value={chosen} onChange={setChosen} /> : <ShowPicker guide={guide} chosen={chosen} onChange={setChosen} />}
          <div className="flex items-center justify-end gap-2">
            <Link to={`/now-playing/${design.id}`} className="mr-auto text-[13px] font-medium text-brand-600">Change the look</Link>
            <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
            <PrimaryButton data-testid="shows-save" disabled={busy} onClick={save}>Save</PrimaryButton>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
