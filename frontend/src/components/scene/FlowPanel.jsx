import LayerPick from "@/components/flow/LayerPick";
import { Link } from "react-router-dom";
import { Trash2 } from "lucide-react";
import { Pick, Toggle } from "@/components/fields";
import { PositionFields, Section } from "@/components/ElementInspector";
import { TriggerChips } from "@/components/flow/TriggerChip";
import { flowOverlayIds } from "@/lib/flow";

/** Settings of one flow in this scene. The flow itself is edited on its own page. */
export default function FlowPanel({ scene, placement, flows, overlaysById, ctx, onChange, onDelete }) {
  const flow = flows.find((f) => f.id === placement.flow_id);
  const overlays = flow ? flowOverlayIds(flow).map((id) => overlaysById[id]).filter(Boolean) : [];
  const off = placement.disabledPancartes || [];
  const link = "inline-block text-xs text-brand-600 font-medium";
  return (
    <div className="space-y-3" data-testid="flow-panel">
      <div className="flex items-center justify-between">
        <span className="text-[15px] font-semibold text-zinc-900">Flow</span>
        <button type="button" data-testid="delete-flow-btn" title="Delete" aria-label="Delete" onClick={onDelete} className="h-9 w-9 -mr-2 flex items-center justify-center rounded-full text-zinc-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
      </div>
      <Pick label="Which flow" value={placement.flow_id || ""} onChange={(v) => onChange({ flow_id: v })} options={flows.map((f) => [f.id, f.name])} testId="flow-select" />
      {flow ? (
        <>
          <TriggerChips flow={flow} ctx={ctx} />
          <Link to={`/flows/${flow.id}`} data-testid="flow-edit-timing" className={link}>Change when and how it plays</Link>
          <Toggle label="On in this scene" checked={placement.enabled !== false} onChange={(v) => onChange({ enabled: v })} testId="flow-enabled-toggle" />
        </>
      ) : (
        <Link to="/flows" className={link}>{flows.length ? "Go to flows" : "Make your first flow"}</Link>
      )}
      {overlays.length > 0 && (
        <Section title="Overlays in this scene" summary={`${overlays.length - overlays.filter((o) => off.includes(o.id)).length} of ${overlays.length}`} testId="section-flow-overlays">
          <div className="space-y-2.5" data-testid="flow-pancarte-toggles">
            {overlays.map((o) => (
              <Toggle key={o.id} label={o.name} checked={!off.includes(o.id)} testId={`flow-pancarte-toggle-${o.id}`}
                onChange={(v) => onChange({ disabledPancartes: v ? off.filter((x) => x !== o.id) : [...off, o.id] })} />
            ))}
          </div>
        </Section>
      )}
      <Section title="Layer" summary={Array.isArray(placement.over) ? "Behind elements" : "In front"} testId="section-layer">
        <LayerPick scene={scene} over={placement.over} onChange={(over) => onChange({ over })} />
      </Section>
      <Section title="Position and size" summary={`${placement.w} × ${placement.h}`} testId="section-position">
        <PositionFields item={placement} onChange={onChange} />
      </Section>
    </div>
  );
}
