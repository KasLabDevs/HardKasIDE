import clsx from "clsx";
import { ArrowDownToLine, Copy, Eraser, Pause, Play, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type NodeLogLine } from "@/api/client";
import { useEnv } from "@/store/env";
import { copyText } from "@/utils/clipboard";

const LEVELS = ["ERROR", "WARN", "INFO", "DEBUG", "TRACE"] as const;
const MAX_LINES = 5000;
const POLL_MS = 2000;

const LEVEL_CLASS: Record<string, string> = {
  ERROR: "text-error",
  WARN: "text-warn",
  INFO: "text-fg",
  DEBUG: "text-fg-muted",
  TRACE: "text-fg-muted"
};

/**
 * The Local node's own log, live: what kaspad prints in its Docker container, with filters by level and text. Handy
 * when trying a custom build (a new method, a changed rule): its messages show up here as they happen.
 */
export function NodeLogsView({ container: forContainer }: { container?: string } = {}) {
  const node = useEnv((s) => s.node);
  // A node's details pass its own container (the HardKAS node or an extra node); alone, it follows the Local node.
  const container = forContainer ?? node?.containerName ?? undefined;
  const [lines, setLines] = useState<NodeLogLine[]>([]);
  const [status, setStatus] = useState<{ exists: boolean; running: boolean; image: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [follow, setFollow] = useState(true);
  const [text, setText] = useState("");
  const [levels, setLevels] = useState<Record<string, boolean>>({ ERROR: true, WARN: true, INFO: true, DEBUG: true, TRACE: false });
  const lastAt = useRef<string | undefined>(undefined);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    lastAt.current = undefined;
    setLines([]);
  }, [container]);

  useEffect(() => {
    if (paused) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const r = await api.node.logs({ since: lastAt.current, tail: 1000, container: container && /^(hardkas-kaspad-|hardkas-ide-n\d)/.test(container) ? container : undefined });
        if (stop) return;
        setStatus({ exists: r.exists, running: r.running, image: r.image });
        setError(null);
        if (r.lines.length > 0) {
          lastAt.current = r.lines[r.lines.length - 1].at;
          setLines((prev) => [...prev, ...r.lines].slice(-MAX_LINES));
        }
      } catch (e) {
        if (!stop) setError(e instanceof Error ? e.message : String(e));
      }
      if (!stop) timer = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [paused, container]);

  const shown = useMemo(() => {
    const q = text.trim().toLowerCase();
    return lines.filter((l) => (levels[l.level] ?? true) && (!q || l.text.toLowerCase().includes(q)));
  }, [lines, levels, text]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const l of lines) c[l.level] = (c[l.level] ?? 0) + 1;
    return c;
  }, [lines]);

  useEffect(() => {
    if (follow && boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [shown, follow]);

  return (
    <div className="h-full flex flex-col text-xs min-h-0">
      <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 border-b border-border">
        <span className="flex items-center gap-1.5">
          <span className={clsx("w-2 h-2 rounded-full", status?.running ? "bg-ok" : status?.exists ? "bg-warn" : "bg-fg-muted")} />
          <span className="font-mono text-[12px]">{container ?? "hardkas-kaspad-toccata-v2"}</span>
        </span>
        {status?.image && (
          <span className="font-mono text-[11px] text-fg-muted truncate max-w-[30%]" title={status.image}>
            {status.image}
          </span>
        )}
        <div className="flex items-center gap-1 ml-auto">
          {LEVELS.map((lv) => (
            <label key={lv} className={clsx("flex items-center gap-1 px-1.5 py-0.5 rounded border border-border cursor-pointer", LEVEL_CLASS[lv])}>
              <input type="checkbox" checked={levels[lv] ?? true} onChange={(e) => setLevels((s) => ({ ...s, [lv]: e.target.checked }))} />
              {lv}
              <span className="text-fg-muted tabular-nums">{counts[lv] ?? 0}</span>
            </label>
          ))}
        </div>
        <div className="relative">
          <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-fg-muted" />
          <input className="input !pl-6 w-48" placeholder="filter text" value={text} onChange={(e) => setText(e.target.value)} aria-label="Filter the log" />
        </div>
        <button type="button" className="btn-ghost" onClick={() => setPaused((p) => !p)} title={paused ? "Resume" : "Pause"}>
          {paused ? <Play size={12} /> : <Pause size={12} />} {paused ? "Resume" : "Pause"}
        </button>
        <button type="button" className={clsx("btn-ghost", follow && "text-accent")} onClick={() => setFollow((f) => !f)} title="Keep the newest line in view" aria-pressed={follow}>
          <ArrowDownToLine size={12} /> Follow
        </button>
        <button type="button" className="btn-ghost" onClick={() => void copyText(shown.map((l) => `${l.at} ${l.text}`).join("\n"))} title="Copy the lines shown">
          <Copy size={12} />
        </button>
        <button type="button" className="btn-ghost" onClick={() => setLines([])} title="Clear the view (the node's log is not touched)">
          <Eraser size={12} />
        </button>
      </div>
      <div
        ref={boxRef}
        className="flex-1 overflow-auto font-mono text-[12px] leading-[1.45] p-2 select-text"
        onScroll={(e) => {
          const el = e.currentTarget;
          const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          if (!atBottom && follow) setFollow(false);
        }}
      >
        {error && <div className="text-error">{error}</div>}
        {!error && status && !status.exists && <div className="text-fg-muted">The Local node has no container yet: start it in the Servers view.</div>}
        {!error && status?.exists && shown.length === 0 && <div className="text-fg-muted">{lines.length === 0 ? "No log lines yet." : "No line matches the filters."}</div>}
        {shown.map((l, i) => (
          <div key={`${l.at}-${i}`} className={clsx("whitespace-pre-wrap break-all", LEVEL_CLASS[l.level] ?? "text-fg")}>
            {l.text}
          </div>
        ))}
      </div>
      <div className="px-3 py-1 border-t border-border text-fg-muted tabular-nums">
        {shown.length} of {lines.length} lines{lines.length >= MAX_LINES ? ` (the newest ${MAX_LINES} are kept)` : ""}
        {paused ? " · paused" : ""}
      </div>
    </div>
  );
}
