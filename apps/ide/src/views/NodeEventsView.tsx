import clsx from "clsx";
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/api/client";

type NodeEvent = { at: string; action: string; exitCode?: number; detail?: string };

const TONE: Record<string, string> = {
  start: "text-ok",
  restart: "text-ok",
  unpause: "text-ok",
  create: "text-accent",
  die: "text-error",
  kill: "text-error",
  oom: "text-error",
  destroy: "text-error",
  stop: "text-warn",
  pause: "text-warn"
};

const WORDS: Record<string, string> = {
  create: "Created",
  start: "Started",
  restart: "Restarted",
  stop: "Stopped",
  kill: "Killed",
  die: "Exited",
  pause: "Paused",
  unpause: "Resumed",
  oom: "Out of memory",
  destroy: "Removed",
  rename: "Renamed",
  update: "Settings changed",
  health_status: "Health"
};

/** A node's events, OpenShift style: what happened to its container, newest first, read again every 10 s. */
export function NodeEventsView({ container }: { container: string }) {
  const [events, setEvents] = useState<NodeEvent[]>([]);
  const [info, setInfo] = useState<{ partial: boolean; restarts: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const r = await api.node.events(container);
      setEvents(r.events);
      setInfo({ partial: r.partial, restarts: r.restarts });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [container]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [load]);

  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-center gap-2">
        <span className="font-semibold text-fg">Events · {container}</span>
        {info && <span className="text-fg-muted">{info.restarts} restart{info.restarts === 1 ? "" : "s"} by Docker</span>}
        <button type="button" onClick={() => void load()} className="btn-ghost ml-auto py-1 px-2 text-[11px]" disabled={busy}>
          <RefreshCw size={11} className={busy ? "animate-spin" : undefined} /> Refresh
        </button>
      </div>
      {error && <div role="alert" className="text-error break-words">{error}</div>}
      {info?.partial && <div className="text-warn">Docker did not answer with its event list; only the container's own record is shown.</div>}
      {events.length === 0 && !error ? (
        <div className="text-fg-muted">No events yet.</div>
      ) : (
        <ol className="rounded border border-border divide-y divide-border bg-bg-panel">
          {events.map((e, i) => (
            <li key={`${e.at}-${e.action}-${i}`} className="flex items-baseline gap-3 px-3 py-1.5">
              <span className="w-40 shrink-0 font-mono text-[11px] text-fg-muted tabular-nums">{new Date(e.at).toLocaleString()}</span>
              <span className={clsx("w-28 shrink-0 font-semibold", TONE[e.action] ?? "text-fg")}>{WORDS[e.action] ?? e.action}</span>
              <span className="text-fg-muted min-w-0 break-words">
                {e.exitCode !== undefined && `exit code ${e.exitCode}`}
                {e.exitCode !== undefined && e.detail ? " · " : ""}
                {e.detail}
              </span>
            </li>
          ))}
        </ol>
      )}
      <p className="text-[11px] text-fg-muted leading-snug">
        Read from Docker's event list since the container was created. Docker keeps only its recent events and none from before Docker itself started; the lines marked "from the container's record" come from the container instead.
      </p>
    </div>
  );
}
