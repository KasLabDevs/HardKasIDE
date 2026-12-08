/**
 * Multi-selection in the Explorer, as in Eclipse / VS Code: a click selects one row, Ctrl (Cmd on macOS) + click adds
 * or removes a row, Shift + click selects every visible row between the anchor and the clicked one.
 */

export interface TreeSelection {
  paths: string[];
  /** The row a Shift + click range starts from: the last row clicked without Shift. */
  anchor: string | null;
}

export const EMPTY_SELECTION: TreeSelection = { paths: [], anchor: null };

export interface ClickModifiers {
  shift: boolean;
  /** Ctrl on Windows/Linux, Cmd on macOS. */
  toggle: boolean;
}

/** The selection after a click on `path`; `visible` is every row on screen, top to bottom. */
export function selectOnClick(prev: TreeSelection, path: string, mods: ClickModifiers, visible: readonly string[]): TreeSelection {
  if (mods.shift) {
    const anchor = prev.anchor ?? path;
    const a = visible.indexOf(anchor);
    const b = visible.indexOf(path);
    if (a < 0 || b < 0) return { paths: [path], anchor: path };
    const range = visible.slice(Math.min(a, b), Math.max(a, b) + 1);
    // Ctrl + Shift adds the range to what was selected; Shift alone replaces it.
    const paths = mods.toggle ? [...new Set([...prev.paths, ...range])] : range;
    return { paths, anchor };
  }
  if (mods.toggle) {
    const has = prev.paths.includes(path);
    return { paths: has ? prev.paths.filter((p) => p !== path) : [...prev.paths, path], anchor: path };
  }
  return { paths: [path], anchor: path };
}

/** Drops paths inside a selected folder: deleting or moving the folder already takes them along. */
export function topLevelPaths(paths: readonly string[]): string[] {
  const unique = [...new Set(paths)].filter((p) => p !== "");
  return unique.filter((p) => !unique.some((q) => q !== p && p.startsWith(q + "/")));
}

export function baseName(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? path : path.slice(i + 1);
}

export interface PlannedMove {
  from: string;
  to: string;
}

/**
 * What moving `paths` into `folder` ("" = project root) does: one rename per top-level path. Paths already in that
 * folder are skipped; a folder dropped on itself or inside itself is refused with a reason.
 */
export function planMove(paths: readonly string[], folder: string): { moves: PlannedMove[]; refused: string[] } {
  const dest = folder.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const moves: PlannedMove[] = [];
  const refused: string[] = [];
  for (const from of topLevelPaths(paths)) {
    const to = dest ? `${dest}/${baseName(from)}` : baseName(from);
    if (dest === from || dest.startsWith(from + "/")) {
      refused.push(`${from}: a folder cannot go inside itself`);
      continue;
    }
    if (to !== from) moves.push({ from, to });
  }
  return { moves, refused };
}

/** The renames that put `done` back, last move first. */
export function undoMoves(done: readonly PlannedMove[]): PlannedMove[] {
  return [...done].reverse().map((m) => ({ from: m.to, to: m.from }));
}