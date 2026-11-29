import clsx from "clsx";
import { useEnv } from "@/store/env";
import { envOf, useIde } from "@/store/ide";

/**
 * Environment & local-node status in the StatusBar (`● simnet`). A click opens the Servers view, where the target is
 * switched and the local node started or stopped; the tooltip says the state.
 */
export function StatusEnvPill() {
  const node = useEnv((s) => s.node);
  const docker = useEnv((s) => s.docker);
  const op = useEnv((s) => s.nodeOp);
  const target = useIde((s) => s.target);

  const current = envOf(target);
  const opRunning = op?.state === "running";

  let dot = "bg-fg-muted";
  let statusText = `${current.label} · ${current.networkId}`;
  if (opRunning && op) {
    const step = op.steps.findIndex((s) => s.status === "running");
    dot = "bg-warn animate-pulse";
    statusText = `${op.title}… step ${Math.max(step, 0) + 1}/${op.steps.length}`;
  } else if (current.needsNode) {
    if (docker && (!docker.installed || !docker.running)) {
      dot = "bg-error";
      statusText = docker.installed ? "Docker not running" : "Docker not installed";
    } else if (node) {
      dot = node.rpcReady ? "bg-ok" : node.running ? "bg-warn" : "bg-error";
      statusText = node.rpcReady ? "Local node ready" : node.running ? "Local node starting…" : "Local node stopped";
    } else {
      statusText = "Checking local node…";
    }
  } else if (target === "simulator") {
    dot = "bg-ok";
    statusText = "Simulator in-memory (ready)";
  }

  const shortLabel = target === "simulator" ? "simulator" : current.networkId;

  return (
    <button
      type="button"
      data-testid="statusbar-env-trigger"
      aria-label={`Environment: ${current.label}. Open Servers`}
      onClick={() => useIde.getState().revealPlugin("environment", "Servers")}
      title={`${current.label} — ${statusText}\nClick to open Servers (switch environment, start the node)`}
      className="inline-flex shrink-0 items-center gap-1.5 px-1.5 py-0.5 rounded cursor-pointer transition-colors whitespace-nowrap hover:bg-bg-hover hover:text-fg"
    >
      <span className={clsx("w-1.5 h-1.5 rounded-full shrink-0", dot)} />
      <span className="text-fg font-medium">{shortLabel}</span>
    </button>
  );
}
