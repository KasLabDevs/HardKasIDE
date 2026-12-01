import { History as HistoryIcon } from "lucide-react";
import { api } from "@/api/client";
import { Plugin } from "@/engine/engine";
import { useHistory, type HistoryItem } from "@/store/history";
import { useIde } from "@/store/ide";
import { useSilver } from "@/store/silver";
import { ARTIFACTS_DIR, RECEIPTS_DIR, cliPlanKey, indexCliPlans, paymentFromRecord, planFacts, sdkPlanPath, submissionPlanId, type PlanFacts } from "@/utils/paymentRecords";
import { HistoryView } from "@/views/HistoryView";

/** The newest payment records read, the same number as the SilverScript records they are listed with (the server's own default is 20). */
const RECORD_LIMIT = 500;
/** `hardkas tx plan` writes a file per run, also for a plan it already made: list as many as the server allows. */
const CLI_PLAN_LIMIT = 2000;

/**
 * Run history: every payment, contract deploy and contract entry call of the project in one place,
 * with tabs per contract. It reads the artifacts HardKas already saves (receipts, submissions, plans and the
 * SilverScript deploy/spend records), so nothing is stored twice and it also shows what earlier sessions did.
 */
export class HistoryPlugin extends Plugin {
  view = HistoryView;
  private offs: Array<() => void> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Artifacts are content-addressed (immutable): parse each file once. */
  private cache = new Map<string, HistoryItem | null>();
  /** The plan files `hardkas tx plan` wrote, listed at most once per refresh and only when a submission needs one. */
  private cliPlans: Promise<Map<string, string>> | null = null;

  constructor() {
    super({
      name: "runHistory",
      displayName: "Run history",
      description: "Payments, deploys and contract calls with their balances",
      location: "mainPanel",
      icon: HistoryIcon,
      order: 40,
      methods: ["open", "refresh", "show"],
      events: ["updated"]
    });
  }

  onActivation(): void {
    const again = () => this.schedule(500);
    this.offs.push(
      this.on("deployRun", "transactionExecuted", again),
      this.on("silverContracts", "deploymentsChanged", again),
      this.on("silverContracts", "deployed", again),
      this.on("silverContracts", "spent", again)
    );
    void this.refresh();
  }

  onDeactivation(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const off of this.offs) off();
    this.offs = [];
    this.cache.clear();
  }

  open(): void {
    useIde.getState().openView(this.profile.name, "Run history");
    void this.refresh();
  }

  /** Opens the history on one tab ("transfers", or "contract:<deploy content hash>"). */
  show(tab: string): void {
    useHistory.getState().setTab(tab);
    this.open();
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), ms);
  }

  async refresh(): Promise<void> {
    const store = useHistory.getState();
    store.setLoading(true);
    this.cliPlans = null;
    try {
      const files = await api.fs.find(RECEIPTS_DIR, ".json", RECORD_LIMIT);
      const transfers = (await Promise.all(files.map((f) => this.readTransfer(f)))).filter((x): x is HistoryItem => x !== null);

      const { deployments, spends } = useSilver.getState();
      const addressOf = new Map(deployments.map((d) => [d.contentHash, d.address]));
      const contractItems: HistoryItem[] = [];
      for (const d of deployments) {
        contractItems.push({
          id: `deploy:${d.contentHash}`,
          kind: "deploy",
          at: d.createdAt ?? "",
          title: `Deploy ${d.contract}`,
          status: d.status,
          txId: d.txId,
          recordPath: d.recordPath,
          networkId: d.networkId,
          mode: "localnet",
          to: d.address,
          amountSompi: d.valueSompi,
          feeSompi: d.feeSompi,
          balanceAfterSompi: d.valueSompi,
          group: `contract:${d.contentHash}`
        });
      }
      for (const s of spends) {
        if (!s.deployContentHash) continue;
        contractItems.push({
          id: `spend:${s.txId}`,
          kind: "spend",
          at: s.createdAt ?? "",
          title: `${s.contract}.${s.entry}`,
          status: s.status,
          txId: s.txId,
          recordPath: s.recordPath,
          // An entry call spends the contract's own output: the coins come from the contract's address.
          from: addressOf.get(s.deployContentHash),
          to: s.to,
          amountSompi: s.outputSompi,
          feeSompi: s.feeSompi,
          // The contract holds a single output and a spend moves all of it.
          balanceAfterSompi: "0",
          group: `contract:${s.deployContentHash}`
        });
      }

      const items = [...transfers, ...contractItems].sort((a, b) => b.at.localeCompare(a.at));
      store.setItems(items);
      store.setError(null);
      this.emit("updated");
    } catch (e) {
      store.setError(e instanceof Error ? e.message : String(e));
    } finally {
      store.setLoading(false);
    }
  }

  private async readTransfer(path: string): Promise<HistoryItem | null> {
    if (this.cache.has(path)) return this.cache.get(path) ?? null;
    let item: HistoryItem | null = null;
    try {
      const record = JSON.parse(await api.fs.read(path)) as unknown;
      const planId = submissionPlanId(record);
      item = paymentFromRecord(path, record, planId ? await this.readPlan(planId) : null);
    } catch {
      item = null;
    }
    this.cache.set(path, item);
    return item;
  }

  /**
   * The plan a submission was signed from: who paid whom and how much. `hardkas tx plan` (the Payments form) and the
   * SDK save it under different names; the CLI's file is looked up in a listing, so a plan that is in neither place
   * costs one failed read, not one per kind.
   */
  private async readPlan(planId: string): Promise<PlanFacts | null> {
    const read = async (path: string) => planFacts(JSON.parse(await api.fs.read(path)));
    try {
      this.cliPlans ??= api.fs.find(ARTIFACTS_DIR, ".plan.json", CLI_PLAN_LIMIT).then(indexCliPlans, () => new Map<string, string>());
      const cliFile = (await this.cliPlans).get(cliPlanKey(planId));
      return await read(cliFile ?? sdkPlanPath(planId));
    } catch {
      return null;
    }
  }
}
