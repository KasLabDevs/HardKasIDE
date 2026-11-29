import { Users } from "lucide-react";
import { useEnv, formatKas, type AccountInfo } from "@/store/env";
import { useIde } from "@/store/ide";

export function formatCompactKas(sompi: string | null): string {
  if (sompi === null) return "…";
  const trimmed = sompi.trim();
  if (!/^-?\d+$/.test(trimmed)) return sompi;
  try {
    const raw = BigInt(trimmed);
    const whole = Number(raw / 100_000_000n);
    const frac = Number(raw % 100_000_000n) / 1e8;
    const val = whole + frac;
    if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M KAS`;
    if (Math.abs(val) >= 1_000) return `${(val / 1_000).toFixed(1).replace(/\.0$/, "")}k KAS`;
    if (val === 0) return "0 KAS";
    return `${val.toFixed(val >= 10 ? 1 : 3).replace(/\.?0+$/, "")} KAS`;
  } catch {
    return formatKas(sompi);
  }
}

export function summarizeAccountsBar(accounts: AccountInfo[]): {
  primaryName: string;
  primaryCompact: string;
  fundedCount: number;
  totalSompi: string;
} {
  let total = 0n;
  let fundedCount = 0;
  let knownCount = 0;
  for (const a of accounts) {
    if (a.balanceSompi !== null && /^-?\d+$/.test(a.balanceSompi.trim())) {
      const v = BigInt(a.balanceSompi.trim());
      total += v;
      knownCount++;
      if (v > 0n) fundedCount++;
    }
  }
  const primary =
    accounts.find((a) => a.balanceSompi !== null && /^-?\d+$/.test(a.balanceSompi.trim()) && BigInt(a.balanceSompi.trim()) > 0n) ??
    accounts[0];
  return {
    primaryName: primary?.name ?? "accounts",
    primaryCompact: primary ? formatCompactKas(primary.balanceSompi) : "—",
    fundedCount,
    totalSompi: knownCount > 0 ? total.toString() : "0"
  };
}

/** Accounts in the StatusBar (`5 accts`): a click opens the Accounts view; the tooltip sums the balances. */
export function EnvAccountsTrigger() {
  const accounts = useEnv((s) => s.accounts);
  const accountsBusy = useEnv((s) => s.accountsBusy);
  const summary = summarizeAccountsBar(accounts);
  return (
    <button
      type="button"
      data-testid="envbar-accounts-trigger"
      aria-label="Open Accounts"
      onClick={() => useIde.getState().revealPlugin("accounts", "Accounts")}
      className="flex shrink-0 items-center gap-1.5 px-1.5 py-0.5 tabular-nums whitespace-nowrap cursor-pointer rounded transition-colors hover:bg-bg-hover hover:text-fg"
      title={
        accounts.length > 0
          ? `${accounts.length} accounts · total ${formatCompactKas(summary.totalSompi)}\nClick to open Accounts`
          : "Click to open Accounts"
      }
    >
      <Users size={11} className="opacity-70 shrink-0" />
      <span className="text-[12px]">{accounts.length === 0 ? (accountsBusy ? "…" : "accts") : `${accounts.length} accts`}</span>
    </button>
  );
}
