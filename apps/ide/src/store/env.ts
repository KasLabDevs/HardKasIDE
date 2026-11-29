import { create } from "zustand";

/** Environment view state: node status and accounts (Eclipse "Servers" view equivalent). */

export interface NodeStatus {
  profile: string;
  status: string;
  running: boolean;
  rpcReady: boolean;
  containerName?: string;
  image?: string;
  network?: string;
  rpcUrl?: string;
  ports?: { rpc?: number; borshRpc?: number; jsonRpc?: number };
  serverVersion?: string;
  isSynced?: boolean;
  virtualDaaScore?: string;
  miner?: { running: boolean; status: string };
  lastError?: string | null;
  checkedAt?: string;
  raw: unknown;
}

export interface AccountInfo {
  name: string;
  kind: string;
  address: string;
  /** Balance in sompi for the network last queried, or null while unknown. */
  balanceSompi: string | null;
  utxoCount: number | null;
  balanceNetwork: string | null;
  /** Whether a private key is exportable/copyable (plaintext dev key or simnet dev keystore). */
  hasPlainKey: boolean;
  keystore: "plain" | "encrypted" | "synthetic" | "dev-keystore" | "unknown";
}

/** One visible stage of a node operation (stop, wipe, start, wait for RPC, load accounts…). */
export interface NodeOpStep {
  label: string;
  status: "pending" | "running" | "done" | "error";
  detail?: string;
}

/**
 * A node operation in progress or just finished. While `state` is "running" the Accounts, Servers and
 * Deploy & Run views show a loading state instead of stale balances and enabled buttons.
 */
export interface NodeOp {
  /** "connect": the node already runs (another project started it) and this project's dev accounts are created. */
  kind: "start" | "stop" | "restart" | "reset" | "connect";
  title: string;
  steps: NodeOpStep[];
  state: "running" | "done" | "error";
  startedAt: number;
  error?: string;
  /** Shown when finished: what the user can do next. */
  next?: string;
}

export interface DockerStatus {
  installed: boolean;
  running: boolean;
  clientVersion: string | null;
  serverVersion: string | null;
  error: string | null;
}

/** The hardkas CLI the server resolved, as /api/cli reports it. */
export interface CliStatus {
  version: string | null;
  pinned: string;
  source: "project" | "env" | "repo" | "npx";
  command: string;
  error: string | null;
  /** The CLI was not run because the folder is not trusted yet: `version` says nothing about it. */
  untrusted?: boolean;
}

/** True when the CLI runs but is not the version the IDE was tested with. */
export function cliMismatch(cli: CliStatus | null): boolean {
  return cli !== null && cli.version !== null && cli.version !== cli.pinned;
}

/** The CLI's version as the bars show it. A CLI not run yet (untrusted folder) is not a missing CLI. */
export function cliVersionLabel(cli: Pick<CliStatus, "version" | "untrusted">): string {
  return cli.version ?? (cli.untrusted ? "not checked" : "not found");
}

interface EnvState {
  node: NodeStatus | null;
  docker: DockerStatus | null;
  setDocker(d: DockerStatus | null): void;
  cli: CliStatus | null;
  setCli(c: CliStatus | null): void;
  /** A miner start/stop/burst in flight. */
  minerBusy: "start" | "stop" | "burst" | null;
  setMinerBusy(b: EnvState["minerBusy"]): void;
  /** Mine a burst by itself whenever something is sent to the local node and waits for a block. On by default. */
  autoMine: boolean;
  setAutoMine(on: boolean): void;
  nodeBusy: string | null;
  nodeOp: NodeOp | null;
  setNodeOp(op: NodeOp | null): void;
  /** Immutable patch of one step (and optionally the whole op). */
  patchNodeOp(stepIndex: number | null, step?: Partial<NodeOpStep>, op?: Partial<NodeOp>): void;
  accounts: AccountInfo[];
  accountsBusy: boolean;
  /**
   * The dev accounts (alice…erin) are listed on the local node but this project holds no key for them: HardKas writes
   * their keystores on `localnet start`, which never ran in a project opened while another one's node was running.
   * Their balances show (the addresses are the same on every localnet) and nothing can be signed.
   */
  devKeysMissing: boolean;
  setDevKeysMissing(missing: boolean): void;
  lastRefresh: string | null;
  error: string | null;
  setNode(node: NodeStatus | null): void;
  setNodeBusy(b: string | null): void;
  setAccounts(a: AccountInfo[]): void;
  patchAccount(name: string, patch: Partial<AccountInfo>): void;
  setAccountsBusy(b: boolean): void;
  setError(e: string | null): void;
  touch(): void;
}

const AUTO_MINE_KEY = "hardkas-ide.auto-mine";

function loadAutoMine(): boolean {
  try {
    return localStorage.getItem(AUTO_MINE_KEY) !== "0";
  } catch {
    return true;
  }
}

export const useEnv = create<EnvState>((set) => ({
  node: null,
  docker: null,
  setDocker: (docker) => set({ docker }),
  cli: null,
  setCli: (cli) => set({ cli }),
  minerBusy: null,
  setMinerBusy: (minerBusy) => set({ minerBusy }),
  autoMine: loadAutoMine(),
  setAutoMine: (autoMine) => {
    try {
      localStorage.setItem(AUTO_MINE_KEY, autoMine ? "1" : "0");
    } catch {
      // not remembered: fine
    }
    set({ autoMine });
  },
  nodeBusy: null,
  accounts: [],
  accountsBusy: false,
  devKeysMissing: false,
  setDevKeysMissing: (devKeysMissing) => set((s) => (s.devKeysMissing === devKeysMissing ? s : { devKeysMissing })),
  lastRefresh: null,
  error: null,
  setNode: (node) => set({ node }),
  setNodeBusy: (nodeBusy) => set({ nodeBusy }),
  nodeOp: null,
  setNodeOp: (nodeOp) => set({ nodeOp }),
  patchNodeOp: (stepIndex, step, op) =>
    set((s) => {
      if (!s.nodeOp) return s;
      const steps = stepIndex === null || !step ? s.nodeOp.steps : s.nodeOp.steps.map((st, i) => (i === stepIndex ? { ...st, ...step } : st));
      return { nodeOp: { ...s.nodeOp, ...(op ?? {}), steps } };
    }),
  setAccounts: (accounts) => set({ accounts }),
  patchAccount: (name, patch) => set((s) => ({ accounts: s.accounts.map((a) => (a.name === name ? { ...a, ...patch } : a)) })),
  setAccountsBusy: (accountsBusy) => set({ accountsBusy }),
  setError: (error) => set({ error }),
  touch: () => set({ lastRefresh: new Date().toISOString() })
}));

export function formatKas(sompi: string | null): string {
  if (sompi === null) return "…";
  const trimmed = sompi.trim();
  if (/^-?\d+$/.test(trimmed)) {
    try {
      const raw = BigInt(trimmed);
      const neg = raw < 0n ? "-" : "";
      const abs = raw < 0n ? -raw : raw;
      const whole = abs / 100_000_000n;
      const frac = abs % 100_000_000n;
      const wholeStr = whole.toLocaleString();
      if (frac === 0n) return `${neg}${wholeStr} KAS`;
      const fracStr = frac.toString().padStart(8, "0").replace(/0+$/, "");
      return `${neg}${wholeStr}.${fracStr} KAS`;
    } catch {
      // fall through
    }
  }
  const n = Number(sompi);
  if (!Number.isFinite(n)) return sompi;
  return (n / 1e8).toLocaleString(undefined, { maximumFractionDigits: 8 }) + " KAS";
}
