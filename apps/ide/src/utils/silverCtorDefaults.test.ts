import { describe, expect, it } from "vitest";
import { buildStarterContractCode } from "@/shell/silverTemplates";
import { defaultConstructorArgs, missingConstructorArgsHint } from "@/utils/silverCtorDefaults";

// The dev accounts of every HardKAS localnet (public addresses; alice's x-only key starts 3e1b…).
const alice = { name: "alice", address: "kaspasim:qqlpk9rs7yag6eqj3lttzqd8vgvssz8l8fxlpdag4h7zx2rjjr8lkkerwkezn" };
const bob = { name: "bob", address: "kaspasim:qryj23rch0n5rc7klfug58zcrnuc966qljwgzpu3mflqgxu6w2pjg6n575980" };

const starter = (kind: Parameters<typeof buildStarterContractCode>[0]["kind"]) => buildStarterContractCode({ kind, className: "VaultGuard" }, "demo")!.code;

describe("defaultConstructorArgs", () => {
  it("fills the starter contract's owner with the first dev account's public key", () => {
    const d = defaultConstructorArgs(starter("silver-basic"), [alice, bob])!;
    expect(d.contract).toBe("VaultGuard");
    expect(d.missing).toEqual([]);
    expect(d.filled).toEqual(["owner = alice's public key"]);
    const args = JSON.parse(d.argsText!) as Array<{ kind: string; value: number[] }>;
    expect(args).toHaveLength(1);
    expect(args[0].kind).toBe("bytes");
    expect(args[0].value).toHaveLength(32);
    expect(args[0].value.slice(0, 2)).toEqual([0x3e, 0x1b]);
  });

  it("gives the n-th pubkey the n-th account, as Deploy & Run proposes", () => {
    const d = defaultConstructorArgs("contract Pair(pubkey a, pubkey b) { entry x(sig s) { require(checkSig(s, a)); } }", [alice, bob])!;
    expect(d.filled).toEqual(["a = alice's public key", "b = bob's public key"]);
    const args = JSON.parse(d.argsText!) as Array<{ value: number[] }>;
    expect(args[0].value).not.toEqual(args[1].value);
  });

  it("guesses nothing but public keys: an amount is left to the user", () => {
    const d = defaultConstructorArgs(starter("covenant-1-1"), [alice, bob])!;
    expect(d.argsText).toBeNull();
    expect(d.missing.map((p) => p.name)).toEqual(["maxWithdrawSompi"]);
    expect(missingConstructorArgsHint(d)).toContain("maxWithdrawSompi (int)");
    expect(missingConstructorArgsHint(d)).toContain("Constructor arguments");
  });

  it("does not invent a key when no account has a real address (Simulator, node not started)", () => {
    const d = defaultConstructorArgs(starter("silver-basic"), [{ name: "alice", address: "kaspa:sim_alice" }])!;
    expect(d.argsText).toBeNull();
    expect(d.missing.map((p) => p.name)).toEqual(["owner"]);
    expect(missingConstructorArgsHint(d)).toContain("Local node");
    expect(defaultConstructorArgs(starter("silver-basic"), [])!.argsText).toBeNull();
  });

  it("is null for a contract without constructor parameters", () => {
    expect(defaultConstructorArgs("contract Open() { entry x() { require(true); } }", [alice])).toBeNull();
    expect(defaultConstructorArgs("not a contract", [alice])).toBeNull();
  });
});
