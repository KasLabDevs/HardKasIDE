import type { HistoryItem } from "@/store/history";

/**
 * Payments of the Run history, read from the records HardKAS writes under `.hardkas/artifacts/receipts`:
 *
 *   hardkas.txReceipt        the Simulator's receipt. Who paid whom, the amount, the fee and the change are in it.
 *   hardkas.txSubmission.v1  what a node answered to `tx send`: the transaction id, the fee and the plan it was signed
 *                            from. Who paid whom, and how much, is only in that plan.
 *
 * The plan is in one of two places, depending on what made it. The SDK (and the commands built on it) writes
 * `plans/txPlan-<content hash>.json`. `hardkas tx plan`, which the Payments form runs, writes
 * `<timestamp>-plan-<first 16 characters of the hash>.plan.json` next to those folders. Read from the records of
 * HardKAS 0.12.0-rc.29, 0.13.0-rc.3 and 1.0.0.
 */

export const ARTIFACTS_DIR = ".hardkas/artifacts";
export const RECEIPTS_DIR = `${ARTIFACTS_DIR}/receipts`;

const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
const obj = (v: unknown): Record<string, unknown> | undefined => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/** What a plan says about a payment. */
export interface PlanFacts {
  from?: string;
  to?: string;
  amountSompi?: string;
}

export function planFacts(plan: unknown): PlanFacts {
  const p = obj(plan);
  return { from: str(obj(p?.from)?.address), to: str(obj(p?.to)?.address), amountSompi: str(p?.amountSompi) };
}

/** The content hash of the plan a node submission was signed from; undefined for any other record. */
export function submissionPlanId(record: unknown): string | undefined {
  const r = obj(record);
  if (!r || !String(r.schema ?? "").includes("txSubmission")) return undefined;
  return str(obj(r.fee)?.planArtifactId) ?? str(obj(r.lineage)?.rootArtifactId);
}

/** Where the SDK saves the plan with this content hash. */
export const sdkPlanPath = (planId: string): string => `${ARTIFACTS_DIR}/plans/txPlan-${planId}.json`;

/** `hardkas tx plan` names its file after the first 16 characters of the plan's content hash. */
export const cliPlanKey = (planId: string): string => planId.slice(0, 16).toLowerCase();

/**
 * The files `hardkas tx plan` wrote, by the plan id in their name. Planning the same payment twice writes two files
 * with the same content, so the first one listed stands for both.
 */
export function indexCliPlans(files: readonly string[]): Map<string, string> {
  const byKey = new Map<string, string>();
  for (const file of files) {
    const key = /-plan-([0-9a-f]{16})\.plan\.json$/i.exec(file)?.[1]?.toLowerCase();
    if (key && !byKey.has(key)) byKey.set(key, file);
  }
  return byKey;
}

/**
 * One row of the history for a payment record, or null when the file is not a payment. `plan` is what the plan of a
 * submission says (see `submissionPlanId`); a receipt needs none.
 */
export function paymentFromRecord(recordPath: string, record: unknown, plan?: PlanFacts | null): HistoryItem | null {
  const r = obj(record);
  if (!r) return null;
  const schema = String(r.schema ?? "");
  const submit = obj(r.submitResult);
  const txId = str(r.txId) ?? str(submit?.transactionId) ?? "";
  const common = { id: `tx:${txId || recordPath}`, kind: "transfer" as const, title: "Payment", txId, recordPath, networkId: str(r.networkId), mode: str(r.mode), group: "transfers" };

  if (schema.includes("txReceipt")) {
    return {
      ...common,
      at: str(r.createdAt) ?? "",
      status: str(r.status) ?? "unknown",
      from: str(obj(r.from)?.address),
      to: str(obj(r.to)?.address),
      amountSompi: str(r.amountSompi),
      feeSompi: str(r.feeSompi),
      changeSompi: str(r.changeSompi)
    };
  }
  if (schema.includes("txSubmission")) {
    const error = str(submit?.error);
    return {
      ...common,
      at: str(r.submittedAt) ?? str(r.createdAt) ?? "",
      status: submit ? (submit.accepted === true ? "accepted" : `rejected${error ? `: ${error}` : ""}`) : "unknown",
      from: plan?.from,
      to: plan?.to,
      amountSompi: plan?.amountSompi,
      feeSompi: str(obj(r.fee)?.feeSompi)
    };
  }
  return null;
}
