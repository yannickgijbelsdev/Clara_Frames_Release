import { useEffect, useState } from "react";
import { toast } from "sonner";
import api, { apiErr } from "@/lib/api";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";

const says = (s) => (s.held ? ["bg-amber-500", "Automatic flows are on hold", "They start again when you let them. Flows that you start by hand always play."]
  : s.talking ? ["bg-rose-500", "Someone is speaking, automatic flows wait", "They start as soon as it is quiet. Flows that you start by hand always play."]
    : s.cutting ? ["bg-amber-500", "Someone just cut by hand, automatic flows wait", "They start after a while without cuts, five minutes unless the Studio says otherwise. Flows that you start by hand always play."]
    : s.listening ? ["bg-emerald-500", "Automatic flows can start", "The Studio listens to the microphones and lets them wait while someone is speaking."]
      : ["bg-emerald-500", "Automatic flows can start", "The Studio is not listening to a microphone. Hold them yourself while someone is speaking."]);

/** Whether flows may start by themselves right now, with the button to hold them. */
export default function AutoHold({ workspaceId }) {
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!workspaceId) return undefined;
    let alive = true, timer;
    const look = async () => {
      try { const { data } = await api.get("/hold", { params: { workspace_id: workspaceId }, timeout: 5000 }); if (alive) setState(data); } catch (e) { /* the next look tries again */ }
      if (alive) timer = setTimeout(look, 1500);
    };
    look();
    return () => { alive = false; clearTimeout(timer); };
  }, [workspaceId]);
  if (!state) return null;
  const change = async () => {
    try { const { data } = await api.post("/hold", { workspace_id: workspaceId, on: !state.held }); setState(data); }
    catch (e) { toast.error(apiErr(e.response?.data?.detail)); }
  };
  const [dot, title, hint] = says(state);
  return (
    <div className="clara-card flex flex-wrap items-center gap-3 px-5 py-3" data-testid="auto-hold">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} />
      <div className="mr-auto min-w-0 flex-1" role="status">
        <div className="text-[13px] font-semibold text-zinc-900" data-testid="auto-hold-title">{title}</div>
        <div className="text-[12px] text-zinc-500">{hint}</div>
      </div>
      {state.held ? <PrimaryButton onClick={change} data-testid="auto-hold-button">Let them start</PrimaryButton>
        : <SecondaryButton onClick={change} data-testid="auto-hold-button">Hold automatic flows</SecondaryButton>}
    </div>
  );
}
