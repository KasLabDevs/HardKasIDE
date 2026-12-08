import { useEffect, useRef, useState } from "react";
import { Hammer, Loader2 } from "lucide-react";
import { api, type NodeChoice } from "@/api/client";
import { useEngine } from "@/engine/context";
import type { EnvironmentPlugin } from "@/plugins/environment";
import { useEnv } from "@/store/env";
import { useNodeChoice } from "@/store/nodeChoice";
import { useWorkbenchPrefs } from "@/store/workbenchPrefs";
import { readBuildProgress } from "@/utils/buildProgress";
import { usePreferences, type PendingSave } from "@/store/preferences";
import { confirmDialog } from "@/utils/dialog";

type Mode = "official" | "image" | "build" | "folder";

/**
 * The one-line view of the choice in the Servers panel: which node, a warning while it is not the official one, a
 * restart when the running node is not the chosen one, and "Change…" to the Preferences window, where it is chosen.
 */
export function NodeChoiceSummary() {
  const engine = useEngine();
  const env = engine.get<EnvironmentPlugin>("environment");
  const node = useEnv((s) => s.node);
  const nodeBusy = useEnv((s) => s.nodeBusy);
  const prefsOpen = usePreferences((s) => s.open);
  const openPreferences = usePreferences((s) => s.openPreferences);
  const choice = useNodeChoice((s) => s.choice);
  useEffect(() => {
    if (!prefsOpen) void useNodeChoice.getState().load();
  }, [prefsOpen]);
  const custom = choice?.kind === "custom" ? choice : null;
  const identity = (node?.raw as { identity?: { verified?: boolean; custom?: boolean } } | undefined)?.identity;
  const up = node?.running === true || node?.rpcReady === true;
  const stale = choice !== null && up && identity !== undefined && (identity.verified !== true || (identity.custom === true) !== (custom !== null));
  return (
    <div className={custom ? "rounded border border-warn/50 bg-warn/10 p-2 space-y-1" : "rounded border border-border bg-bg-elev p-2 space-y-1"}>
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0">
          <span className="text-fg-muted">Kaspa node: </span>
          <span className={custom ? "text-warn font-semibold" : "text-fg"}>{custom ? "custom build" : "official"}</span>
        </span>
        <button type="button" className="btn-ghost !py-0.5" onClick={() => openPreferences("kaspaNode")}>
          Change…
        </button>
      </div>
      {custom && <div className="font-mono text-[12px] text-fg-muted break-all">{custom.label}</div>}
      {custom && (
        <button type="button" className="btn-ghost w-full justify-center" onClick={() => void engine.call("rpcConsole", "open")}>
          Open the RPC console
        </button>
      )}
      {stale && (
        <div className="space-y-1">
          <div className="text-warn">The node running now is not the one chosen. Restart it to switch.</div>
          <button type="button" className="btn-ghost w-full justify-center" disabled={nodeBusy !== null} onClick={() => void env.restartNode()}>
            Restart the node
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Which Kaspa node the Local node runs. Official rusty-kaspa by default; a custom build (an image, or one built here
 * from a git branch with rusty-kaspa's own Dockerfile) for trying out a protocol change. HardKas runs the chosen image
 * pinned by digest and marks every record of it as a custom build. A running node is restarted to switch.
 */
export function NodeChoiceCard() {
  const engine = useEngine();
  const env = engine.get<EnvironmentPlugin>("environment");
  const node = useEnv((s) => s.node);
  const nodeBusy = useEnv((s) => s.nodeBusy);
  const choice = useNodeChoice((s) => s.choice);
  const setChoice = useNodeChoice((s) => s.set);
  const [mode, setMode] = useState<Mode>("official");
  const [image, setImage] = useState("");
  const [repo, setRepo] = useState("https://github.com/kaspanet/rusty-kaspa");
  const [branch, setBranch] = useState("master");
  const [busy, setBusy] = useState<string | null>(null);
  const rkFolder = useWorkbenchPrefs((s) => s.rustyKaspaFolder);
  const setRkFolder = useWorkbenchPrefs((s) => s.setRustyKaspaFolder);
  const [error, setError] = useState<string | null>(null);
  const [log, setLog] = useState("");
  const logRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    api.node
      .choice()
      .then((c) => {
        setChoice(c);
        setMode(c.kind === "official" ? "official" : c.source === "build" ? (c.folder ? "folder" : "build") : "image");
        if (c.kind === "custom" && c.source === "image") setImage(c.label);
        if (c.kind === "custom" && c.repo) setRepo(c.repo);
        if (c.kind === "custom" && c.branch) setBranch(c.branch);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  // Custom nodes used before: pick one again without building it again, and know its folder.
  const [recent, setRecent] = useState<Array<Extract<NodeChoice, { kind: "custom" }>>>([]);
  const loadRecent = () =>
    api.node
      .recent()
      .then((list) => {
        setRecent(list);
        // An empty folder box (another window, a fresh install) starts from the last folder built.
        const lastFolder = list.find((r) => r.folder)?.folder;
        if (lastFolder && useWorkbenchPrefs.getState().rustyKaspaFolder.trim() === "") setRkFolder(lastFolder);
      })
      .catch(() => undefined);
  useEffect(() => {
    void loadRecent();
  }, []);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log]);

  /** The choice changed: a running node keeps the old one until it is restarted, so offer that now. */
  const applied = async (next: NodeChoice) => {
    setChoice(next);
    if (!node?.running && !node?.rpcReady) return;
    // already running the official node (HardKas proved it): nothing to restart
    const running = (node?.raw as { identity?: { verified?: boolean; custom?: boolean } } | undefined)?.identity;
    if (next.kind === "official" && running?.verified === true && running.custom !== true) return;
    const what = next.kind === "official" ? "the official node" : `the custom build ${next.label}`;
    if (await confirmDialog(`Restart the local node now with ${what}?\n\nThe node is stopped and started again from that image. If the new node does not start on the existing chain, use Reset from scratch.`, { title: "Switch node", confirmLabel: "Restart now" })) {
      await env.restartNode();
    }
  };

  const useOfficial = async () => {
    setBusy("official");
    setError(null);
    try {
      await applied(await api.node.choose({ kind: "official" }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const useImage = async () => {
    setBusy("image");
    setError(null);
    try {
      await applied(await api.node.choose({ kind: "image", image }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const build = async (from: "branch" | "folder") => {
    setBusy("build");
    setError(null);
    setLog("");
    try {
      const job = from === "folder" ? await api.node.buildFolder(rkFolder) : await api.node.build(repo, branch);
      const end = await api.jobs.follow(job.id, (_type, data) => setLog((l) => (l + data).slice(-20_000)));
      if (end.status !== "succeeded") throw new Error("The build failed: see the log above.");
      const next = (end.result as { choice?: NodeChoice } | null)?.choice ?? (await api.node.choice());
      await applied(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const useRecent = async (image: string) => {
    setBusy("recent");
    setError(null);
    try {
      await applied(await api.node.choose({ kind: "recent", image }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      void loadRecent();
    }
  };

  const custom = choice?.kind === "custom" ? choice : null;
  const locked = busy !== null || nodeBusy !== null;
  const folderBuilt = recent.find((r) => r.folder && r.folder.toLowerCase() === rkFolder.trim().toLowerCase());

  // What Save in Preferences does: the choice on screen that is not the one in use yet.
  const pendingSave: PendingSave | null = (() => {
    if (choice === null || locked) return null;
    if (mode === "official") return custom ? { label: "use the official node", save: useOfficial } : null;
    if (mode === "image") return image.trim() !== "" && !(custom?.source === "image" && custom.label === image.trim()) ? { label: `use the image ${image.trim()}`, save: useImage } : null;
    if (mode === "build") return repo.trim() !== "" && branch.trim() !== "" && !(custom?.repo === repo.trim() && custom?.branch === branch.trim()) ? { label: `build ${repo.trim()}#${branch.trim()} and use it`, save: () => build("branch") } : null;
    if (rkFolder.trim() === "" || custom?.folder?.toLowerCase() === rkFolder.trim().toLowerCase()) return null;
    return folderBuilt ? { label: `use the build of ${rkFolder.trim()} made before`, save: () => useRecent(folderBuilt.image) } : { label: `build ${rkFolder.trim()} and use it`, save: () => build("folder") };
  })();
  const pendingKey = pendingSave?.label ?? "";
  const setPending = usePreferences((s) => s.setPending);
  const saveRef = useRef(pendingSave);
  saveRef.current = pendingSave;
  useEffect(() => {
    setPending(pendingKey ? { label: pendingKey, save: () => saveRef.current?.save() ?? Promise.resolve() } : null);
    return () => setPending(null);
  }, [pendingKey, setPending]);
  const progress = log ? readBuildProgress(log) : null;
  // What HardKas proved about the node that runs now (`localnet status`): is it the chosen one?
  const identity = (node?.raw as { identity?: { verified?: boolean; custom?: boolean } } | undefined)?.identity;
  const up = node?.running === true || node?.rpcReady === true;
  const stale = choice !== null && up && identity !== undefined && (identity.verified !== true || (identity.custom === true) !== (custom !== null));

  return (
    <div className="rounded border border-border bg-bg-elev p-2 space-y-1.5">
      <div className="flex items-center justify-between">
        <label htmlFor="node-choice-select" className="font-semibold text-fg">
          Kaspa node
        </label>
        <span className={custom ? "text-[12px] uppercase tracking-wide text-warn" : "text-[12px] uppercase tracking-wide text-fg-muted"}>{custom ? "custom build" : "official"}</span>
      </div>
      <select id="node-choice-select" className="input" value={mode} disabled={locked} onChange={(e) => setMode(e.target.value as Mode)}>
        <option value="official">Official rusty-kaspa (default)</option>
        <option value="image">Custom image</option>
        <option value="build">Build from a git branch</option>
        <option value="folder">Build from a rusty-kaspa folder on this PC</option>
      </select>

      {custom && (
        <div role="alert" className="rounded border border-warn/50 bg-warn/10 p-2 space-y-1">
          <div className="text-warn font-semibold">Not the official node</div>
          <div className="text-fg-muted">
            The Local node runs <span className="font-mono text-[12px] break-all">{custom.label}</span>. What you test here shows how this build behaves, not the official Kaspa release, and HardKas marks every record as a custom build. Methods this build adds can be called with{" "}
            <code>hardkas rpc call &lt;method&gt;</code>.
          </div>
          <div className="font-mono text-[12px] text-fg-muted break-all" title="The image HardKas runs, pinned by its content">
            {custom.image}
          </div>
        </div>
      )}

      {stale && (
        <div role="status" className="rounded border border-warn/50 bg-warn/10 p-2 space-y-1">
          <div className="text-warn">The node running now is not the one chosen here. Restart it to switch.</div>
          <button type="button" className="btn-ghost w-full justify-center" disabled={locked} onClick={() => void env.restartNode()}>
            Restart the node
          </button>
        </div>
      )}

      {mode === "official" && custom && (
        <button type="button" className="btn-ghost w-full justify-center" disabled={locked} onClick={() => void useOfficial()}>
          {busy === "official" ? <Loader2 size={12} className="animate-spin" /> : null} Use the official node
        </button>
      )}

      {mode === "image" && (
        <div className="space-y-1">
          <input
            className="input font-mono"
            placeholder="ghcr.io/me/kaspad:my-branch or name@sha256:…"
            value={image}
            disabled={locked}
            onChange={(e) => setImage(e.target.value)}
            aria-label="Docker image of the custom node"
          />
          <div className="text-[12px] text-fg-muted">Pulled if needed and pinned by its digest. The image must run <code>kaspad</code> like the official one.</div>
          <button type="button" className="btn-ghost w-full justify-center" disabled={locked || image.trim() === ""} onClick={() => void useImage()}>
            {busy === "image" ? <Loader2 size={12} className="animate-spin" /> : null} Use this image
          </button>
        </div>
      )}

      {mode === "build" && (
        <div className="space-y-1">
          <input className="input font-mono" placeholder="https://github.com/someone/rusty-kaspa" value={repo} disabled={locked} onChange={(e) => setRepo(e.target.value)} aria-label="Git repository" />
          <input className="input font-mono" placeholder="branch" value={branch} disabled={locked} onChange={(e) => setBranch(e.target.value)} aria-label="Branch" />
          <div className="text-[12px] text-fg-muted">Built with the repository's own docker/Dockerfile.kaspad. The first build compiles the whole node and takes a long while.</div>
          <button type="button" className="btn-ghost w-full justify-center" disabled={locked || repo.trim() === "" || branch.trim() === ""} onClick={() => void build("branch")}>
            {busy === "build" ? <Loader2 size={12} className="animate-spin" /> : <Hammer size={12} />} {busy === "build" ? "Building…" : "Build and use"}
          </button>
        </div>
      )}

      {mode === "folder" && (
        <div className="space-y-1">
          <input
            className="input font-mono"
            placeholder={"C:\\Users\\me\\rusty-kaspa"}
            value={rkFolder}
            disabled={locked}
            onChange={(e) => setRkFolder(e.target.value)}
            aria-label="rusty-kaspa folder"
          />
          <div className="text-[12px] text-fg-muted">
            Your own copy, with changes nobody pushed. Built with its docker/Dockerfile.kaspad; later builds reuse the cargo cache, so only what changed is compiled again. Same folder as in Preferences &gt; Kaspa &gt; rusty-kaspa source.
          </div>
          <button type="button" className="btn-ghost w-full justify-center" disabled={locked || rkFolder.trim() === ""} onClick={() => void build("folder")}>
            {busy === "build" ? <Loader2 size={12} className="animate-spin" /> : <Hammer size={12} />} {busy === "build" ? "Building…" : "Build and use"}
          </button>
        </div>
      )}

      {mode !== "official" && recent.some((r) => r.image !== custom?.image) && (
        <div className="space-y-1">
          <div className="text-[12px] text-fg-muted">Used before (ready, no build needed):</div>
          {recent
            .filter((r) => r.image !== custom?.image)
            .map((r) => (
              <div key={r.image} className="flex items-center gap-2 rounded border border-border bg-bg px-1.5 py-1">
                <span className="flex-1 min-w-0 truncate font-mono text-[12px]" title={r.image}>
                  {r.label}
                </span>
                <button type="button" className="btn-ghost !py-0.5 shrink-0" disabled={locked} onClick={() => void useRecent(r.image)}>
                  {busy === "recent" ? <Loader2 size={12} className="animate-spin" /> : null} Use
                </button>
              </div>
            ))}
        </div>
      )}

      {(mode === "build" || mode === "folder") && progress && (
        <div className="rounded border border-border bg-bg p-1.5 space-y-0.5" role="status">
          <div className="flex items-center justify-between gap-2">
            <span className="text-fg font-semibold">{progress.finished ? "Built and pinned" : (progress.phase ?? "Starting…")}</span>
            {busy === "build" && <Loader2 size={12} className="animate-spin text-accent" />}
          </div>
          {progress.step && <div className="font-mono text-[11px] text-fg-muted truncate" title={progress.step}>{progress.step}</div>}
          <div className="text-[12px] text-fg-muted">
            {progress.crates} crates compiled{progress.lastCrate ? ` · last: ${progress.lastCrate}` : ""} · {progress.cachedSteps} steps reused from the cache
          </div>
        </div>
      )}
      {(mode === "build" || mode === "folder") && log && (
        <details>
          <summary className="cursor-pointer text-[12px] text-fg-muted hover:text-fg">Build log</summary>
          <pre ref={logRef} className="max-h-40 overflow-auto rounded border border-border bg-bg p-1.5 font-mono text-[11px] text-fg-muted whitespace-pre-wrap break-all select-text">
            {log}
          </pre>
        </details>
      )}

      {error && (
        <div role="alert" className="text-error break-words">
          {error}
        </div>
      )}
    </div>
  );
}
