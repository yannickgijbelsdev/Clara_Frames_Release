import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check } from "lucide-react";
import { PrimaryButton } from "@/components/PrimaryButton";
import PancarteView from "@/components/PancarteView";
import { PageTabs } from "@/components/shell/PageHeader";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Choose overlays for one place in a flow: one, or several to pick from at random. */
export default function OverlayPicker({ open, onClose, onPick, pancartes, sourceValues, allowRandom }) {
  const nav = useNavigate();
  const [mode, setMode] = useState("one");
  const [chosen, setChosen] = useState([]);
  useEffect(() => { if (open) { setMode("one"); setChosen([]); } }, [open]);
  const many = !allowRandom || mode === "random";
  const click = (id) => (many ? setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id])) : onPick([id]));
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[80vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{allowRandom ? "Add an overlay" : "Add to this random place"}</DialogTitle></DialogHeader>
        {pancartes.length === 0 ? (
          <p className="text-sm text-zinc-500">There are no overlays yet. <button type="button" onClick={() => nav("/overlays")} className="text-brand-600 font-medium">Design one first</button></p>
        ) : (
          <>
            {allowRandom && <div className="flex flex-wrap items-center gap-3">
              <PageTabs size="sm" value={mode} onChange={setMode} tabs={[{ id: "one", label: "One overlay", testId: "pick-one" }, { id: "random", label: "Random from several", testId: "pick-random" }]} />
              {many && <span className="text-xs text-zinc-500">Choose at least two. One of them plays each time.</span>}
            </div>}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[52vh] overflow-y-auto" data-testid="flow-library">
              {pancartes.map((p) => {
                const on = many && chosen.includes(p.id);
                return (
                  <button key={p.id} type="button" aria-pressed={many ? on : undefined} data-testid={`lib-add-${p.id}`} onClick={() => click(p.id)}
                    className={`p-2 text-left rounded-2xl border ${on ? "border-brand-500 bg-brand-50" : "border-zinc-200 hover:bg-zinc-50"}`}>
                    <span className="relative block w-full aspect-video rounded-xl overflow-hidden bg-zinc-900">
                      <PancarteView pancarte={p} sourceValues={sourceValues} />
                      {on && <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-brand-500 text-white flex items-center justify-center"><Check className="w-3.5 h-3.5" /></span>}
                    </span>
                    <span className="block mt-1.5 px-1 text-sm font-medium text-zinc-900 truncate">{p.name}</span>
                  </button>
                );
              })}
            </div>
            {many && <div className="flex justify-end"><PrimaryButton data-testid="pick-confirm" disabled={chosen.length < (allowRandom ? 2 : 1)} onClick={() => onPick(chosen)}>Add {chosen.length || ""}</PrimaryButton></div>}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
