import { useEffect, useState } from "react";
import { Snowflake } from "lucide-react";
import { toast } from "sonner";
import api, { apiErr } from "@/lib/api";
import { SecondaryButton } from "@/components/PrimaryButton";
import { useMode } from "@/lib/modes";
import { snowIn } from "@/lib/nowPlaying";

/** Turns the snow of all overlays in a project off and on again. `values` are those of the sources. */
export default function SnowButton({ workspaceId, values }) {
  const { can } = useMode();
  const known = snowIn(values);
  const [on, setOn] = useState(known);
  const [busy, setBusy] = useState(false);
  // Somebody else can press it too.
  useEffect(() => { setOn(known); }, [known, values]);
  if (!workspaceId || !can("air") || !values?.["clara:snow"]) return null;
  const press = async () => {
    setBusy(true);
    try {
      const { data } = await api.post("/snow", { workspace_id: workspaceId, on: !on });
      setOn(data.snow === "on");
      toast.success(data.snow === "on" ? "It snows again on the overlays" : "The snow leaves all overlays within a few seconds");
    } catch (e) { toast.error(apiErr(e.response?.data?.detail)); }
    setBusy(false);
  };
  return <SecondaryButton icon={Snowflake} aria-pressed={on} disabled={busy} onClick={press} data-testid="snow-button" title="For all overlays in this project, also the ones that are on screen">{on ? "Turn snow off" : "Turn snow on"}</SecondaryButton>;
}
