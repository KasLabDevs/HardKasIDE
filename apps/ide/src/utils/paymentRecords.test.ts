import { describe, expect, it } from "vitest";
import { cliPlanKey, indexCliPlans, paymentFromRecord, planFacts, sdkPlanPath, submissionPlanId } from "./paymentRecords";

// The fields the history reads, with the values of real records of the demo workspace: a Simulator receipt
// (HardKAS 1.0.0), a local node submission and its plan (0.13.0-rc.3; 1.0.0 writes the same fields), and the names
// `hardkas tx plan` gave its files (0.12.0-rc.29 and 1.0.0).
const ALICE = "kaspasim:qqlpk9rs7yag6eqj3lttzqd8vgvssz8l8fxlpdag4h7zx2rjjr8lkkerwkezn";
const SCRIPT = "kaspasim:ppdw2536rn7srhfs5t9pg9zms4a7ka5uxr97m0f3ls7cpej8kdl3vvmql7mq3";
const PLAN_ID = "695e56cf7f471b89c48355433623faf8deaf231974c26fddc47048b238289af4";
const TX_ID = "2c9ac725a6e057f03b0e33f18c1dcfdddd08379860839045a79491c3aa92c08b";

const receipt = {
  schema: "hardkas.txReceipt",
  hardkasVersion: "1.0.0",
  createdAt: "2026-11-29T22:26:43.021Z",
  txId: "synthetic-42da511ba21eb1e5582fcc20c6af108b823b400fc43ce9016e317abd9165a28f",
  status: "accepted",
  mode: "simulator",
  networkId: "simulated",
  from: { address: "kaspa:sim_alice" },
  to: { address: "kaspa:sim_bob" },
  amountSompi: "1000000000",
  feeSompi: "315400",
  changeSompi: "999684600"
};

const submission = {
  schema: "hardkas.txSubmission.v1",
  hardkasVersion: "0.13.0-rc.3",
  networkId: "simnet",
  mode: "localnet",
  createdAt: "2026-11-22T22:54:48.288Z",
  txId: TX_ID,
  submitResult: { accepted: true, transactionId: TX_ID },
  fee: { status: "derived", method: "inputs-minus-outputs", inputsSompi: "10099684600", outputsSompi: "10099368100", feeSompi: "316500", inputCount: 2, outputCount: 2, planArtifactId: PLAN_ID },
  submittedAt: "2026-11-22T22:54:48.288Z",
  lineage: { artifactId: "675954160ef7749327056672d713d33b3891be0567cb4bcf112057067eabe4dd", lineageId: PLAN_ID, rootArtifactId: PLAN_ID, sequence: 3 }
};

const plan = {
  schema: "hardkas.txPlan",
  networkId: "simnet",
  mode: "localnet",
  from: { address: ALICE, accountName: "alice", input: "alice" },
  to: { address: SCRIPT, input: SCRIPT },
  amountSompi: "102000000",
  estimatedFeeSompi: "316500",
  change: { address: ALICE, amountSompi: "9997368100" },
  contentHash: PLAN_ID,
  planId: "plan-695e56cf7f471b89"
};

describe("planFacts", () => {
  it("reads who pays whom and how much", () => {
    expect(planFacts(plan)).toEqual({ from: ALICE, to: SCRIPT, amountSompi: "102000000" });
  });

  it("says nothing about what is not a plan", () => {
    expect(planFacts(null)).toEqual({});
    expect(planFacts({ from: "alice", to: 7 })).toEqual({});
  });
});

describe("submissionPlanId", () => {
  it("is the plan the fee was derived from, or the root of the lineage", () => {
    expect(submissionPlanId(submission)).toBe(PLAN_ID);
    expect(submissionPlanId({ ...submission, fee: { feeSompi: "316500" } })).toBe(PLAN_ID);
    expect(submissionPlanId({ schema: "hardkas.txSubmission.v1" })).toBeUndefined();
  });

  it("is asked only of submissions: a receipt carries its own facts", () => {
    expect(submissionPlanId({ ...receipt, lineage: { rootArtifactId: PLAN_ID } })).toBeUndefined();
    expect(submissionPlanId("not a record")).toBeUndefined();
  });
});

describe("where a plan is saved", () => {
  it("the SDK names it after the whole content hash", () => {
    expect(sdkPlanPath(PLAN_ID)).toBe(`.hardkas/artifacts/plans/txPlan-${PLAN_ID}.json`);
  });

  it("`hardkas tx plan` names it after the first 16 characters", () => {
    const files = [
      ".hardkas/artifacts/2026-11-30T20-34-23-109Z-plan-a7d95ac405f07046.plan.json",
      ".hardkas/artifacts/2026-10-25T20-27-25-310Z-plan-19fff963b50f0f5a.plan.json",
      ".hardkas/artifacts/2026-10-25T20-25-02-752Z-plan-19fff963b50f0f5a.plan.json",
      ".hardkas/artifacts/plans/ide-test.plan.json"
    ];
    const index = indexCliPlans(files);
    expect(index.get(cliPlanKey("a7d95ac405f07046744ae7c68f5574491a3a2f8c809232b86fb1dfe6fb3cf2f0"))).toBe(files[0]);
    // planned twice: the same content, so the first file listed (the newest) stands for both
    expect(index.get("19fff963b50f0f5a")).toBe(files[1]);
    expect(index.size).toBe(2);
    expect(index.get(cliPlanKey(PLAN_ID))).toBeUndefined();
  });
});

describe("paymentFromRecord", () => {
  it("reads a Simulator receipt by itself", () => {
    expect(paymentFromRecord(".hardkas/artifacts/receipts/txReceipt-4a7e.json", receipt)).toEqual({
      id: `tx:${receipt.txId}`,
      kind: "transfer",
      title: "Payment",
      at: "2026-11-29T22:26:43.021Z",
      status: "accepted",
      txId: receipt.txId,
      recordPath: ".hardkas/artifacts/receipts/txReceipt-4a7e.json",
      networkId: "simulated",
      mode: "simulator",
      from: "kaspa:sim_alice",
      to: "kaspa:sim_bob",
      amountSompi: "1000000000",
      feeSompi: "315400",
      changeSompi: "999684600",
      group: "transfers"
    });
  });

  it("takes the sender, the recipient and the amount of a local node payment from its plan", () => {
    const item = paymentFromRecord(".hardkas/artifacts/receipts/txSubmission-6759.json", submission, planFacts(plan));
    expect(item).toMatchObject({ id: `tx:${TX_ID}`, kind: "transfer", at: "2026-11-22T22:54:48.288Z", status: "accepted", txId: TX_ID, networkId: "simnet", mode: "localnet", from: ALICE, to: SCRIPT, amountSompi: "102000000", feeSompi: "316500", group: "transfers" });
    expect(item?.changeSompi).toBeUndefined();
  });

  it("still lists a submission whose plan is gone, with what the submission itself says", () => {
    const item = paymentFromRecord("r.json", submission, null);
    expect(item).toMatchObject({ txId: TX_ID, status: "accepted", feeSompi: "316500" });
    expect(item?.from).toBeUndefined();
    expect(item?.to).toBeUndefined();
    expect(item?.amountSompi).toBeUndefined();
  });

  it("says why the node refused a transaction", () => {
    const refused = { ...submission, txId: undefined, submitResult: { accepted: false, error: "orphan transaction" } };
    expect(paymentFromRecord("r.json", refused, planFacts(plan))).toMatchObject({ id: "tx:r.json", txId: "", status: "rejected: orphan transaction" });
    expect(paymentFromRecord("r.json", { ...submission, submitResult: undefined })?.status).toBe("unknown");
  });

  it("is null for a file that is not a payment", () => {
    expect(paymentFromRecord("x.json", { schema: "hardkas.silverDeploy.v1" })).toBeNull();
    expect(paymentFromRecord("x.json", [1, 2])).toBeNull();
    expect(paymentFromRecord("x.json", null)).toBeNull();
  });
});
