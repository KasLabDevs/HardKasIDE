import { pubkeyFromAddress } from "@/utils/kaspaAddress";
import { parseSilOutline, type SilParamDecl } from "@/utils/silParser";

export interface CtorDefaults {
  contract: string;
  params: SilParamDecl[];
  /** The `--args` JSON when every parameter could be filled, else null. */
  argsText: string | null;
  /** One line per filled parameter, for the Console: "owner = alice's public key". */
  filled: string[];
  /** The parameters nobody can guess. */
  missing: SilParamDecl[];
}

/**
 * Constructor arguments for a contract compiled without any, or null when its constructor takes none.
 *
 * A `pubkey` parameter takes a dev account's public key, read from the account's address: the n-th parameter the
 * n-th account, the same choice Deploy & Run proposes. Nothing else is guessed: an amount, a script or a time has no
 * default, and such a contract is left for the user to fill.
 */
export function defaultConstructorArgs(source: string, accounts: ReadonlyArray<{ name: string; address: string }>): CtorDefaults | null {
  const contract = parseSilOutline(source).contracts[0];
  if (!contract || contract.params.length === 0) return null;
  const filled: string[] = [];
  const missing: SilParamDecl[] = [];
  const values = contract.params.map((p, idx) => {
    if (p.type.trim().toLowerCase() === "pubkey") {
      const account = accounts[idx] ?? accounts[0];
      const key = account ? pubkeyFromAddress(account.address) : null;
      if (account && key) {
        filled.push(`${p.name} = ${account.name}'s public key`);
        return { kind: "bytes", value: key };
      }
    }
    missing.push(p);
    return null;
  });
  return { contract: contract.name, params: contract.params, argsText: missing.length === 0 ? JSON.stringify(values) : null, filled, missing };
}

/** What to tell someone whose contract was compiled without the constructor arguments it needs. */
export function missingConstructorArgsHint(d: CtorDefaults): string {
  const list = d.missing.map((p) => `${p.name} (${p.type})`).join(", ");
  const keys = d.missing.some((p) => p.type.trim().toLowerCase() === "pubkey");
  return (
    `${d.contract} takes constructor arguments and none were given: ${list}. ` +
    "Write them in SilverScript compiler → Constructor arguments, or deploy from Deploy & Run → SilverScript, which asks for each one." +
    (keys ? " A pubkey is filled from a dev account once the Local node is running and its accounts are loaded." : "")
  );
}
