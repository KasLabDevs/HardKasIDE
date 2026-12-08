import { Server } from "lucide-react";
import { api, IdeApiError } from "@/api/client";
import { Plugin } from "@/engine/engine";
import { copyText } from "@/utils/clipboard";
import { ServersPanel } from "@/panels/ServersPanel";
import { useEnv, type AccountInfo, type NodeOp, type NodeStatus } from "@/store/env";
import { useIde, userChoseTarget, type ExecutionTarget } from "@/store/ide";
import type { ConsolePlugin, RunResult } from "./console";

/**
 * Environment service, in the spirit of Eclipse's "Servers" view: the node you
 * are pointing at (start / stop / restart / status) and the accounts that exist
 * in the workspace, with balances on the current target's network.
 *
 * Everything goes through the HardKas CLI:
 *   localnet status|start|stop --json          node lifecycle (Docker rusty-kaspad, Toccata profile)
 *   accounts list --json                       accounts known to the workspace
 *   accounts balance <name> --network <net>    balance per account
 *   localnet account create <name> --json      new real simnet account (plaintext key in accounts.real.json)
 */

export function networkForTarget(target: ExecutionTarget): string {
  return target === "simulator" ? "simulated" : target === "localnet" ? "simnet" : "testnet-10";
}

export class EnvironmentPlugin extends Plugin {
  view = ServersPanel;
  private offs: Array<() => void> = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private devAddressByName = new Map<string, string>();
  private lastCliCommand: string | null = null;
  private seedSupported: boolean | null = null;
  private treasurySupported: boolean | null = null;
  private simnetBalanceByNameBroken = false;

  constructor() {
    super({
      name: "environment",
      displayName: "Servers",
      description: "Node status and accounts",
      location: "sidePanel",
      icon: Server,
      order: 15,
      methods: ["refresh", "refreshNode", "refreshDocker", "refreshCli", "refreshAccounts", "startNode", "connectProject", "stopNode", "restartNode", "resetNode", "createAccount", "copyPrivateKey", "getPrivateKey", "fund", "fundAll", "startMiner", "stopMiner", "mineBurst"],
      events: ["nodeChanged", "accountsChanged", "minerChanged"]
    });
  }

  async onActivation(): Promise<void> {
    // Never an unhandled rejection: whatever fails here shows in the Servers view and the Console.
    void this.refresh().catch((e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e);
      useEnv.getState().setError(msg);
      this.console().warn(`Could not read the environment: ${msg}`);
    });
    this.offs.push(
      this.on("deployRun", "transactionExecuted", () => void this.refreshAccounts()),
      this.on("console", "jobStarted", (job) => this.maybeAutoMine(job as { args?: string[] })),
      this.on("console", "jobFinished", (result) => {
        const r = result as { status?: string; result?: unknown; stderr?: string; job?: { id?: string; args?: string[] } };
        if (r.job?.id) this.autoMineJobs.delete(r.job.id);
        if (r.status === "failed") this.maybeMineForSync(r);
      }),
      useIde.subscribe((s, prev) => {
        if (s.target !== prev.target) void this.refreshAccounts();
        // Trusting the folder is what lets the CLI run: read the CLI, the node and the accounts now, not on the next poll.
        if (s.workspace?.trusted === true && prev.workspace?.trusted === false && s.workspace.root === prev.workspace.root) {
          void this.refresh().catch(() => undefined);
        }
      })
    );
    // Light polling of the node, like Eclipse's server state refresh.
    this.timer = setInterval(() => void this.refreshNode(true), 30_000);
  }

  onDeactivation(): void {
    for (const off of this.offs) off();
    this.offs = [];
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private console(): ConsolePlugin {
    return this.engine.get<ConsolePlugin>("console");
  }

  async refresh(): Promise<void> {
    await Promise.all([this.refreshNode(true), this.refreshAccounts(), this.refreshCli()]);
    useEnv.getState().touch();
    // Node and accounts are both known now: a project without its dev accounts on a running node gets them.
    void this.maybeConnectProject();
  }

  /** Which hardkas the server runs for this workspace; the status bar warns when it is not the tested version. */
  async refreshCli(): Promise<void> {
    try {
      const cli = await api.cli();
      if (cli.command !== this.lastCliCommand) {
        this.lastCliCommand = cli.command;
        this.seedSupported = null;
        this.treasurySupported = null;
        this.simnetBalanceByNameBroken = false;
      }
      useEnv.getState().setCli(cli);
      if (cli.version && cli.version !== cli.pinned) {
        this.console().warn(`HardKas CLI ${cli.version} (${cli.source}); this IDE was tested with ${cli.pinned}. Records and command output may differ.`);
      } else if (!cli.version && !cli.untrusted) {
        // Not run in an untrusted folder is a state the trust banner already explains, not a failure to report.
        this.console().warn(`The hardkas CLI did not answer --version (${cli.command}): ${cli.error ?? "unknown error"}`);
      }
    } catch {
      useEnv.getState().setCli(null);
    }
  }

  /** Is Docker there? Checked once per refresh; the Servers view explains what to do when it is not. */
  async refreshDocker(): Promise<void> {
    try {
      const sys = await api.system();
      useEnv.getState().setDocker(sys.docker);
      this.applyDockerFallback(sys.docker);
    } catch {
      useEnv.getState().setDocker(null);
    }
  }

  private notifiedFallback = false;

  /**
   * The default environment is the Docker local node. If Docker is missing or stopped and the user never
   * chose an environment themselves, start in the Simulator instead of a broken state, and say why once.
   * An explicit choice is never overridden.
   */
  private applyDockerFallback(docker: { installed: boolean; running: boolean }): void {
    const ide = useIde.getState();
    if (userChoseTarget() || ide.target !== "localnet" || (docker.installed && docker.running)) return;
    useIde.setState({ target: "simulator" });
    if (!this.notifiedFallback) {
      this.notifiedFallback = true;
      this.console().info(`${docker.installed ? "Docker is not running" : "Docker is not installed"}: using the Simulator for now. Start Docker and pick "Local node" to use a real rusty-kaspad.`);
    }
  }

  async refreshNode(quiet = false): Promise<NodeStatus | null> {
    const env = useEnv.getState();
    await this.refreshDocker();
    try {
      // `localnet status` knows the Toccata profile: identity verification, miner, DAA, server version.
      // `node status` is the generic Docker view; parseNodeStatus understands both shapes.
      const run = await this.console().runHardkas(["localnet", "status", "--json"], { quiet });
      const raw = run.result as Record<string, unknown> | null;
      if (!raw) throw new Error("localnet status returned no JSON");
      const node = parseNodeStatus(raw);
      env.setNode(node);
      env.setError(null);
      this.emit("nodeChanged", node);
      return node;
    } catch (e) {
      env.setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  // ---- node operations: every one shows its steps (store.nodeOp) so nobody stares at stale balances ----

  private stepStopNode = (): OpStep => ({ label: "Stopping the node and its miner", run: async () => this.runCli(["localnet", "stop", "--toccata", "--json"], "Could not stop the node") });
  private stepStartNode = (): OpStep => ({ label: "Starting rusty-kaspad (Docker)", run: async () => this.runCli(["localnet", "start", "--toccata", "--json"], "Could not start the node") });
  private stepWaitReady = (): OpStep => ({ label: "Waiting for the node to answer on RPC", run: async (note) => this.waitUntilReady(note) });
  private stepLoadAccounts = (): OpStep => ({
    label: "Loading the dev accounts and their balances",
    run: async () => {
      await this.refreshAccounts();
    }
  });
  private stepFundDevAccounts = (): OpStep => ({
    label: "Seeding dev accounts (100 KAS each) from localnet Treasury",
    run: async (note) => {
      await this.fundAll("100", note, { onlyEmpty: true, target: "localnet" });
    }
  });

  /** `localnet start --toccata` starts (or adopts) rusty-kaspad AND creates the dev accounts alice…erin. */
  async startNode(): Promise<void> {
    await this.runOp(
      "start",
      "Starting the local node",
      [this.stepStartNode(), this.stepWaitReady(), this.stepLoadAccounts(), this.stepFundDevAccounts()],
      "The node is ready and all dev accounts have confirmed balances."
    );
  }

  /** `localnet stop` stops the node and its CPU miner (plain `node stop` would leave the miner running). */
  async stopNode(): Promise<void> {
    await this.runOp("stop", "Stopping the local node", [this.stepStopNode()], "The node is stopped. Transactions on the Local node will fail until it is started.");
  }

  /**
   * Gives this project its dev accounts on a node that is already running. HardKas writes the keystores of
   * alice…erin into the project on `localnet start`; on a running node that command adopts it (the identity is
   * checked, nothing is restarted, nothing is funded) and writes them. Funding stays its own step.
   */
  async connectProject(): Promise<void> {
    await this.runOp(
      "connect",
      "Connecting this project to the local node",
      [
        { label: "Creating this project's dev accounts (the node keeps running)", run: async () => this.runCli(["localnet", "start", "--toccata", "--json"], "Could not create the dev accounts") },
        this.stepLoadAccounts()
      ],
      "This project has its dev accounts alice…erin. The node was not restarted."
    );
  }

  private connectTried = new Set<string>();

  /**
   * A project opened while the local node runs (another project started it) never went through "Start node", so it
   * has no dev accounts: every balance shows, and the first deploy or payment fails with "no locally available key".
   * Connect it once, by itself, as soon as that is seen. A failure stays in the Servers view and the guide's node
   * step, which offer the same action; it is not retried behind the user's back.
   */
  private async maybeConnectProject(): Promise<void> {
    const env = useEnv.getState();
    const ide = useIde.getState();
    const root = ide.workspace?.root;
    if (!root || ide.workspace?.trusted === false || ide.target !== "localnet") return;
    if (!env.devKeysMissing || !env.node?.rpcReady || env.nodeBusy !== null || env.nodeOp?.state === "running") return;
    if (this.connectTried.has(root)) return;
    this.connectTried.add(root);
    this.console().info("The local node is already running and this project has no dev accounts yet: creating them (`hardkas localnet start` adopts the running node, it does not restart it).");
    await this.connectProject().catch(() => undefined);
  }

  async restartNode(): Promise<void> {
    await this.runOp(
      "restart",
      "Restarting the local node",
      [this.stepStopNode(), this.stepStartNode(), this.stepWaitReady(), this.stepLoadAccounts(), this.stepFundDevAccounts()],
      "The node is back and all dev accounts have confirmed balances."
    );
  }

  /**
   * Wipes the local chain and starts over: stop node + miner, `localnet reset --yes` (removes all local chain
   * data), `localnet start --toccata` (fresh node, dev accounts recreated), and funds all dev accounts so
   * none remain at 0 KAS. Callers must have asked the user to confirm: this is destructive. The server moves the
   * account keys (accounts.real.json, dev-accounts) to .hardkas/backups/reset-<time>/ instead of deleting them, and
   * leaves the containers to HardKas (`localnet stop`, `localnet reset`).
   */
  async resetNode(): Promise<void> {
    await this.runOp(
      "reset",
      "Resetting the local node from scratch",
      [
        this.stepStopNode(),
        {
          label: "Wiping all local chain data",
          run: async () => {
            const saved = await api.node.reset();
            // Say where the keys went every time, also when the CLI step after it fails.
            const where = saved.backupDir
              ? ` Dev keystores were moved to ${saved.backupDir}${saved.copied.length ? "; accounts.real.json stays in place and a copy is there too" : ""}.`
              : "";
            if (where) useIde.getState().setStatus(`Local chain reset.${where}`);
            await this.wipeLocalChain(where);
          }
        },
        { ...this.stepStartNode(), label: "Starting a fresh node" },
        this.stepWaitReady(),
        { ...this.stepLoadAccounts(), label: "Recreating and loading the dev accounts" },
        this.stepFundDevAccounts()
      ],
      "Fresh chain ready. All dev accounts are funded and confirmed."
    );
  }

  /**
   * `localnet reset --yes` (HardKas after 0.13.0-rc.3: stops the node and its miner, removes this workspace's
   * chain data, keeps keys and records, refuses a running node whose chain is another workspace's). On an older
   * CLI, where `localnet` has no reset, the now deprecated `node reset --yes` does the same wipe.
   */
  private async wipeLocalChain(where: string): Promise<void> {
    const run = await this.console().runHardkas(["localnet", "reset", "--yes", "--json"]);
    if (run.status === "succeeded") return;
    if (isUnsupportedCliFeature(run, "reset")) {
      this.console().info("This HardKas CLI has no `localnet reset`; using the older `node reset`.");
      await this.runCli(["node", "reset", "--yes"], `node reset failed: the local chain was not wiped.${where}`);
      return;
    }
    throw new Error(`${extractCliError(run.result, run.stderr) ?? `localnet reset failed (exit ${run.exitCode})`}: the local chain was not wiped.${where}`);
  }

  /** Runs a hardkas command through the console and throws with `failure` when it does not succeed. */
  private async runCli(args: string[], failure: string): Promise<void> {
    const run = await this.console().runHardkas(args);
    if (run.status === "succeeded") return;
    // The CLI's own error line (Docker down, port taken…) says far more than the exit code; the banner reads it.
    const detail = extractCliError(run.result, run.stderr);
    throw new Error(detail ? `${failure}: ${detail}` : `${failure} (exit ${run.exitCode}). See the Console for details.`);
  }

  /** Polls `localnet status` until the node answers RPC (up to ~2 minutes: first start pulls the image and mines). */
  private async waitUntilReady(note: (text: string) => void): Promise<void> {
    const deadline = Date.now() + 120_000;
    let tries = 0;
    for (;;) {
      const node = await this.refreshNode(true);
      if (node?.rpcReady) return;
      if (Date.now() > deadline) throw new Error("The node did not answer on RPC within 2 minutes. Check the Console and Docker.");
      tries += 1;
      note(`attempt ${tries}…`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  /** Executes the steps in order, publishing progress; the Accounts/Servers/Deploy views lock while it runs. */
  private async runOp(kind: NodeOp["kind"], title: string, steps: OpStep[], next: string): Promise<void> {
    const env = useEnv.getState();
    // One operation at a time; a second request (menu, palette) says so instead of doing nothing.
    if (env.nodeOp?.state === "running") {
      useIde.getState().setStatus(`${env.nodeOp.title} is still running: wait for it to finish.`);
      return;
    }
    env.setNodeBusy(kind);
    env.setNodeOp({ kind, title, steps: steps.map((s) => ({ label: s.label, status: "pending" })), state: "running", startedAt: Date.now() });
    let failed: string | null = null;
    for (let i = 0; i < steps.length; i++) {
      useEnv.getState().patchNodeOp(i, { status: "running" });
      try {
        await steps[i].run((detail) => useEnv.getState().patchNodeOp(i, { detail }));
        useEnv.getState().patchNodeOp(i, { status: "done", detail: undefined });
      } catch (e) {
        failed = e instanceof Error ? e.message : String(e);
        useEnv.getState().patchNodeOp(i, { status: "error", detail: failed });
        this.console().error(failed);
        break;
      }
    }
    env.setNodeBusy(null);
    await this.refreshNode(true); // the real state after the operation, whatever happened
    useEnv.getState().patchNodeOp(null, undefined, failed ? { state: "error", error: failed } : { state: "done", next });
    if (failed) {
      // The operation already failed and says why: a second failure reading the accounts must not hide it.
      await this.refreshAccounts().catch(() => undefined);
    } else {
      this.console().info(`${title}: done. ${next}`);
      // Success notices fade on their own; errors stay until dismissed.
      setTimeout(() => {
        const op = useEnv.getState().nodeOp;
        if (op && op.state === "done" && op.kind === kind) useEnv.getState().setNodeOp(null);
      }, 6000);
    }
  }

  private accountsSeq = 0;
  private accountsInFlight: { network: string; promise: Promise<AccountInfo[]> } | null = null;

  async refreshAccounts(): Promise<AccountInfo[]> {
    const network = networkForTarget(useIde.getState().target);
    if (this.accountsInFlight && this.accountsInFlight.network === network) {
      return this.accountsInFlight.promise;
    }
    const seq = ++this.accountsSeq;
    const promise = this.doRefreshAccounts(seq, network).finally(() => {
      if (this.accountsInFlight?.promise === promise) {
        this.accountsInFlight = null;
      }
      // After this read is over, never inside it: connecting reads the accounts again.
      void this.maybeConnectProject();
    });
    this.accountsInFlight = { network, promise };
    return promise;
  }

  private resolveSimnetAddress(name: string): string | undefined {
    if (name.startsWith("kaspasim:")) return name;
    const fromDev = this.devAddressByName.get(name);
    if (fromDev?.startsWith("kaspasim:")) return fromDev;
    const fromState = useEnv.getState().accounts.find((a) => a.name === name)?.address;
    return fromState?.startsWith("kaspasim:") ? fromState : undefined;
  }

  private async loadDevAccountAddresses(): Promise<Record<string, string>> {
    const fn = (api.devkeys as { addresses?: () => Promise<Record<string, string>> }).addresses;
    if (typeof fn !== "function") return {};
    const addrs = await fn().catch(() => ({} as Record<string, string>));
    for (const [k, v] of Object.entries(addrs)) {
      if (typeof v === "string" && v.startsWith("kaspasim:")) this.devAddressByName.set(k, v);
    }
    return addrs;
  }

  private async fetchBalanceOnce(
    targetId: string,
    network: string
  ): Promise<{ balance?: { balanceSompi: string; utxoCount: number; address?: string }; errorMsg?: string }> {
    const b = await this.console().runHardkas(["accounts", "balance", targetId, "--network", network, "--json"], { quiet: true });
    if (b.status === "succeeded") {
      const res = unwrapEnvelope(b.result) as { balanceSompi?: string | number; utxoCount?: number; address?: string } | null;
      if (res && res.balanceSompi !== undefined && res.balanceSompi !== null) {
        return {
          balance: {
            balanceSompi: String(res.balanceSompi),
            utxoCount: typeof res.utxoCount === "number" ? res.utxoCount : 0,
            address: typeof res.address === "string" && res.address ? res.address : undefined
          }
        };
      }
    }
    return { errorMsg: extractCliError(b.result, b.stderr) ?? undefined };
  }

  private async readAccountBalance(name: string, network: string): Promise<{ balanceSompi: string; utxoCount: number; address?: string } | null> {
    let simnetAddr = network === "simnet" ? this.resolveSimnetAddress(name) : undefined;
    const queryTarget = network === "simnet" && this.simnetBalanceByNameBroken && simnetAddr ? simnetAddr : name;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await this.fetchBalanceOnce(queryTarget, network);
        if (res.balance) return res.balance;
        // HardKas CLI <= 0.12.x passes synthetic "kaspa:sim_<name>" when queried by alias on --network simnet;
        // re-query directly with the real kaspasim: address from dev-accounts instead of failing/retrying by name.
        if (network === "simnet" && queryTarget === name && res.errorMsg && /address prefix is missing/i.test(res.errorMsg)) {
          this.simnetBalanceByNameBroken = true;
          if (!simnetAddr) {
            await this.loadDevAccountAddresses();
            simnetAddr = this.resolveSimnetAddress(name);
          }
          if (simnetAddr) {
            const byAddr = await this.fetchBalanceOnce(simnetAddr, network);
            if (byAddr.balance) return byAddr.balance;
          }
          return null;
        }
      } catch {
        // transient RPC or subprocess error; retry once
      }
      if (attempt === 0) await sleep(400);
    }
    return null;
  }

  private async doRefreshAccounts(seq: number, network: string): Promise<AccountInfo[]> {
    const env = useEnv.getState();
    env.setAccountsBusy(true);
    try {
      const [run, devKeysOnDisk, devAddresses] = await Promise.all([
        this.console().runHardkas(["accounts", "list", "--json"], { quiet: true }),
        api.devkeys.list().catch(() => null),
        this.loadDevAccountAddresses()
      ]);
      if (seq !== this.accountsSeq) return useEnv.getState().accounts;
      const devKeySet = new Set(devKeysOnDisk ?? []);
      const prevByName = new Map(useEnv.getState().accounts.map((a) => [a.name, a]));
      const list = Array.isArray(run.result) ? (run.result as Array<{ name: string; kind: string; address: string }>) : [];
      // On the local node a dev account signs with the keystore HardKas wrote into this project. Known only when the
      // server answered which keystores exist: no answer is not "none".
      env.setDevKeysMissing(devKeysMissing(network, list.map((a) => a.name), devKeysOnDisk));
      const accounts: AccountInfo[] = list.map((a) => {
        const prev = prevByName.get(a.name);
        const sameNet = prev?.balanceNetwork === network;
        const simnetFromStore = network === "simnet" ? devAddresses[a.name] ?? this.devAddressByName.get(a.name) : undefined;
        const resolvedAddr =
          sameNet && prev?.address && (network !== "simnet" || prev.address.startsWith("kaspasim:"))
            ? prev.address
            : network === "simnet" && !a.address.startsWith("kaspasim:") && simnetFromStore
              ? simnetFromStore
              : a.address;
        const canExport = canExportSimnetKey(a.name, resolvedAddr, network, devKeySet.has(a.name));
        const isRealLocalKey = network === "simnet" && (canExport || resolvedAddr.startsWith("kaspasim:"));
        return {
          name: a.name,
          kind: isRealLocalKey ? "kaspa" : a.kind,
          address: resolvedAddr,
          balanceSompi: sameNet ? (prev?.balanceSompi ?? null) : null,
          utxoCount: sameNet ? (prev?.utxoCount ?? null) : null,
          balanceNetwork: network,
          hasPlainKey: canExport,
          keystore: canExport ? "dev-keystore" : isRealLocalKey ? "encrypted" : a.kind === "synthetic" ? "encrypted" : "unknown"
        };
      });
      env.setAccounts(accounts);
      this.emit("accountsChanged", accounts);
      await Promise.all(
        accounts.map(async (a) => {
          const bal = await this.readAccountBalance(a.name, network);
          if (seq !== this.accountsSeq) return;
          if (bal) {
            const addr = bal.address ?? a.address;
            const nonSimnet = isNonSimnetAddress(addr);
            const canExportNow = canExportSimnetKey(a.name, addr, network, devKeySet.has(a.name));
            const isRealLocalKey = network === "simnet" && (canExportNow || addr.startsWith("kaspasim:"));
            env.patchAccount(a.name, {
              balanceSompi: bal.balanceSompi,
              utxoCount: bal.utxoCount,
              balanceNetwork: network,
              address: addr,
              ...(isRealLocalKey ? { kind: "kaspa" } : {}),
              ...(devKeySet.has(a.name) ? {} : canExportNow ? { hasPlainKey: true, keystore: "dev-keystore" } : nonSimnet ? { hasPlainKey: false, keystore: "encrypted" } : {})
            });
          } else {
            const prev = prevByName.get(a.name);
            const fallbackBal = prev?.balanceNetwork === network && prev.balanceSompi !== null ? prev.balanceSompi : "0";
            const fallbackUtxos = prev?.balanceNetwork === network && prev.utxoCount !== null ? prev.utxoCount : 0;
            env.patchAccount(a.name, { balanceSompi: fallbackBal, utxoCount: fallbackUtxos, balanceNetwork: network });
          }
        })
      );
      return useEnv.getState().accounts;
    } catch (e) {
      // An untrusted folder runs no CLI, so it has no accounts to list yet: that is a state, not an error. The trust
      // banner says what to do, and trusting the folder refreshes the accounts.
      if (e instanceof IdeApiError && e.code === "UNTRUSTED_WORKSPACE") {
        if (seq === this.accountsSeq) {
          env.setAccounts([]);
          env.setDevKeysMissing(false);
        }
        return [];
      }
      throw e;
    } finally {
      if (seq === this.accountsSeq) {
        env.setAccountsBusy(false);
        env.touch();
      }
    }
  }

  async createAccount(name: string): Promise<void> {
    if (!/^[a-z][a-z0-9_-]{0,31}$/i.test(name)) throw new Error("Account name: letters, digits, dash or underscore, starting with a letter");
    const run = await this.console().runHardkas(["localnet", "account", "create", name, "--json"]);
    // A failed CLI call resolves (status "failed"): without this check the panel said "created" for nothing.
    if (run.status !== "succeeded") {
      throw new Error(`Could not create account ${name}: ${extractCliError(run.result, run.stderr) ?? `hardkas exited with code ${run.exitCode}`}`);
    }
    await this.refreshAccounts();
  }

  /**
   * Funding depends on the environment:
   *   Simulator  → `simulator fund` (HardKas' in-memory faucet)
   *   Local node → `localnet fund --profile toccata-v2` (mines real simnet blocks to the account)
   *   Testnet    → no faucet from the IDE
   */
  /** Polls `accounts balance` until `name` shows strictly more than `minExclusiveSompi` on `network`. */
  private async waitForConfirmedBalance(
    name: string,
    network: string,
    minExclusiveSompi = 0n,
    timeoutMs = 25_000,
    note?: (text: string) => void
  ): Promise<{ balanceSompi: string; utxoCount: number }> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const bal = await this.readAccountBalance(name, network);
      if (bal && parseSompi(bal.balanceSompi) > minExclusiveSompi) {
        if (network === networkForTarget(useIde.getState().target)) {
          useEnv.getState().patchAccount(name, {
            balanceSompi: bal.balanceSompi,
            utxoCount: bal.utxoCount,
            balanceNetwork: network,
            ...(bal.address ? { address: bal.address } : {}),
            ...(network === "simnet" && bal.address?.startsWith("kaspasim:") ? { kind: "kaspa" } : {})
          });
        }
        return { balanceSompi: bal.balanceSompi, utxoCount: bal.utxoCount };
      }
      if (Date.now() >= deadline) {
        const seen = bal ? `${bal.balanceSompi} sompi` : "unreachable";
        throw new Error(`Account "${name}" did not confirm funds on ${network} (balance: ${seen}).`);
      }
      note?.(`confirming ${name} balance on ${network}…`);
      await sleep(1500);
    }
  }

  private async listBalancesForNetwork(network: string): Promise<Array<{ name: string; balanceSompi: string }>> {
    if (network === networkForTarget(useIde.getState().target)) {
      const accounts = await this.refreshAccounts();
      return accounts.map((a) => ({ name: a.name, balanceSompi: a.balanceSompi ?? "0" }));
    }
    const [run] = await Promise.all([
      this.console().runHardkas(["accounts", "list", "--json"], { quiet: true }),
      ...(network === "simnet" && this.devAddressByName.size === 0 ? [this.loadDevAccountAddresses()] : [])
    ]);
    const list = Array.isArray(run.result) ? (run.result as Array<{ name: string }>) : [];
    return Promise.all(
      list.map(async (a) => {
        const bal = await this.readAccountBalance(a.name, network);
        return { name: a.name, balanceSompi: bal?.balanceSompi ?? "0" };
      })
    );
  }

  private async runLocalnetFund(name: string, amountKas: string, note?: (text: string) => void): Promise<RunResult> {
    const buildArgs = (withTreasury: boolean) => [
      "localnet",
      "fund",
      name,
      ...(withTreasury ? ["--treasury"] : []),
      "--amount",
      amountKas,
      "--profile",
      "toccata-v2",
      "--stop-miner",
      "--json"
    ];
    let run = await this.console().runHardkas(buildArgs(this.treasurySupported !== false));
    if (this.treasurySupported !== false && run.status !== "succeeded" && isUnsupportedCliFeature(run, "--treasury")) {
      this.treasurySupported = false;
      note?.(`CLI lacks --treasury; mining localnet block directly for ${name}…`);
      run = await this.console().runHardkas(buildArgs(false));
    }
    return run;
  }

  async fund(name: string, amountKas: string, opts?: { refreshAfter?: boolean; target?: ExecutionTarget; note?: (text: string) => void }): Promise<void> {
    const target = opts?.target ?? useIde.getState().target;
    if (target === "rpc") {
      throw new Error("No faucet for the public testnet from the IDE; use a testnet faucet and send to the address.");
    }
    const network = networkForTarget(target);
    const before = await this.readAccountBalance(name, network);
    const beforeSompi = parseSompi(before?.balanceSompi);

    if (target === "localnet") {
      let run = await this.runLocalnetFund(name, amountKas, opts?.note);
      if (run.status !== "succeeded") {
        throw new Error(extractCliError(run.result, run.stderr) ?? `Funding ${name} failed (exit ${run.exitCode}). See the Console for details.`);
      }
      let payload = unwrapEnvelope(run.result);
      let after = (payload?.after ?? null) as { matureBalanceSompi?: string | number } | null;
      const cmdBefore = (payload?.before ?? null) as { matureBalanceSompi?: string | number } | null;
      if (payload?.status === "TOCCATA_FUNDING_PENDING_MATURITY" || parseSompi(after?.matureBalanceSompi) <= parseSompi(cmdBefore?.matureBalanceSompi)) {
        opts?.note?.(`waiting for Treasury funding settlement on ${name}…`);
        run = await this.runLocalnetFund(name, amountKas, opts?.note);
        if (run.status !== "succeeded") {
          throw new Error(extractCliError(run.result, run.stderr) ?? `Funding retry for ${name} failed (exit ${run.exitCode}).`);
        }
        payload = unwrapEnvelope(run.result);
        after = (payload?.after ?? null) as { matureBalanceSompi?: string | number } | null;
        if (payload?.status === "TOCCATA_FUNDING_PENDING_MATURITY" && parseSompi(after?.matureBalanceSompi) === 0n) {
          throw new Error(`Funding ${name} is still pending maturity on localnet. Try Mine blocks now, in Servers.`);
        }
      }
      await this.waitForConfirmedBalance(name, network, beforeSompi, 30_000, opts?.note);
    } else {
      // `simulator fund` is the stable replacement for the deprecated `accounts fund`.
      const run = await this.console().runHardkas(["simulator", "fund", name, "--amount", amountKas, "--json"]);
      if (run.status !== "succeeded") {
        throw new Error(extractCliError(run.result, run.stderr) ?? `Simulator funding for ${name} failed (exit ${run.exitCode}).`);
      }
      await this.waitForConfirmedBalance(name, network, beforeSompi, 10_000, opts?.note);
    }
    if (opts?.refreshAfter !== false) await this.refreshAccounts();
  }

  /**
   * Funds accounts on the target network (`localnet seed` 1 -> N Treasury transfer on Docker simnet,
   * falling back to individual `localnet fund` calls on older CLIs, or `simulator fund` in-memory)
   * and verifies every account has confirmed spendable balance > 0 KAS.
   */
  async fundAll(
    amountKas = "100",
    note?: (text: string) => void,
    opts?: { onlyEmpty?: boolean; target?: ExecutionTarget }
  ): Promise<void> {
    const target = opts?.target ?? useIde.getState().target;
    if (target === "rpc") {
      throw new Error("No faucet for the public testnet from the IDE; use a testnet faucet and send to the address.");
    }
    const network = networkForTarget(target);
    const current = await this.listBalancesForNetwork(network);
    if (current.length === 0) throw new Error("No accounts found in the workspace.");

    const empty = current.filter((a) => parseSompi(a.balanceSompi) <= 0n);
    if (opts?.onlyEmpty && empty.length === 0) {
      note?.("all dev accounts already funded");
      return;
    }
    const list = opts?.onlyEmpty ? empty : empty.length > 0 ? empty : current;

    let seededBatch = false;
    if (target === "localnet" && this.seedSupported !== false) {
      note?.(`seeding ${list.map((a) => a.name).join(", ")} (${amountKas} KAS each) from Treasury…`);
      const args = ["localnet", "seed", "--amount", amountKas, "--profile", "toccata-v2", "--stop-miner", "--json"];
      if (opts?.onlyEmpty || empty.length > 0) {
        args.push("--only-empty");
      } else {
        args.push("--accounts", list.map((a) => a.name).join(","));
      }
      const run = await this.console().runHardkas(args);
      if (run.status === "succeeded") {
        seededBatch = true;
      } else if (isUnsupportedCliFeature(run, "seed")) {
        this.seedSupported = false;
        note?.("CLI lacks batched localnet seed; funding accounts individually…");
      } else {
        throw new Error(extractCliError(run.result, run.stderr) ?? `Seeding localnet accounts failed (exit ${run.exitCode}). See the Console for details.`);
      }
    }

    if (!seededBatch) {
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        note?.(`funding ${a.name} (${i + 1}/${list.length})…`);
        await this.fund(a.name, amountKas, { refreshAfter: false, target, note });
      }
    }

    note?.("verifying confirmed balances for all accounts…");
    const verified = await this.listBalancesForNetwork(network);
    const missing = verified.filter((a) => parseSompi(a.balanceSompi) <= 0n);
    for (const m of missing) {
      note?.(`confirming funds for ${m.name}…`);
      try {
        await this.waitForConfirmedBalance(m.name, network, 0n, 15_000, note);
      } catch {
        note?.(`retrying funding for ${m.name}…`);
        await this.fund(m.name, amountKas, { refreshAfter: false, target, note });
      }
    }

    const finalBalances = await this.listBalancesForNetwork(network);
    const stillZero = finalBalances.filter((a) => parseSompi(a.balanceSompi) <= 0n);
    if (stillZero.length > 0) {
      throw new Error(`Could not confirm funds on ${network} for: ${stillZero.map((a) => a.name).join(", ")}.`);
    }
  }

  // ---- blocks: nothing confirms on simnet unless the CPU miner runs, and a miner running flat out floods the node ----

  /** Starts the existing miner container; it mines to whichever account HardKas last funded. */
  async startMiner(): Promise<void> {
    await this.minerOp("start", async () => {
      await api.node.miner("start");
    });
  }

  /** Stops the miner so the node can catch up ("route is full" in its log means it was falling behind). */
  async stopMiner(): Promise<void> {
    await this.minerOp("stop", async () => {
      await api.node.miner("stop");
    });
  }

  /**
   * Mines a short burst: `localnet fund <account> --amount 1 --stop-miner` runs the miner until one more mature
   * KAS reaches the account, then stops it (without --stop-miner the CLI has been seen leaving it running).
   * Enough blocks for pending transactions to confirm, without flooding the node.
   */
  async mineBurst(account: string): Promise<void> {
    await this.minerOp("burst", async () => {
      const run = await this.runLocalnetFund(account, "1");
      if (run.status !== "succeeded") {
        throw new Error(extractCliError(run.result, run.stderr) ?? `Mining burst failed (exit ${run.exitCode}). See the Console for details.`);
      }
      await this.refreshAccounts();
    });
  }

  /**
   * Auto-mining: a command that sends to the local node and waits for a block (`--wait`, or `tx send`) gets its
   * blocks without anyone pressing a button. One burst (`localnet fund --amount 1 --stop-miner`) at a time; it
   * stops by itself, so the node is never flooded. Off with the switch in the Local node card.
   */
  private maybeAutoMine(job: { args?: string[] }): void {
    const args = job.args ?? [];
    const env = useEnv.getState();
    if (!env.autoMine || useIde.getState().target !== "localnet" || !env.node?.rpcReady) return;
    if (env.minerBusy || env.nodeBusy || env.node.miner?.running) return;
    const sends = args.includes("--wait") || (args[0] === "tx" && args[1] === "send");
    if (!sends || args[0] === "localnet") return;
    const account = env.accounts[0]?.name ?? "alice";
    this.console().info(`Auto-mining: hardkas ${args.slice(0, 2).join(" ")} waits for a block, so bursts are mined to ${account} while it waits.`);
    const jobId = (job as { id?: string }).id;
    if (jobId) this.autoMineJobs.add(jobId);
    void this.autoMineWhileWaiting(jobId, account);
  }

  /**
   * A local simnet node with no peers says it is not synced once a few minutes pass without a block, and then
   * refuses every command that needs the chain state (NODE_NOT_SYNCED; seen live on an escrow fund and a plan after
   * a pause). With auto-mining on, a burst is mined so the next try works. The command is not re-run: the person
   * runs it again, so nothing is ever sent twice.
   */
  private maybeMineForSync(r: { result?: unknown; stderr?: string; job?: { args?: string[] } }): void {
    const args = r.job?.args ?? [];
    if (args[0] === "localnet") return;
    const env = useEnv.getState();
    if (!env.autoMine || useIde.getState().target !== "localnet" || env.minerBusy || env.nodeBusy || env.node?.miner?.running) return;
    let text = r.stderr ?? "";
    try {
      text += JSON.stringify(r.result ?? "");
    } catch {
      // an unprintable result only means no match
    }
    if (!text.includes("NODE_NOT_SYNCED")) return;
    const account = env.accounts[0]?.name ?? "alice";
    this.console().info(`The local node had no recent block, so it said it is not synced. Mining a burst to ${account} now; run the command again when it ends.`);
    void this.mineBurst(account).catch(() => undefined);
  }

  /** Jobs that wait for a block and are still running; jobFinished takes them out. */
  private readonly autoMineJobs = new Set<string>();

  /**
   * The first burst usually ends before the command has planned, signed and sent its transaction (seen live: an
   * escrow fund --wait sat its whole 120 s with no new block). So bursts go on, one at a time with a pause between
   * them, while the command still waits; bounded, so a stuck command never keeps the miner going.
   */
  private async autoMineWhileWaiting(jobId: string | undefined, account: string): Promise<void> {
    const MAX_BURSTS = 8;
    for (let i = 0; i < MAX_BURSTS; i++) {
      try {
        await this.mineBurst(account);
      } catch {
        return; // the failure is in the store and the Console
      }
      if (!jobId) return;
      await new Promise((r) => setTimeout(r, 3_000));
      if (!this.autoMineJobs.has(jobId)) return;
      const env = useEnv.getState();
      if (!env.autoMine || useIde.getState().target !== "localnet" || env.nodeBusy || env.node?.miner?.running) {
        this.autoMineJobs.delete(jobId);
        return;
      }
    }
    if (jobId) this.autoMineJobs.delete(jobId);
  }

  private async minerOp(kind: "start" | "stop" | "burst", run: () => Promise<void>): Promise<void> {
    const env = useEnv.getState();
    if (env.minerBusy) return;
    env.setMinerBusy(kind);
    env.setError(null);
    let failed: string | null = null;
    try {
      await run();
    } catch (e) {
      failed = e instanceof Error ? e.message : String(e);
      this.console().error(failed);
      throw new Error(failed);
    } finally {
      useEnv.getState().setMinerBusy(null);
      // refreshNode clears the error on success, so the miner's failure is set afterwards to stay visible.
      const node = await this.refreshNode(true);
      if (failed) useEnv.getState().setError(failed);
      this.emit("minerChanged", node?.miner ?? null);
    }
  }

  /**
   * Copies the raw hex private key to the clipboard without rendering it.
   * Works for both accounts.real.json and HardKas dev keystores (.hardkas/dev-accounts).
   * Format is raw 64 hex characters, directly importable into KasWare.
   */
  async copyPrivateKey(name: string): Promise<boolean> {
    const key = await this.getPrivateKey(name);
    if (!key) return false;
    await copyText(key);
    this.console().info(`Private key of ${name} copied to clipboard (raw hex, KasWare compatible).`);
    return true;
  }

  /** Returns the raw hex private key so the Accounts view can reveal it for KasWare; null if not exportable. */
  async getPrivateKey(name: string): Promise<string | null> {
    try {
      const dev = await api.devkeys.reveal(name);
      return dev.privateKey;
    } catch {
      return null;
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function parseSompi(value: string | number | null | undefined): bigint {
  if (value === null || value === undefined || value === "") return 0n;
  try {
    return BigInt(value);
  } catch {
    return 0n;
  }
}

function unwrapEnvelope(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (obj.result && typeof obj.result === "object") return obj.result as Record<string, unknown>;
  return obj;
}

function extractCliError(raw: unknown, stderr?: string): string | null {
  if (raw && typeof raw === "object") {
    const obj = raw as { error?: { message?: unknown } | string; message?: unknown };
    if (typeof obj.error === "string" && obj.error) return obj.error;
    if (obj.error && typeof obj.error === "object" && typeof obj.error.message === "string") return obj.error.message;
    if (typeof obj.message === "string" && obj.message) return obj.message;
  }
  if (typeof stderr === "string" && stderr.trim()) {
    const lines = stderr
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const errLine = lines.find((l) => /^error:/i.test(l)) ?? lines[0];
    if (errLine) return errLine.slice(0, 240);
  }
  return null;
}

function isUnsupportedCliFeature(run: Pick<RunResult, "result" | "stderr">, feature: string): boolean {
  const escaped = feature.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`unknown (?:command|option)\\s+['"]?${escaped}['"]?`, "i");
  const text = `${extractCliError(run.result, run.stderr) ?? ""}\n${run.stderr ?? ""}`;
  return pattern.test(text);
}

const CANONICAL_SIMNET_ALIASES = new Set(["alice", "bob", "carol", "dave", "erin"]);

/**
 * True when the local node's dev accounts are listed but this project has no keystore for some of them.
 * `onDisk` is what the server found in the project (`.hardkas/dev-accounts`, simnet entries of accounts.real.json),
 * or null when it could not say: then nothing is claimed.
 */
export function devKeysMissing(network: string, listed: string[], onDisk: string[] | null): boolean {
  if (network !== "simnet" || onDisk === null) return false;
  const have = new Set(onDisk);
  return listed.some((name) => CANONICAL_SIMNET_ALIASES.has(name) && !have.has(name));
}

export function isNonSimnetAddress(address: string): boolean {
  return Boolean(address) && !address.startsWith("kaspasim:") && !address.startsWith("kaspa:sim_");
}

/** True when an account on simnet has an exportable dev key (listed on disk or one of the 5 canonical simnet aliases). */
export function canExportSimnetKey(name: string, address: string, network: string, inDevKeySet: boolean): boolean {
  if (inDevKeySet) return true;
  return network === "simnet" && CANONICAL_SIMNET_ALIASES.has(name) && !isNonSimnetAddress(address);
}

/** One stage of a node operation: `run` may report short progress notes through `note`. */
interface OpStep {
  label: string;
  run: (note: (text: string) => void) => Promise<void>;
}

/** Reads `hardkas localnet status --json` (either of its two shapes) into the IDE's NodeStatus. */
export function parseNodeStatus(raw: Record<string, unknown>): NodeStatus {
  const container = (raw.container ?? {}) as Record<string, unknown>;
  const rpc = (raw.rpc ?? {}) as Record<string, unknown>;
  const node = (raw.node ?? {}) as Record<string, unknown>;
  const identity = (raw.identity ?? {}) as Record<string, unknown>;
  const observed = (identity.observed ?? {}) as Record<string, unknown>;
  const server = (observed.server ?? {}) as Record<string, unknown>;
  const expected = (identity.expected ?? {}) as Record<string, unknown>;
  const miner = (raw.miner ?? {}) as Record<string, unknown>;

  // `localnet status` has two shapes: a full one (container/rpc/ports) and, when the node answers, a short
  // one where `node.ready` is true and there is no `running` flag. A node that answers RPC is running,
  // unless the CLI also saw that the container is not: then something else holds the port (seen with a
  // test suite's mock node on 18210) and the answers are not the HardKas node's.
  const observedContainer = (observed.container ?? {}) as Record<string, unknown>;
  const containerRunning = (container.running ?? observedContainer.running) as boolean | undefined;
  const rpcAnswers = Boolean(rpc.ready ?? node.rpcReady ?? node.ready);
  const foreign = rpcAnswers && containerRunning === false;
  const rpcReady = rpcAnswers && !foreign;
  const running = rpcReady || Boolean(containerRunning ?? node.running);
  const rpcUrlSeen = (rpc.url as string | undefined) ?? (node.rpcUrl as string | undefined) ?? "ws://127.0.0.1:18210";
  const containerSeen = (container.name as string | undefined) ?? (observedContainer.name as string | undefined) ?? (expected.containerName as string | undefined) ?? "the node container";

  const rpcTransports = (rpc.transports ?? {}) as Record<string, { port?: number; ready?: boolean }>;
  const nodeTransports = (node.transports ?? {}) as Record<string, { port?: number; ready?: boolean }>;
  const transports = Object.keys(rpcTransports).length > 0 ? rpcTransports : nodeTransports;

  const nodePorts = (node.ports ?? {}) as Record<string, number | undefined>;
  const ports: NodeStatus["ports"] = {
    rpc: rpcTransports.grpc?.port ?? nodePorts.rpc,
    borshRpc: rpcTransports.borsh?.port ?? nodePorts.borshRpc,
    jsonRpc: rpcTransports.json?.port ?? nodePorts.jsonRpc
  };

  return {
    profile: String(raw.profile ?? "toccata-v2"),
    status: foreign ? "FOREIGN RPC" : String(raw.status ?? (rpcReady ? "READY" : running ? "STARTING" : "STOPPED")),
    running,
    rpcReady,
    containerName: (container.name as string | undefined) ?? (observedContainer.name as string | undefined) ?? (node.containerName as string | undefined) ?? (expected.containerName as string | undefined),
    image: (container.image as string | undefined) ?? (node.image as string | undefined) ?? (expected.image as string | undefined),
    network: (node.network as string | undefined) ?? (node.networkId as string | undefined) ?? (expected.network as string | undefined) ?? "simnet",
    rpcUrl: (rpc.url as string | undefined) ?? (node.rpcUrl as string | undefined),
    ports,
    serverVersion: (server.serverVersion as string | undefined) ?? (node.serverVersion as string | undefined) ?? (expected.serverVersion as string | undefined),
    isSynced: (server.isSynced as boolean | undefined) ?? (node.isSynced as boolean | undefined),
    virtualDaaScore: (server.virtualDaaScore as string | undefined) ?? (node.virtualDaaScore as string | undefined),
    // `miner.exists === false` means no container at all (HardKas creates it on the first fund).
    miner: miner && typeof miner.running === "boolean" && miner.exists !== false ? { running: Boolean(miner.running), status: String(miner.status ?? "") } : undefined,
    lastError: foreign
      ? `Something answers on ${rpcUrlSeen}, but ${containerSeen} is not running: another process holds the port, and its answers are not this node's. Stop it, then start the node.`
      : ((rpc.lastError as string | null | undefined) ?? (node.lastError as string | null | undefined) ?? null),
    checkedAt: identity.checkedAt as string | undefined,
    raw: { ...raw, transports }
  };
}
