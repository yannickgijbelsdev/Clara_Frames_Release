import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { Pill } from "@/components/shell/Overview";
import { fmtClock, fmtLength } from "@/lib/schedule";
import { describeBlock, describePath } from "@/lib/show";
import { useNow } from "@/lib/useFlowData";

/** What the show is doing now, with a button per place where it waits. */
export default function RunPanel({ run, last, blocks, ctx, skew, onNext }) {
  const now = useNow(500) + skew;
  const byId = Object.fromEntries(blocks.map((b) => [b.id, b]));
  const title = (id) => (byId[id] ? describeBlock(byId[id], ctx).title : "A block that was removed");
  const log = (run || last)?.log || [];
  const failed = log.filter((x) => x.error);
  if (!run && !failed.length) return null;
  return (
    <div className="clara-card p-5 space-y-3" data-testid="show-run">
      <div className="flex items-center gap-2">
        <h2 className="text-[15px] font-semibold text-zinc-900 mr-auto">{run ? "Now" : `Last time, ${fmtClock(last.ended_at)}`}</h2>
        {run && <Pill tone={run.rehearsal ? "blue" : "green"} live>{run.rehearsal ? "Trying it out" : "Running"}</Pill>}
      </div>
      {run?.rehearsal && <p className="text-xs text-zinc-500">Nothing really happens: no camera, screen or overlay changes.</p>}
      {(run?.paths || []).map((p) => {
        const d = describePath(p, byId[p.block], now);
        const Button = d.mine ? PrimaryButton : SecondaryButton;
        return (
          <div key={p.id} className="flex items-center gap-3" data-testid="show-path">
            <div className="min-w-0 mr-auto" role="status">
              <div className="text-sm font-medium text-zinc-900 truncate">{title(p.block)}</div>
              <div className="text-xs text-zinc-500 tabular-nums">{d.left !== undefined ? `${fmtLength(Math.ceil(d.left / 1000))} left` : d.text}</div>
            </div>
            {d.press && onNext && <Button onClick={() => onNext(p.id)} data-testid="show-next">{d.press}</Button>}
          </div>
        );
      })}
      {failed.length > 0 && (
        <div className="space-y-1.5" data-testid="show-failed">
          <p className="text-[13px] font-medium text-rose-700">Did not work</p>
          {failed.slice(-5).map((x) => <p key={`${x.at}${x.block}`} className="text-xs text-zinc-600"><span className="font-medium text-zinc-900">{title(x.block)}:</span> {x.error}</p>)}
        </div>
      )}
    </div>
  );
}
