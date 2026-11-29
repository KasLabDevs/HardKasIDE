import { beforeEach, describe, expect, it, vi } from "vitest";
import { Engine, Plugin } from "@/engine/engine";
import { useEnv } from "@/store/env";
import { useIde } from "@/store/ide";
import { devKeysMissing, EnvironmentPlugin } from "./environment";

const DEV = ["alice", "bob", "carol", "dave", "erin"];

/** The keystores "on disk" in the project: none until `localnet start` runs in it, as HardKas behaves. */
const disk = vi.hoisted(() => ({ keys: [] as string[] }));

vi.mock("@/api/client", () => ({
  IdeApiError: class IdeApiError extends Error {},
  api: {
    devkeys: { list: vi.fn(async () => [...disk.keys]), addresses: vi.fn(async () => ({})) },
    system: vi.fn(async () => ({ docker: { installed: true, running: true, clientVersion: "29", serverVersion: "29", error: null }, node: "24.22.1", platform: "win32" })),
    cli: vi.fn(async () => ({ version: "1.0.0", pinned: "1.0.0", source: "project", command: "hardkas", error: null }))
  }
}));

/** A node that is already running (started from another project) and a project that never ran `localnet start`. */
class RunningNodeConsole extends Plugin {
  calls: string[][] = [];
  nodeReady = true;
  startFails = false;

  constructor() {
    super({ name: "console", displayName: "Console", methods: ["runHardkas", "info", "warn", "error"] });
  }
  info(): void {}
  warn(): void {}
  error(): void {}

  async runHardkas(args: string[]) {
    this.calls.push(args);
    const cmd = `${args[0]} ${args[1] ?? ""}`.trim();
    if (cmd === "localnet status") {
      return { status: "succeeded", exitCode: 0, result: { profile: "toccata-v2", node: { ready: this.nodeReady, rpcUrl: "ws://127.0.0.1:18210", networkId: "simnet" }, identity: { observed: { container: { name: "hardkas-kaspad-toccata-v2", running: this.nodeReady } } } } };
    }
    // The CLI lists the dev accounts by name whether or not their keystores exist in the project.
    if (cmd === "accounts list") return { status: "succeeded", exitCode: 0, result: DEV.map((name) => ({ name, kind: "synthetic", address: `kaspa:sim_${name}` })) };
    if (cmd === "accounts balance") return { status: "succeeded", exitCode: 0, result: { ok: true, result: { name: args[2], address: `kaspasim:q${args[2]}`, balanceSompi: "39800000000", utxoCount: 2 } } };
    if (cmd === "localnet start") {
      if (this.startFails) return { status: "failed", exitCode: 1, result: { ok: false, code: "LOCALNET_PORT_CONFLICT", message: "ws://127.0.0.1:18210 is already served by a node HardKAS does not manage" } };
      disk.keys = [...DEV];
      return { status: "succeeded", exitCode: 0, result: { status: "TOCCATA_NODE_READY" } };
    }
    return { status: "succeeded", exitCode: 0, result: {} };
  }
}

const starts = (c: RunningNodeConsole) => c.calls.filter((a) => a[0] === "localnet" && a[1] === "start");
const settled = () => vi.waitFor(() => expect(useEnv.getState().nodeBusy).toBeNull());

describe("devKeysMissing", () => {
  it("is true only on the local node, for a dev account without its keystore in the project", () => {
    expect(devKeysMissing("simnet", DEV, [])).toBe(true);
    expect(devKeysMissing("simnet", DEV, ["alice", "bob", "carol", "dave"])).toBe(true);
    expect(devKeysMissing("simnet", DEV, DEV)).toBe(false);
    expect(devKeysMissing("simulated", DEV, [])).toBe(false);
    expect(devKeysMissing("simnet", ["miner"], [])).toBe(false);
  });

  it("claims nothing when the server could not say which keystores exist", () => {
    expect(devKeysMissing("simnet", DEV, null)).toBe(false);
  });
});

describe("a project opened while another project's node is running", () => {
  let consolePlugin: RunningNodeConsole;
  let env: EnvironmentPlugin;

  beforeEach(() => {
    disk.keys = [];
    const engine = new Engine();
    consolePlugin = new RunningNodeConsole();
    env = new EnvironmentPlugin();
    engine.register(consolePlugin);
    engine.register(env);
    useEnv.setState({ node: null, accounts: [], devKeysMissing: false, nodeBusy: null, nodeOp: null, error: null });
    useIde.setState({ target: "localnet", workspace: { root: "D:/projects/second", name: "second", trusted: true } as never });
  });

  it("gets its dev accounts once, without restarting or funding anything", async () => {
    await env.refresh();
    await vi.waitFor(() => expect(starts(consolePlugin)).toHaveLength(1));
    await settled();

    expect(starts(consolePlugin)).toEqual([["localnet", "start", "--toccata", "--json"]]);
    expect(consolePlugin.calls.some((a) => a[0] === "localnet" && ["stop", "reset", "seed", "fund"].includes(a[1]))).toBe(false);
    expect(useEnv.getState().devKeysMissing).toBe(false);
    expect(useEnv.getState().nodeOp?.kind).toBe("connect");
    expect(useEnv.getState().nodeOp?.state).toBe("done");

    await env.refresh();
    await settled();
    expect(starts(consolePlugin)).toHaveLength(1);
  });

  it("is left alone when its accounts already have keystores", async () => {
    disk.keys = [...DEV];
    await env.refresh();
    await settled();
    expect(starts(consolePlugin)).toEqual([]);
    expect(useEnv.getState().devKeysMissing).toBe(false);
  });

  it("never runs the CLI's start by itself while the node is stopped, the folder untrusted or the target another", async () => {
    consolePlugin.nodeReady = false;
    await env.refresh();
    await settled();
    expect(starts(consolePlugin)).toEqual([]);
    expect(useEnv.getState().devKeysMissing).toBe(true); // still said: "Start node" creates them

    consolePlugin.nodeReady = true;
    useIde.setState({ workspace: { root: "D:/projects/untrusted", name: "untrusted", trusted: false } as never });
    await env.refresh();
    await settled();
    expect(starts(consolePlugin)).toEqual([]);

    useIde.setState({ target: "simulator", workspace: { root: "D:/projects/sim", name: "sim", trusted: true } as never });
    await env.refresh();
    await settled();
    expect(starts(consolePlugin)).toEqual([]);
    expect(useEnv.getState().devKeysMissing).toBe(false);
  });

  it("tries once: a failure stays visible and the user decides", async () => {
    consolePlugin.startFails = true;
    await env.refresh();
    await vi.waitFor(() => expect(useEnv.getState().nodeOp?.state).toBe("error"));
    await settled();
    expect(useEnv.getState().nodeOp?.error).toContain("does not manage");
    expect(useEnv.getState().devKeysMissing).toBe(true);

    await env.refresh();
    await settled();
    expect(starts(consolePlugin)).toHaveLength(1);

    // The Servers view and the guide offer the same action, on purpose.
    consolePlugin.startFails = false;
    await env.connectProject();
    expect(starts(consolePlugin)).toHaveLength(2);
    expect(useEnv.getState().devKeysMissing).toBe(false);
  });
});
