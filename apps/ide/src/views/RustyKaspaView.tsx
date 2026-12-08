import clsx from "clsx";
import { FlaskConical, Gauge, Loader2, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/api/client";
import { usePreferences } from "@/store/preferences";
import { useWorkbenchPrefs } from "@/store/workbenchPrefs";
import { readBuildProgress, readCargoResults } from "@/utils/buildProgress";

type Filter = "all" | "failed" | "ok" | "ignored";

/**
 * `cargo test` and `cargo bench` on your own rusty-kaspa checkout, with the results as a list: what to run before a
 * change is built into a custom node. The folder and the build folder (CARGO_TARGET_DIR) are in Preferences.
 */
export function RustyKaspaView() {
  const folder = useWorkbenchPrefs((s) => s.rustyKaspaFolder);
  const targetDir = useWorkbenchPrefs((s) => s.cargoTargetDir);
  const [packages, setPackages] = useState<string[]>([]);
  const [pkg, setPkg] = useState("");
  const [filter, setFilter] = useState("");
  const [job, setJob] = useState<{ id: string; action: "test" | "bench" } | null>(null);
  const [log, setLog] = useState("");
  const [status, setStatus] = useState<"idle" | "running" | "succeeded" | "failed">("idle");
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState<Filter>("all");
  const logRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    setPackages([]);
    if (!folder.trim()) return;
    api.node.cargo
      .packages(folder.trim())
      .then((p) => {
        setPackages(p);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [folder]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log]);

  const results = useMemo(() => readCargoResults(log), [log]);
  const compiling = useMemo(() => (status === "running" ? readBuildProgress(log) : null), [log, status]);

  const run = async (action: "test" | "bench") => {
    setError(null);
    setLog("");
    setStatus("running");
    try {
      const started = await api.node.cargo.run({ folder: folder.trim(), action, pkg, filter, targetDir: targetDir.trim() });
      setJob({ id: started.id, action });
      const end = await api.jobs.follow(started.id, (_type, data) => setLog((l) => (l + data).slice(-400_000)));
      setStatus(end.status === "succeeded" ? "succeeded" : "failed");
    } catch (e) {
      setStatus("failed");
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const listed = results.tests.filter((t) => show === "all" || t.status === show);

  return (
    <div className="h-full flex flex-col text-xs min-h-0">
      <div className="px-3 py-2 border-b border-border space-y-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-fg-muted shrink-0">Folder</span>
          <span className="font-mono truncate" title={folder}>
            {folder || "not set"}
          </span>
          <span className="text-fg-muted shrink-0">· build in</span>
          <span className="font-mono truncate" title={targetDir}>
            {targetDir || "<folder>/target"}
          </span>
          <button type="button" className="btn-ghost ml-auto shrink-0" onClick={() => usePreferences.getState().openPreferences("rustyKaspa")}>
            Change…
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <select className="input w-56" value={pkg} onChange={(e) => setPkg(e.target.value)} aria-label="Package" disabled={status === "running"}>
            <option value="">Whole workspace (slow)</option>
            {packages.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <input className="input font-mono flex-1" placeholder="name filter (optional)" value={filter} onChange={(e) => setFilter(e.target.value.trim())} aria-label="Test name filter" disabled={status === "running"} />
          {status === "running" && job ? (
            <button type="button" className="btn-ghost text-error" onClick={() => void api.node.cargo.stop(job.id)}>
              <Square size={12} /> Stop
            </button>
          ) : (
            <>
              <button type="button" className="btn-primary" disabled={!folder.trim()} onClick={() => void run("test")}>
                <FlaskConical size={12} /> cargo test
              </button>
              <button type="button" className="btn-ghost" disabled={!folder.trim()} onClick={() => void run("bench")}>
                <Gauge size={12} /> cargo bench
              </button>
            </>
          )}
        </div>
        {!targetDir.trim() && folder.trim() && (
          <div className="text-warn">The build goes inside the folder (several GB). If that disk is short of space, set another build folder in Preferences.</div>
        )}
        {error && <div className="text-error break-words">{error}</div>}
        {log.includes("Could not find `protoc`") && (
          <div className="text-warn break-words">
            This package needs the protobuf compiler (protoc), which is not installed on this PC. Install it and set the PROTOC environment variable, or build the node with Docker (Preferences, Kaspa node), which brings its own.
          </div>
        )}
      </div>

      <div className="px-3 py-1.5 border-b border-border flex items-center gap-3">
        {status === "running" && (
          <span className="flex items-center gap-1.5 text-accent">
            <Loader2 size={12} className="animate-spin" />
            {results.tests.length + results.benches.length > 0 ? "Running…" : compiling && compiling.crates > 0 ? `Compiling · ${compiling.crates} crates · ${compiling.lastCrate ?? ""}` : "Starting cargo…"}
          </span>
        )}
        {status === "succeeded" && <span className="text-ok font-semibold">Finished</span>}
        {status === "failed" && <span className="text-error font-semibold">Failed</span>}
        <span className="text-ok tabular-nums">{results.passed} passed</span>
        <span className={clsx("tabular-nums", results.failed > 0 ? "text-error" : "text-fg-muted")}>{results.failed} failed</span>
        <span className="text-fg-muted tabular-nums">{results.ignored} ignored</span>
        {results.benches.length > 0 && <span className="text-fg-muted tabular-nums">{results.benches.length} benches</span>}
        <div className="ml-auto flex items-center gap-1">
          {(["all", "failed", "ok", "ignored"] as const).map((f) => (
            <button key={f} type="button" className={clsx("px-1.5 py-0.5 rounded cursor-pointer", show === f ? "bg-bg-hover text-accent" : "text-fg-muted hover:text-fg")} onClick={() => setShow(f)}>
              {f}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 min-h-0 flex">
        <div className="w-1/2 min-w-0 overflow-auto border-r border-border">
          {results.benches.length > 0 && (
            <table className="w-full">
              <tbody>
                {results.benches.map((b, i) => (
                  <tr key={`${b.name}-${i}`} className="border-b border-border/50">
                    <td className="px-3 py-0.5 font-mono truncate max-w-0 w-2/3" title={b.name}>
                      {b.name}
                    </td>
                    <td className="px-3 py-0.5 font-mono text-accent whitespace-nowrap">{b.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {listed.map((t, i) => (
            <div key={`${t.name}-${i}`} className="flex items-center gap-2 px-3 py-0.5 hover:bg-bg-hover">
              <span className={clsx("w-1.5 h-1.5 rounded-full shrink-0", t.status === "ok" ? "bg-ok" : t.status === "FAILED" ? "bg-error" : "bg-fg-muted")} />
              <span className="font-mono truncate" title={t.name}>
                {t.name}
              </span>
            </div>
          ))}
          {results.tests.length === 0 && results.benches.length === 0 && <div className="p-3 text-fg-muted">{status === "idle" ? "Pick a package and run cargo test or cargo bench." : "No results yet."}</div>}
        </div>
        <pre ref={logRef} className="w-1/2 min-w-0 overflow-auto p-2 font-mono text-[11px] text-fg-muted whitespace-pre-wrap break-all select-text">
          {log || "cargo's output shows here."}
        </pre>
      </div>
    </div>
  );
}
