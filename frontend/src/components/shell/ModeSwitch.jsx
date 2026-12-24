import { useNavigate } from "react-router-dom";
import { PageTabs } from "@/components/shell/PageHeader";
import { MODES, useMode } from "@/lib/modes";

const TABS = [{ id: "all", label: "All", testId: "mode-all" }, ...Object.entries(MODES).map(([id, m]) => ({ id, label: m.label, testId: `mode-${id}` }))];

/** For who may do everything: look at Clara Frames as an operator, editor or presenter. */
export default function ModeSwitch({ size, onChange }) {
  const nav = useNavigate();
  const { id, fixed, setMode } = useMode();
  if (fixed) return null;
  const choose = (next) => {
    setMode(next === "all" ? null : next);
    nav(MODES[next]?.home || "/dashboard");
    onChange?.();
  };
  return <PageTabs size={size} tabs={TABS} value={id || "all"} onChange={choose} />;
}
