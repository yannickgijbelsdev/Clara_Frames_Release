import { Link } from "react-router-dom";
import { toast } from "sonner";
import { BACKEND } from "@/lib/api";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export async function copyText(text, done) {
  try { await navigator.clipboard.writeText(text); toast.success(done); }
  catch (e) { toast.error("Could not copy"); }
}

/** The one link most people need, with the rest one step further. */
export default function VmixButton({ scene }) {
  const url = `${BACKEND}/api/public/scene/${scene.public_token}/overlay`;
  const row = "block rounded-lg px-2 py-2 -mx-2 text-sm text-zinc-700 hover:bg-zinc-50";
  return (
    <Popover>
      <PopoverTrigger asChild><span><PrimaryButton data-testid="export-scene-btn">Use in vMix</PrimaryButton></span></PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-80 rounded-2xl p-4 space-y-3">
        <p className="text-sm text-zinc-600">In vMix, choose Add Input, Web Browser, and paste this link. Set the size to {scene.width} × {scene.height}.</p>
        <code data-testid="scene-vmix-url" className="block truncate text-[11px] font-mono bg-zinc-900 text-zinc-100 rounded-lg px-2.5 py-2">{url}</code>
        <PrimaryButton data-testid="copy-scene-link" className="w-full justify-center" onClick={() => copyText(url, "vMix link copied")}>Copy link</PrimaryButton>
        <div className="border-t border-zinc-100 pt-2">
          <Link to={`/scenes/${scene.id}/overview`} data-testid="scene-overview-btn" className={row}>A link per overlay</Link>
          <Link to={`/scenes/${scene.id}/export`} data-testid="scene-export-more" className={row}>Data links and settings file</Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
