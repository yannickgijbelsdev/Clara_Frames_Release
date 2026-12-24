import api from "@/lib/api";
import { toast } from "sonner";

const DONE = {
  trigger: (n) => `${n} starts on screen within a few seconds`,
  stop: (n) => `${n} leaves the screen and stays off until you resume it`,
  resume: (n) => `${n} listens to its triggers again`,
};

/** Play now, stop and resume. `onChange(id, patch)` gets the new state of the flow. */
export function useFlowControls(onChange) {
  const call = (action) => async (flow) => {
    try {
      const { data } = await api.post(`/flows/${flow.id}/${action}`);
      const { ok, ...state } = data;
      onChange?.(flow.id, { paused: false, ...state });
      toast.success(DONE[action](flow.name));
    } catch (e) { toast.error("That did not work. Try again."); }
  };
  return { play: call("trigger"), stop: call("stop"), resume: call("resume") };
}
