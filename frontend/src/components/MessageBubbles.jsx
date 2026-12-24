import { useEffect, useRef } from "react";
import { SAMPLES, useBubbles, useMessagesEngine } from "@/lib/messages";
import { Color, Pick, Range, Row, Toggle } from "@/components/fields";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FONTS } from "@/lib/elementDefs";
import { fontValue } from "@/lib/fonts";

// In the editor the bubbles always keep taking turns, so there is something to see and style.
const forPreview = (el) => ({ ...el, props: { ...el.props, once: false } });

/** The "messages" element on a canvas, with examples until a message is approved. */
export function MessageBubblesElement({ el }) {
  const engine = useMessagesEngine();
  const host = useRef(null);
  const view = useRef(null);
  const { formId, nameField, textField } = el.props || {};
  const data = useBubbles(formId, nameField, textField);
  const real = !!data?.items?.length;
  const items = real ? data.items : SAMPLES.map((m) => (formId && !nameField ? { ...m, name: "" } : m));
  const shown = JSON.stringify(items);
  const look = JSON.stringify([el.props, el.style, el.y, el.w, el.h]);

  useEffect(() => {
    if (!engine) return undefined;
    view.current = engine.mount(host.current, forPreview(el));
    return () => { view.current.destroy(); view.current = null; };
    // Only for the first drawing; the effects below keep it up to date.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { view.current?.setElement(forPreview(el)); }, [look, engine]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { view.current?.update({ items: JSON.parse(shown), now: data?.now }); }, [shown, engine]);

  return (
    <div style={{ position: "relative", width: "100%", height: "100%", pointerEvents: "none" }}>
      <div ref={host} style={{ width: "100%", height: "100%" }} />
      {(!formId || data) && !real && (
        <span data-testid="bubbles-example" style={{ position: "absolute", top: 8, left: 8, padding: "4px 14px", borderRadius: 999, background: "rgba(15,23,42,.75)", color: "#fff", fontSize: 24, fontWeight: 600 }}>Example</span>
      )}
    </div>
  );
}

const looksLike = (f, re) => re.test(`${f.key} ${f.label}`);

/** Its settings in the side panel. `inScene`: loose in a scene, not in an overlay that comes and goes. */
export function MessageBubblesFields({ sel, forms, customFonts, updateProps, updateStyle, inScene }) {
  const p = sel.props, st = sel.style || {};
  const data = useBubbles(p.formId, p.nameField, p.textField);
  const fields = data?.fields || [];

  // A form that was just chosen: fill in the fields that are most likely meant.
  useEffect(() => {
    if (!data || p.textField || !fields.length) return;
    const name = fields.find((f) => looksLike(f, /na(a)?m/i));
    const rest = fields.filter((f) => f !== name);
    const text = rest.find((f) => f.type === "textarea") || rest.find((f) => looksLike(f, /bericht|message|tekst|text|groet/i)) || rest[0] || name;
    updateProps({ textField: text.key, nameField: name && name !== text ? name.key : "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const options = fields.map((f) => [f.key, f.label || f.key]);
  const fonts = [...FONTS.map((f) => [f, f.split(",")[0].replace(/'/g, "")]), ...customFonts.map((f) => [fontValue(f.family), f.family])];
  return (
    <div className="space-y-3">
      <Pick label="Messages from form" value={p.formId || ""} onChange={(v) => updateProps({ formId: v, nameField: "", textField: "" })}
        options={forms.map((f) => [f.id, f.name])} testId="prop-bubbles-form" />
      <p className="text-[11px] text-zinc-400">Only messages you approve with <b>Bubble</b> on the Messages page appear.</p>
      {data && !data.items.length && <p className="text-[11px] text-amber-600" data-testid="bubbles-none">No approved messages yet. The canvas shows examples, the broadcast shows nothing.</p>}
      {p.formId && data && !fields.length && <p className="text-[11px] text-amber-600">This form has no field that can be shown.</p>}
      {fields.length > 0 && (
        <>
          <Pick label="Message" value={p.textField || ""} onChange={(v) => updateProps({ textField: v })} options={options} testId="prop-bubbles-text" />
          <Pick label="Name" value={p.nameField || "none"} onChange={(v) => updateProps({ nameField: v === "none" ? "" : v })} options={[["none", "No name"], ...options]} testId="prop-bubbles-name" />
          <p className="text-[11px] text-zinc-400">Phone numbers, e-mail and home addresses are never shown.</p>
        </>
      )}
      <Range label="Seconds per message" value={p.seconds ?? 12} min={3} max={60} onChange={(v) => updateProps({ seconds: v })} testId="prop-bubbles-seconds" />
      <Range label="Bubbles at the same time" value={p.max ?? 1} min={1} max={4} onChange={(v) => updateProps({ max: v })} testId="prop-bubbles-max" />
      {inScene ? (
        <>
          <Toggle label="Keep repeating" checked={!p.once} onChange={(v) => updateProps({ once: !v })} testId="prop-bubbles-repeat" />
          <p className="text-[11px] text-zinc-400">{!p.once ? "Approved messages keep taking turns. A repeat waits while somebody is speaking." : "Each message appears once, right after you approve it."}</p>
        </>
      ) : <p className="text-[11px] text-zinc-400">Approved messages take turns while this overlay is on screen.</p>}
      <Pick label="Side" value={p.side || "left"} onChange={(v) => updateProps({ side: v })} options={[["left", "Left"], ["right", "Right"], ["alternate", "Left and right in turn"]]} testId="prop-bubbles-side" />
      <Color label="Bubble" value={p.bubbleColor || "#ffffff"} onChange={(v) => updateProps({ bubbleColor: v })} />
      <Color label="Text" value={st.color || "#0f172a"} onChange={(v) => updateStyle({ color: v })} />
      <Color label="Name" value={p.nameColor || "#5f6da6"} onChange={(v) => updateProps({ nameColor: v })} />
      <Toggle label="Shadow" checked={p.shadow !== false} onChange={(v) => updateProps({ shadow: v })} />
      <Range label="Text size" value={st.fontSize || 44} min={16} max={120} onChange={(v) => updateStyle({ fontSize: v })} testId="prop-bubbles-size" />
      <Row label="Font">
        <Select value={st.fontFamily || FONTS[0]} onValueChange={(v) => updateStyle({ fontFamily: v })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>{fonts.map(([v, name]) => <SelectItem key={v} value={v}><span style={{ fontFamily: v }}>{name}</span></SelectItem>)}</SelectContent>
        </Select>
      </Row>
    </div>
  );
}
