import { useMemo } from "react";
import { flattenTreePaths } from "@/shell/commandPaletteModel";
import { useIde } from "@/store/ide";
import { useSilver } from "@/store/silver";
import type { ActionItem } from "./ActionBar";

const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/** The workspace's files whose path matches `re`, newest-looking first (by name, descending), as items that fill `field`. */
export function useFileItems(re: RegExp, fields: ReadonlyArray<string>, extra: ReadonlyArray<string | undefined> = []): ActionItem[] {
  const tree = useIde((s) => s.tree);
  const extraKey = extra.join("|");
  return useMemo(() => {
    const paths = [...new Set([...extra.filter((p): p is string => !!p), ...flattenTreePaths(tree).filter((p) => re.test(p) && !p.startsWith(".hardkas/ide/scratch/"))])];
    return paths.map((p) => ({
      key: p,
      label: baseName(p),
      detail: p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : undefined,
      preset: Object.fromEntries(fields.map((f) => [f, p]))
    }));
    // `extra` is compared by its joined value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, re, fields, extraKey]);
}

/**
 * The transaction artifacts HardKAS wrote (.hardkas/artifacts, Silver records aside), grouped by kind: receipts,
 * signed transactions, plans. Snapshots, synthetic runs and observations are left out: a workspace that
 * ran a few demos holds hundreds of those (510 files in one dropdown, seen live), and none is a transaction to read.
 */
// Checked live with the CLI: `tx profile` takes only a plan, `tx verify` a plan, signed transaction or receipt;
// neither reads a submission record, so those are not offered.
const TX_KINDS: ReadonlyArray<{ group: string; re: RegExp; actions: ReadonlyArray<string> }> = [
  { group: "Receipts", re: /^txReceipt-/, actions: ["tx-verify"] },
  { group: "Signed transactions", re: /^signedTx-/, actions: ["tx-verify"] },
  { group: "Plans", re: /^txPlan-|[-.]plan\.json$/, actions: ["tx-verify", "tx-profile"] }
];
export function useTxItems(): ActionItem[] {
  const tree = useIde((s) => s.tree);
  return useMemo(() => {
    const byGroup = new Map<string, ActionItem[]>(TX_KINDS.map((k) => [k.group, []]));
    for (const p of flattenTreePaths(tree)) {
      if (!p.startsWith(".hardkas/artifacts/") || p.startsWith(".hardkas/artifacts/silver/") || !p.endsWith(".json")) continue;
      const name = baseName(p);
      const kind = TX_KINDS.find((k) => k.re.test(name));
      if (!kind) continue;
      const dir = p.slice(0, p.lastIndexOf("/"));
      byGroup.get(kind.group)!.push({ key: p, label: name, detail: dir === ".hardkas/artifacts" ? undefined : dir, preset: { path: p }, group: kind.group, actions: kind.actions });
    }
    // The IDE's own plans are named by date (2026-12-08T10-12-15-261Z-plan-….plan.json): newest first, ahead of the
    // hash-named ones, so the plan just made is the one picked.
    const dated = (i: ActionItem) => (/^\d{4}-\d\d-\d\dT/.test(i.label) ? i.label : "");
    for (const list of byGroup.values()) list.sort((a, b) => dated(b).localeCompare(dated(a)));
    return [...byGroup.values()].flat();
  }, [tree]);
}

/** A proof-looking JSON file (proof, groth or zk in its name). */
export const ZK_PROOF_RE = /(proof|groth|zk)[^/]*\.json$/i;

/**
 * The workspace's proofs, as items that fill `path`. A proof with a fixture manifest next to it (manifest.json)
 * is offered as that fixture: `zk proof verify` and `verify-math` bind to the manifest and refuse a bare
 * proof.json beside one (ZK_FIXTURE_MANIFEST_REQUIRED, seen live), so the manifest is what the field gets.
 */
export function useZkProofItems(): ActionItem[] {
  const tree = useIde((s) => s.tree);
  return useMemo(() => {
    const all = flattenTreePaths(tree).filter((p) => !p.startsWith(".hardkas/ide/scratch/"));
    const present = new Set(all);
    const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
    const out = new Map<string, ActionItem>();
    for (const p of all) {
      if (!ZK_PROOF_RE.test(p)) continue;
      const dir = dirOf(p);
      const manifest = dir ? `${dir}/manifest.json` : "manifest.json";
      if (present.has(manifest)) {
        if (!out.has(manifest)) out.set(manifest, { key: manifest, label: `${dir ? baseName(dir) : "workspace"} (fixture)`, detail: manifest, preset: { path: manifest } });
        continue;
      }
      out.set(p, { key: p, label: baseName(p), detail: dir || undefined, preset: { path: p } });
    }
    return [...out.values()];
  }, [tree]);
}

/** Compile records of SilverScript (`silverCompile-<hash>.json`), the one just compiled first. */
export const COMPILE_RECORD_RE = /(^|\/)silverCompile-[^/]*\.json$/;

/** The live covenants of the workspace (the newest record of each chain), filling the record path or the covenant id. */
export function useCovenantItems(by: "record" | "id", only?: (contract: string) => boolean): ActionItem[] {
  const covenants = useSilver((s) => s.covenants);
  return useMemo(() => {
    const seen = new Set<string>();
    const out: ActionItem[] = [];
    for (const c of covenants) {
      if (c.superseded) continue;
      if (only && !only(c.contract)) continue;
      const key = by === "id" ? c.covenantId : c.recordPath;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        label: `${c.contract} · ${c.covenantId.slice(0, 10)}…`,
        detail: [c.status, c.networkId].filter(Boolean).join(", ") || undefined,
        preset: by === "id" ? { covenant: c.covenantId } : { covenant: c.recordPath }
      });
    }
    return out;
  }, [covenants, by, only]);
}
