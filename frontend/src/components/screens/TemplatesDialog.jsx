import { useEffect, useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";
import WallView from "@/components/screens/WallView";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { uid } from "@/lib/elementDefs";
import { useBranding } from "@/lib/branding";
import { SCREEN_TEMPLATES, WALL_TEMPLATES, applyToWall, fromTemplate } from "@/lib/screenTemplates";

/** An item that somebody saved, with ids of its own. */
const copyOf = (item) => ({ ...item, id: uid(), parts: (item.parts || []).map((p) => ({ ...p, id: uid() })) });

/** The templates for `screen`, or for all screens together, each as it looks on these screens. */
export default function TemplatesDialog({ open, onOpenChange, engine, wall, screen, lib, values, onChoose }) {
  const [mine, setMine] = useState([]);
  const ws = wall.workspace_id;
  const branding = useBranding(ws);
  useEffect(() => {
    if (open) api.get(`/screen-templates?workspace_id=${ws}`).then(({ data }) => setMine(data)).catch(() => toast.error("Your own templates could not be loaded"));
  }, [open, ws]);

  const options = useMemo(() => {
    if (!open) return [];
    const saved = mine.filter((t) => t.wall === !screen).map((t) => ({ id: t.id, name: t.name, own: true, made: { items: [copyOf(t.item)] } }));
    if (!screen) return [...saved, ...WALL_TEMPLATES.map((t) => ({ ...t, made: applyToWall(t, wall.screens, engine, branding) }))];
    const z = engine.sizeOf(screen);
    return [...saved, ...SCREEN_TEMPLATES.map((t) => ({ ...t, made: { items: [fromTemplate(t, z.w / z.h, branding)] } }))];
    // The previews are those of the moment that it opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mine, engine, screen?.id, branding]);

  const wallOf = ({ made }) => {
    if (screen) return { ...wall, off: false, screens: [{ ...screen, x: 0, y: 0, use: "own", items: made.items }] };
    return { ...wall, off: false, ...made, screens: made.screens || wall.screens.map((s) => ({ ...s, use: "wall" })) };
  };
  const remove = async (t) => {
    if (!window.confirm(`Delete the template "${t.name}"? Screens that use it stay as they are.`)) return;
    try { await api.delete(`/screen-templates/${t.id}`); setMine((l) => l.filter((x) => x.id !== t.id)); } catch (e) { toast.error("Could not delete the template"); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[88vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{screen ? `Templates for ${screen.name || "this screen"}` : "Templates for all screens"}</DialogTitle></DialogHeader>
        <p className="text-sm text-zinc-500 -mt-2">{screen ? "It takes the place of what is on this screen. After that you can change every part of it." : "It takes the place of what is on the screens now. Choose one screen first for the templates of a single screen."}</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {options.map((t) => (
            <div key={t.id} className="relative">
              <button type="button" data-testid={`template-${t.own ? "own" : t.id}`} onClick={() => onChoose(t.made)}
                className="w-full h-full flex flex-col justify-start items-stretch text-left rounded-2xl border border-zinc-200 p-2 hover:border-brand-400 hover:bg-brand-50/40 transition-colors">
                <WallView wall={wallOf(t)} lib={lib} values={values} className="h-40 rounded-xl bg-zinc-200" />
                <span className="px-1.5 pt-2 pb-1 block">
                  <span className="block text-sm font-semibold text-zinc-900 pr-8">{t.name}</span>
                  <span className="block text-xs text-zinc-500">{t.own ? "Your own template" : t.hint}</span>
                </span>
              </button>
              {t.own && <button type="button" title="Delete" aria-label={`Delete ${t.name}`} onClick={() => remove(t)} className="absolute right-2 bottom-2 h-9 w-9 flex items-center justify-center rounded-full text-zinc-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
