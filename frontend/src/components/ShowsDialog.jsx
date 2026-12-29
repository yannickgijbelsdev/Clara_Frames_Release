import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import api from "@/lib/api";
import NowPlayingView from "@/components/NowPlayingView";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import ShowPicker, { useGuide } from "@/components/ShowPicker";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { keepDesign, previewShow } from "@/lib/nowPlaying";

/** Which shows are on an overlay that has the programme. */
export default function ShowsDialog({ design, onClose }) {
  const [chosen, setChosen] = useState(design.style.gShows || []);
  const [busy, setBusy] = useState(false);
  const [onAir, setOnAir] = useState(null);
  const { guide } = useGuide(design.workspace_id);
  useEffect(() => { if (guide !== null) setOnAir(previewShow(design, { guide })); }, [design, guide]);
  const styled = { ...design, style: { ...design.style, gShows: chosen } };
  const save = async () => {
    setBusy(true);
    try {
      // As it is now, somebody can be styling it.
      const { data: d } = await api.get(`/now-playing/${design.id}`);
      const { data } = await api.put(`/now-playing/${d.id}`, { name: d.name, width: d.width, height: d.height, source_id: d.source_id, show_source_id: d.show_source_id || "", fields: d.fields || {}, style: { ...d.style, gShows: chosen } });
      keepDesign(data); toast.success("Shows saved. They are on air right away."); onClose();
    } catch (e) { toast.error("Could not save the shows"); setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Shows on “{design.name}”</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="relative overflow-hidden rounded-xl bg-zinc-700" style={{ aspectRatio: `${design.width} / ${design.height}`, maxHeight: 260, margin: "0 auto", maxWidth: "100%" }}>{onAir && <NowPlayingView design={styled} song={{ onAir }} />}</div>
          <ShowPicker guide={guide} chosen={chosen} onChange={setChosen} />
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
