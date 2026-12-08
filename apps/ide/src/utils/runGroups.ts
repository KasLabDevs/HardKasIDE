/**
 * Folders full of timestamped runs (a demo's `demo-runs/run-1790941490293-1`, `covenant-1790979130555`, …) read badly as
 * one long list. These helpers group such children by their prefix, newest first, so the Explorer can show each kind
 * ten at a time with a readable date. Nothing is moved or deleted: it is only how the list is drawn.
 */

/** `<prefix>-<13-digit epoch ms>` with an optional `-<n>` sequence. */
const RUN_NAME = /^(.+?)-(\d{13})(?:-(\d+))?$/;

export interface RunName {
  prefix: string;
  at: number;
  seq: number;
}

export function parseRunName(name: string): RunName | null {
  const m = RUN_NAME.exec(name);
  if (!m) return null;
  const at = Number(m[2]);
  // Plausible epoch ms only (2001…2286): a 13-digit number that is not a time is just a name.
  if (!Number.isFinite(at) || at < 1e12) return null;
  return { prefix: m[1], at, seq: m[3] ? Number(m[3]) : 0 };
}

/** Grouped only when there are this many timestamped children: a few runs stay a plain list. */
export const GROUP_MIN = 10;
/** How many runs of a group are listed at a time. */
export const PAGE = 10;

export interface RunGroup<T> {
  prefix: string;
  items: Array<{ node: T; at: number }>;
}

/** Splits `nodes` into the plain ones and the run groups (each newest first, groups by their newest run). */
export function groupRuns<T extends { name: string }>(nodes: ReadonlyArray<T>): { plain: T[]; groups: RunGroup<T>[] } {
  const parsed = nodes.map((node) => ({ node, run: parseRunName(node.name) }));
  if (parsed.filter((p) => p.run).length < GROUP_MIN) return { plain: [...nodes], groups: [] };
  const plain: T[] = [];
  const byPrefix = new Map<string, Array<{ node: T; at: number; seq: number }>>();
  for (const { node, run } of parsed) {
    if (!run) {
      plain.push(node);
      continue;
    }
    const list = byPrefix.get(run.prefix) ?? [];
    list.push({ node, at: run.at, seq: run.seq });
    byPrefix.set(run.prefix, list);
  }
  // A kind with a single run is no group: it stays a plain row.
  for (const [prefix, list] of [...byPrefix.entries()]) {
    if (list.length > 1) continue;
    plain.push(list[0].node);
    byPrefix.delete(prefix);
  }
  const groups = [...byPrefix.entries()].map(([prefix, list]) => ({
    prefix,
    items: list.sort((a, b) => b.at - a.at || b.seq - a.seq).map(({ node, at }) => ({ node, at }))
  }));
  groups.sort((a, b) => b.items[0].at - a.items[0].at);
  return { plain, groups };
}

/** "8 dic 01:14", or with the year when it is not this year. */
export function runDate(at: number, now = Date.now()): string {
  const d = new Date(at);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleString(undefined, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }), hour: "2-digit", minute: "2-digit" });
}
