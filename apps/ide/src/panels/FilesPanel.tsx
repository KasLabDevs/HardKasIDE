import clsx from "clsx";
import {
  Bug,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FilePlus2,
  FolderPlus,
  Hammer,
  Loader2,
  Lock,
  PackageOpen,
  Pencil,
  Play,
  RefreshCw,
  Rocket,
  RotateCw,
  ShieldAlert,
  Sparkles,
  TerminalSquare,
  Trash2
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { api, type TreeNode } from "@/api/client";
import { FileIcon } from "@/components/FileIcon";
import { useEngine } from "@/engine/context";
import type { CompilerPlugin } from "@/plugins/compiler";
import type { SilverPlugin } from "@/plugins/silver";
import { EclipseTypeBadge, openNewArtifactWizard } from "@/shell/NewArtifactDialog";
import { folderDiagCounts, normalizeDiagPath, useDiagnostics } from "@/store/diagnostics";
import { useIde } from "@/store/ide";
import { openDeployRun } from "@/store/runTab";
import { copyText } from "@/utils/clipboard";
import { confirmDialog, promptDialog } from "@/utils/dialog";
import { hardkasNote, hiddenNote } from "@/utils/hardkasNotes";
import { groupRuns, PAGE as RUN_PAGE, runDate, type RunGroup } from "@/utils/runGroups";
import { useWorkbenchPrefs } from "@/store/workbenchPrefs";
import { EMPTY_SELECTION, planMove, selectOnClick, topLevelPaths, undoMoves, type PlannedMove, type TreeSelection } from "@/utils/treeSelection";
import type { Engine } from "@/engine/engine";

/** The rows selected in the Explorer (Ctrl/Cmd + click, Shift + click), shared by every row of the tree. */
const useTreeSelection = create<TreeSelection & { set: (s: TreeSelection) => void }>((set) => ({
  ...EMPTY_SELECTION,
  set: (s) => set({ paths: s.paths, anchor: s.anchor })
}));

/** Every row on screen, top to bottom: what a Shift + click range runs over. */
function visibleRows(from: Element): string[] {
  const tree = from.closest('[role="tree"]');
  return tree ? Array.from(tree.querySelectorAll<HTMLElement>("[data-tree-path]")).map((el) => el.dataset.treePath ?? "") : [];
}

async function deletePaths(engine: Engine, paths: string[]): Promise<void> {
  const top = topLevelPaths(paths);
  if (top.length === 0) return;
  const list = top.slice(0, 10).join("\n") + (top.length > 10 ? `\n… and ${top.length - 10} more` : "");
  const what = top.length === 1 ? top[0] : `these ${top.length} items`;
  if (!(await confirmDialog(`Delete ${what}?\n\n${list}`, { title: "Delete Resources", confirmLabel: "Delete", danger: true }))) return;
  const failed: string[] = [];
  for (const p of top) {
    try {
      await engine.call("fileManager", "remove", p);
    } catch (e) {
      failed.push(`${p}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  useTreeSelection.getState().set(EMPTY_SELECTION);
  if (failed.length > 0) useIde.getState().setStatus(`Not deleted: ${failed.join("; ")}`);
}

const parentOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

/** The last move made in the Explorer (drag and drop or "Move to folder…"): what Ctrl + Z in the Explorer puts back. */
let lastMove: PlannedMove[] | null = null;

async function renameAll(engine: Engine, moves: PlannedMove[], failed: string[]): Promise<PlannedMove[]> {
  const done: PlannedMove[] = [];
  for (const m of moves) {
    try {
      await engine.call("fileManager", "rename", m.from, m.to);
      done.push(m);
    } catch (e) {
      failed.push(`${m.from}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return done;
}

/** Moves `paths` into `folder` ("" = project root); the moved rows stay selected and Ctrl + Z can put them back. */
async function moveInto(engine: Engine, paths: string[], folder: string): Promise<void> {
  const { moves, refused } = planMove(paths, folder);
  const failed = [...refused];
  const done = await renameAll(engine, moves, failed);
  useTreeSelection.getState().set(done.length > 0 ? { paths: done.map((m) => m.to), anchor: done[0].to } : EMPTY_SELECTION);
  if (done.length > 0) lastMove = done;
  const status = useIde.getState().setStatus;
  if (failed.length > 0) {
    // the status bar is overwritten within seconds: a refusal waits in a dialog until it is read
    status(`Not moved: ${failed.join("; ")}`);
    const moved = done.length > 0 ? `\n\nMoved: ${done.length} item(s); Ctrl+Z in the Explorer undoes it.` : "";
    void confirmDialog(`Not moved:\n\n${failed.join("\n")}${moved}`, { title: "Move", confirmLabel: "OK", cancelLabel: "Close" });
  } else if (done.length > 0) status(`Moved ${done.length === 1 ? done[0].from : `${done.length} items`} to ${folder || "the project root"}. Ctrl+Z in the Explorer undoes it.`);
}

async function undoLastMove(engine: Engine): Promise<void> {
  const moved = lastMove;
  if (!moved) return;
  lastMove = null;
  const failed: string[] = [];
  const back = await renameAll(engine, undoMoves(moved), failed);
  useTreeSelection.getState().set(back.length > 0 ? { paths: back.map((m) => m.to), anchor: back[0].to } : EMPTY_SELECTION);
  useIde.getState().setStatus(failed.length > 0 ? `Not put back: ${failed.join("; ")}` : `Move undone: ${back.length === 1 ? `${back[0].to} is` : `${back.length} items are`} back where they were.`);
  if (failed.length > 0) void confirmDialog(`Not put back:\n\n${failed.join("\n")}`, { title: "Undo move", confirmLabel: "OK", cancelLabel: "Close" });
}

async function movePaths(engine: Engine, paths: string[]): Promise<void> {
  const top = topLevelPaths(paths);
  if (top.length === 0) return;
  const answer = await promptDialog(`Move ${top.length === 1 ? top[0] : `${top.length} items`} to the folder (empty = project root):`, parentOf(top[0]), { title: "Move", confirmLabel: "Move" });
  if (answer === null) return;
  await moveInto(engine, top, answer);
}

/** What is being dragged in the Explorer, and the folder it would land in: a drag from outside the IDE has no paths. */
const useTreeDrag = create<{ paths: string[] | null; target: string | null }>(() => ({ paths: null, target: null }));

/** Lets the drop happen only where it moves something; highlights the folder it would land in. */
function dragOverFolder(e: React.DragEvent, folder: string): void {
  const { paths, target } = useTreeDrag.getState();
  if (!paths) return;
  e.stopPropagation();
  if (planMove(paths, folder).moves.length === 0) {
    e.dataTransfer.dropEffect = "none";
    if (target !== null) useTreeDrag.setState({ target: null });
    return;
  }
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  if (target !== folder) useTreeDrag.setState({ target: folder });
}

function dropOnFolder(e: React.DragEvent, engine: Engine, folder: string): void {
  const { paths } = useTreeDrag.getState();
  useTreeDrag.setState({ paths: null, target: null });
  if (!paths) return;
  e.preventDefault();
  e.stopPropagation();
  void moveInto(engine, paths, folder);
}

interface MenuState {
  x: number;
  y: number;
  node: TreeNode;
}

export function FilesPanel() {
  const engine = useEngine();
  const tree = useIde((s) => s.tree);
  const workspace = useIde((s) => s.workspace);
  const treeLoaded = useIde((s) => s.treeLoaded);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [collapseSeq, setCollapseSeq] = useState(0);
  // node_modules, dist, coverage, .turbo: listed by the server but kept out of sight until asked for.
  // Also in Preferences > Workspace: both change the same setting.
  const showHidden = useWorkbenchPrefs((s) => s.showHiddenFiles);
  const setShowHidden = useWorkbenchPrefs((s) => s.setShowHiddenFiles);
  const toggleHidden = () => setShowHidden(!showHidden);
  const rootDropTarget = useTreeDrag((s) => s.target === "");

  const refresh = async () => {
    setRefreshing(true);
    try {
      await engine.call("fileManager", "refresh");
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const openRootContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setMenu({
      x: e.clientX,
      y: e.clientY,
      node: { name: workspace?.name ?? "root", path: "", type: "dir", children: tree }
    });
  };

  return (
    <div className="text-xs select-none min-h-full flex flex-col">
      <div
        className="flex items-center gap-0.5 px-2 py-1 border-b border-border text-fg-muted"
        onContextMenu={openRootContextMenu}
      >
        <span className="truncate flex-1 font-medium text-fg" title={workspace?.root ?? ""}>
          {workspace?.name ?? "—"}
        </span>
        <button
          type="button"
          title="New (Ctrl+N)…"
          aria-label="New file"
          onClick={() => openNewArtifactWizard()}
          className="p-1 rounded hover:text-fg hover:bg-bg-hover cursor-pointer"
        >
          <FilePlus2 size={14} />
        </button>
        <button
          type="button"
          title="New folder…"
          aria-label="New folder"
          onClick={() => openNewArtifactWizard({ templateId: "folder" })}
          className="p-1 rounded hover:text-fg hover:bg-bg-hover cursor-pointer"
        >
          <FolderPlus size={14} />
        </button>
        <button
          type="button"
          title="Refresh Explorer (F5)"
          aria-label="Refresh Explorer"
          onClick={() => void refresh()}
          className="p-1 rounded hover:text-fg hover:bg-bg-hover cursor-pointer"
        >
          <RotateCw size={14} className={refreshing ? "animate-spin text-accent" : ""} />
        </button>
        <button
          type="button"
          title="Collapse Folders in Explorer"
          aria-label="Collapse Folders in Explorer"
          onClick={() => setCollapseSeq((s) => s + 1)}
          className="p-1 rounded hover:text-fg hover:bg-bg-hover cursor-pointer"
        >
          <CollapseFoldersIcon size={14} />
        </button>
        <button
          type="button"
          title={showHidden ? "Hide node_modules, dist and other build folders" : "Show hidden folders (node_modules, dist, coverage…), read one level at a time"}
          aria-label={showHidden ? "Hide hidden folders" : "Show hidden folders"}
          aria-pressed={showHidden}
          onClick={toggleHidden}
          className={clsx("p-1 rounded hover:text-fg hover:bg-bg-hover cursor-pointer", showHidden && "text-accent")}
        >
          {showHidden ? <Eye size={14} /> : <EyeOff size={14} />}
        </button>
      </div>
      <div
        key={workspace?.root ?? "no-workspace"}
        role="tree"
        aria-label="Workspace files"
        aria-multiselectable="true"
        className={clsx("py-1 flex-1", rootDropTarget && "bg-accent/10")}
        onContextMenu={(e) => {
          if (e.target === e.currentTarget) openRootContextMenu(e);
        }}
        // empty space below the rows is the project root
        onDragOver={(e) => dragOverFolder(e, "")}
        onDrop={(e) => dropOnFolder(e, engine, "")}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) useTreeDrag.setState({ target: null });
        }}
        onKeyDown={(e) => {
          const sel = useTreeSelection.getState();
          if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && lastMove) {
            e.preventDefault();
            void undoLastMove(engine);
          } else if (e.key === "Delete" && sel.paths.length > 0) {
            e.preventDefault();
            void deletePaths(engine, sel.paths);
          } else if (e.key === "Escape" && sel.paths.length > 1) {
            sel.set(EMPTY_SELECTION);
          }
        }}
      >
        {tree.length === 0 && !treeLoaded && workspace?.root && (
          <div className="px-3 py-4 flex items-center justify-center gap-1.5 text-fg-muted" role="status">
            <Loader2 size={13} className="animate-spin" /> Reading the project…
          </div>
        )}
        {tree.length === 0 && (treeLoaded || !workspace?.root) && (
          <div className="px-3 py-4 text-center space-y-2 text-fg-muted">
            <div>Empty workspace.</div>
            <button type="button" className="btn-ghost w-full justify-center" onClick={() => openNewArtifactWizard()}>
              <FilePlus2 size={13} /> New file / contract…
            </button>
          </div>
        )}
        {/* The project's own files first; dot-folders such as .hardkas (HardKas runtime state) go last, collapsed. */}
        {sortProjectFirst(tree, showHidden).map((node) => (
          <Node key={node.path} node={node} depth={0} collapseSeq={collapseSeq} showHidden={showHidden} onMenu={(x, y, n) => setMenu({ x, y, node: n })} />
        ))}
      </div>
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

/** Stacked folder-box minus glyph matching VS Code's Collapse Folders in Explorer action. */
function CollapseFoldersIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.35}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2.5" y="2.5" width="9" height="9" rx="1.5" />
      <path d="M5 7H9" />
      <path d="M5.5 13.5H12C12.8284 13.5 13.5 12.8284 13.5 12V5.5" />
    </svg>
  );
}

// `demo-runs`: the scratch folders a demo server writes per button press; greyed and listed last like `.hardkas`.
const isInternal = (n: TreeNode) => n.name.startsWith(".") || n.hidden === true || (n.type === "dir" && n.name === "demo-runs");

/** The project's own files first, dot-folders and hidden folders last; hidden folders only when asked for. */
function sortProjectFirst(nodes: TreeNode[], showHidden = true): TreeNode[] {
  return nodes.filter((n) => showHidden || !n.hidden).sort((a, b) => {
    const ia = isInternal(a) ? 1 : 0;
    const ib = isInternal(b) ? 1 : 0;
    if (ia !== ib) return ia - ib;
    if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

function Node({
  node,
  depth,
  collapseSeq,
  showHidden,
  onMenu,
}: {
  node: TreeNode;
  depth: number;
  collapseSeq: number;
  showHidden: boolean;
  onMenu: (x: number, y: number, n: TreeNode) => void;
}) {
  const engine = useEngine();
  const activeFile = useIde((s) => s.activeFile);
  const countsByFile = useDiagnostics((s) => s.countsByFile);
  const internal = isInternal(node);
  const locked = node.locked === true;
  const [open, setOpen] = useState(false);
  const isDir = node.type === "dir";
  const isActive = node.path === activeFile;
  // highlighted only when several rows are selected: one selected row looks as it always did
  const selected = useTreeSelection((s) => s.paths.length > 1 && s.paths.includes(node.path));
  // a folder takes what is dropped on it; a file passes it to its own folder, as in VS Code
  const dropFolder = isDir && !locked ? node.path : parentOf(node.path);
  const dropTarget = useTreeDrag((s) => isDir && s.target === node.path);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearOpenTimer = () => {
    if (openTimer.current) clearTimeout(openTimer.current);
    openTimer.current = null;
  };
  useEffect(() => clearOpenTimer, []);
  const diag = isDir ? folderDiagCounts(countsByFile, node.path) : countsByFile[normalizeDiagPath(node.path)];
  const note = hardkasNote(node.path, locked);
  // A folder the tree did not read (node_modules and what is under it): its children are fetched when it opens.
  const lazy = isDir && !locked && node.children === undefined;
  const [loaded, setLoaded] = useState<{ nodes: TreeNode[]; truncated: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (collapseSeq > 0) setOpen(false);
  }, [collapseSeq]);

  useEffect(() => {
    if (!open || !lazy || loaded || loading) return;
    setLoading(true);
    setLoadError(null);
    api.fs
      .dir(node.path)
      .then(setLoaded)
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [open, lazy, loaded, loading, node.path]);

  const onActivate = () => {
    // A key store is listed so you know it exists; the server never opens it, so neither does a click.
    if (locked) useIde.getState().setStatus(`${node.path}: ${note?.detail ?? "holds private keys; never opened here."}`);
    else if (isDir) setOpen((o) => !o);
    else void engine.call("fileManager", "open", node.path);
  };
  const children = lazy ? (loaded?.nodes ?? []) : (node.children ?? []);
  const tooltip = locked
    ? `${node.path}: ${note?.detail ?? ""}`
    : node.hidden
      ? `${node.path}: ${hiddenNote(node.name)}`
      : note
        ? `${node.path}: ${note.detail}`
        : node.path;

  return (
    <div role="none">
      <div
        role="treeitem"
        tabIndex={0}
        aria-expanded={isDir && !locked ? open : undefined}
        aria-disabled={locked || undefined}
        aria-selected={isActive || selected}
        data-tree-path={node.path}
        draggable={!locked}
        onDragStart={(e) => {
          // dragging a selected row takes the whole selection; any other row goes alone
          const sel = useTreeSelection.getState();
          const paths = sel.paths.includes(node.path) ? sel.paths : [node.path];
          if (!sel.paths.includes(node.path)) sel.set({ paths: [node.path], anchor: node.path });
          useTreeDrag.setState({ paths, target: null });
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("application/x-hardkas-paths", JSON.stringify(paths));
        }}
        onDragEnd={() => useTreeDrag.setState({ paths: null, target: null })}
        onDragOver={(e) => dragOverFolder(e, dropFolder)}
        onDragEnter={() => {
          // a closed folder opens when the drag rests on it
          if (isDir && !locked && !open && useTreeDrag.getState().paths && !openTimer.current) {
            openTimer.current = setTimeout(() => {
              openTimer.current = null;
              if (useTreeDrag.getState().target === node.path) setOpen(true);
            }, 700);
          }
        }}
        onDragLeave={clearOpenTimer}
        onDrop={(e) => {
          clearOpenTimer();
          dropOnFolder(e, engine, dropFolder);
        }}
        onClick={(e) => {
          const mods = { shift: e.shiftKey, toggle: e.ctrlKey || e.metaKey };
          const sel = useTreeSelection.getState();
          sel.set(selectOnClick(sel, node.path, mods, visibleRows(e.currentTarget)));
          // Ctrl / Shift + click only selects; a plain click also opens, as before
          if (!mods.shift && !mods.toggle) onActivate();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            useTreeSelection.getState().set({ paths: [node.path], anchor: node.path });
            onActivate();
          } else if (isDir && e.key === "ArrowRight" && !open) {
            e.preventDefault();
            setOpen(true);
          } else if (isDir && e.key === "ArrowLeft" && open) {
            e.preventDefault();
            setOpen(false);
          } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
            e.preventDefault();
            const rect = e.currentTarget.getBoundingClientRect();
            onMenu(rect.left + 24, rect.bottom, node);
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          // right-click outside the selection selects just that row, as in Eclipse
          const sel = useTreeSelection.getState();
          if (!sel.paths.includes(node.path)) sel.set({ paths: [node.path], anchor: node.path });
          onMenu(e.clientX, e.clientY, node);
        }}
        className={clsx(
          "group flex items-center gap-1.5 pr-2 py-0.5 cursor-pointer hover:bg-bg-hover outline-none",
          isActive && !selected && "bg-bg-hover text-fg font-medium",
          selected && "bg-accent/15 text-fg",
          dropTarget && "bg-accent/25 outline outline-1 outline-accent/60 -outline-offset-1",
          (internal || locked) && "opacity-60",
          locked && "cursor-default"
        )}
        style={{ paddingLeft: 8 + depth * 12 }}
        title={tooltip}
      >
        {locked ? (
          <span className="w-4 flex items-center justify-center text-warn shrink-0">
            <Lock size={12} />
          </span>
        ) : isDir ? (
          <span className="w-4 flex items-center justify-center text-fg-muted shrink-0">
            {loading ? <Loader2 size={12} className="animate-spin" /> : open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </span>
        ) : (
          <FileIcon name={node.name} size={15} />
        )}
        <span className={clsx("truncate flex-1", diag && diag.errors > 0 ? "text-error" : diag && diag.warnings > 0 ? "text-warn" : undefined)}>{node.name}</span>
        {diag && (diag.errors > 0 || diag.warnings > 0) && (
          <span
            className={clsx(
              "text-[10px] font-mono tabular-nums px-1 rounded shrink-0",
              diag.errors > 0 ? "bg-error/15 text-error" : "bg-warn/15 text-warn"
            )}
            title={`${diag.errors} error(s), ${diag.warnings} warning(s)`}
          >
            {diag.errors > 0 ? `×${diag.errors}` : `!${diag.warnings}`}
          </span>
        )}
        {note ? (
          <span className={clsx("text-[11px] shrink-0 truncate max-w-[45%]", locked ? "text-warn" : "text-fg-muted")}>{note.label}</span>
        ) : (
          node.hidden && depth === 0 && <span className="text-[11px] text-fg-muted shrink-0">hidden</span>
        )}
      </div>
      {isDir && !locked && open && (
        <div role="group" className="relative">
          <div
            className="absolute top-0 bottom-0 w-px bg-border/80 pointer-events-none"
            style={{ left: 15 + depth * 12 }}
          />
          {(() => {
            // A folder full of timestamped runs is drawn as one row per kind, newest first, ten at a time.
            const { plain, groups } = groupRuns(sortProjectFirst(children, showHidden || node.hidden === true || lazy));
            return (
              <>
                {groups.map((g) => (
                  <RunGroupRow key={g.prefix} group={g} depth={depth + 1} collapseSeq={collapseSeq} showHidden={showHidden} onMenu={onMenu} />
                ))}
                {plain.map((child) => (
                  <Node key={child.path} node={child} depth={depth + 1} collapseSeq={collapseSeq} showHidden={showHidden} onMenu={onMenu} />
                ))}
              </>
            );
          })()}
          {loadError && (
            <div className="text-error text-[11px] break-words" style={{ paddingLeft: 24 + depth * 12 }}>
              {loadError}
            </div>
          )}
          {loaded?.truncated && (
            <div className="text-fg-muted text-[11px]" style={{ paddingLeft: 24 + depth * 12 }}>
              Only the first {loaded.nodes.length} entries are listed.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** One kind of run (`run`, `covenant`, `probe-silver`…): folded, then its runs newest first, ten more at a time. */
function RunGroupRow({
  group,
  depth,
  collapseSeq,
  showHidden,
  onMenu
}: {
  group: RunGroup<TreeNode>;
  depth: number;
  collapseSeq: number;
  showHidden: boolean;
  onMenu: (x: number, y: number, n: TreeNode) => void;
}) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(RUN_PAGE);
  useEffect(() => {
    if (collapseSeq > 0) setOpen(false);
  }, [collapseSeq]);
  const total = group.items.length;
  const left = total - shown;
  return (
    <div role="none">
      <div
        role="treeitem"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " " || (e.key === "ArrowRight" && !open) || (e.key === "ArrowLeft" && open)) {
            e.preventDefault();
            setOpen((o) => !o);
          }
        }}
        className="flex items-center gap-1.5 pr-2 py-0.5 cursor-pointer hover:bg-bg-hover outline-none"
        style={{ paddingLeft: 8 + depth * 12 }}
        title={`${total} folders named ${group.prefix}-<time>, newest first. Only how the list is drawn: nothing is moved.`}
      >
        <span className="w-4 flex items-center justify-center text-fg-muted shrink-0">{open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</span>
        <span className="truncate flex-1">{group.prefix}</span>
        <span className="text-[11px] text-fg-muted shrink-0 tabular-nums">
          {total} · last {runDate(group.items[0].at)}
        </span>
      </div>
      {open && (
        <div role="group">
          {group.items.slice(0, shown).map(({ node, at }) => (
            <div key={node.path} title={`${node.name} · ${runDate(at)}`}>
              <Node node={node} depth={depth + 1} collapseSeq={collapseSeq} showHidden={showHidden} onMenu={onMenu} />
            </div>
          ))}
          {left > 0 && (
            <button
              type="button"
              onClick={() => setShown((s) => s + RUN_PAGE)}
              className="text-[11px] text-accent hover:underline cursor-pointer py-0.5"
              style={{ paddingLeft: 24 + (depth + 1) * 12 }}
            >
              Show {Math.min(RUN_PAGE, left)} more ({left} left)
            </button>
          )}
        </div>
      )}
    </div>
  );
}

type ContextEntry =
  | "sep"
  | {
      id: string;
      label: string;
      shortcut?: string;
      icon: React.ReactNode;
      danger?: boolean;
      run?: () => void;
      children?: ContextEntry[];
    };

/**
 * Eclipse-style Project Explorer context menu with cascading submenus:
 *   New > [File, Folder, SQL File | SilverScript Contract, Covenant 1:N, Covenant 1:1, Escrow, Timelock | Class, Interface, Enum, Record, Test Suite | Other…]
 *   Show In > [Terminal, Deploy & Run, Index, Lineage Graph, Covenant Graph]
 *   Run As > [Compile SilverScript, Compile & Deploy, Audit Security, Vitest Suite]
 *   Debug As > [Vitest Debugger]
 */
function ContextMenu({ menu, onClose }: { menu: MenuState; onClose: () => void }) {
  const engine = useEngine();
  const [activeSubmenu, setActiveSubmenu] = useState<string | null>("new");
  const n = menu.node;
  const selection = useTreeSelection((s) => s.paths);
  const multi = n.path !== "" && selection.length > 1 && selection.includes(n.path) ? selection : null;
  const isSil = n.type === "file" && n.name.endsWith(".sil");
  const isTest = n.type === "file" && /\.(test|spec)\.[cm]?[jt]sx?$/.test(n.name);
  const isDeploy = n.type === "file" && /silverDeploy-.*\.json$/.test(n.name);
  const targetFolder = n.type === "dir" ? n.path : n.path.includes("/") ? n.path.slice(0, n.path.lastIndexOf("/")) : "";
  const fm = (method: string, ...args: unknown[]) => void engine.call("fileManager", method, ...args);

  const compile = async (thenDeploy: boolean) => {
    await engine.call("fileManager", "open", n.path);
    const result = await engine.get<CompilerPlugin>("silverCompiler").compile(n.path);
    if (thenDeploy && result.ok) openDeployRun("silver");
  };

  const newSubmenu: ContextEntry[] = [
    {
      id: "new-file",
      label: "File",
      icon: <EclipseTypeBadge text="FILE" tone="slate" />,
      run: () => openNewArtifactWizard({ folder: targetFolder, templateId: "empty-file" })
    },
    {
      id: "new-folder",
      label: "Folder",
      icon: <EclipseTypeBadge text="DIR" tone="amber" />,
      run: () => openNewArtifactWizard({ folder: targetFolder, templateId: "folder" })
    },
    {
      id: "new-sql",
      label: "SQL File",
      icon: <EclipseTypeBadge text="SQL" tone="sky" />,
      run: () => openNewArtifactWizard({ folder: targetFolder || "queries", templateId: "sql-file" })
    },
    "sep",
    {
      id: "new-silver-basic",
      label: "SilverScript Contract",
      icon: <EclipseTypeBadge text="S" tone="green" />,
      run: () => openNewArtifactWizard({ folder: targetFolder || "contracts", templateId: "silver-basic" })
    },
    {
      id: "new-covenant-1-n",
      label: "Covenant 1:N (Splitter)",
      icon: <EclipseTypeBadge text="1:N" tone="teal" />,
      run: () => openNewArtifactWizard({ folder: targetFolder || "contracts", templateId: "covenant-1-n" })
    },
    {
      id: "new-covenant-1-1",
      label: "Covenant 1:1 (Vault)",
      icon: <EclipseTypeBadge text="1:1" tone="sky" />,
      run: () => openNewArtifactWizard({ folder: targetFolder || "contracts", templateId: "covenant-1-1" })
    },
    {
      id: "new-covenant-escrow",
      label: "Escrow 2-of-3 Covenant",
      icon: <EclipseTypeBadge text="E" tone="amber" />,
      run: () => openNewArtifactWizard({ folder: targetFolder || "contracts", templateId: "covenant-escrow" })
    },
    {
      id: "new-covenant-timelock",
      label: "Timelock Covenant",
      icon: <EclipseTypeBadge text="T" tone="blue" />,
      run: () => openNewArtifactWizard({ folder: targetFolder || "contracts", templateId: "covenant-timelock" })
    },
    "sep",
    {
      id: "new-ts-class",
      label: "Class",
      icon: <EclipseTypeBadge text="C" tone="green" />,
      run: () => openNewArtifactWizard({ folder: targetFolder || "scripts", templateId: "ts-class" })
    },
    {
      id: "new-ts-interface",
      label: "Interface",
      icon: <EclipseTypeBadge text="I" tone="purple" />,
      run: () => openNewArtifactWizard({ folder: targetFolder || "scripts", templateId: "ts-interface" })
    },
    {
      id: "new-ts-enum",
      label: "Enum",
      icon: <EclipseTypeBadge text="E" tone="amber" />,
      run: () => openNewArtifactWizard({ folder: targetFolder || "scripts", templateId: "ts-enum" })
    },
    {
      id: "new-ts-record",
      label: "Record",
      icon: <EclipseTypeBadge text="R" tone="gold" />,
      run: () => openNewArtifactWizard({ folder: targetFolder || "scripts", templateId: "ts-record" })
    },
    {
      id: "new-ts-test",
      label: "Test Suite",
      icon: <EclipseTypeBadge text="T" tone="teal" />,
      run: () => openNewArtifactWizard({ folder: targetFolder || "test", templateId: "ts-contract-test" })
    },
    "sep",
    {
      id: "new-other",
      label: "Other…",
      shortcut: "Ctrl+N",
      icon: <Sparkles size={13} className="text-accent" />,
      run: () => openNewArtifactWizard({ folder: targetFolder })
    }
  ];

  const showInSubmenu: ContextEntry[] = [
    {
      id: "show-terminal",
      label: "Local Terminal",
      icon: <TerminalSquare size={13} className="text-accent" />,
      run: () => {
        useIde.getState().setTerminalOpen(true);
        useIde.getState().requestTerminal();
      }
    },
    {
      id: "show-deploy",
      label: "Deploy & Run",
      icon: <Rocket size={13} className="text-accent" />,
      run: () => openDeployRun()
    },
    {
      id: "show-index",
      label: "Index (Query Store)",
      icon: <ExternalLink size={13} className="text-fg-muted" />,
      run: () => void engine.call("queryIndex", "open")
    },
    {
      id: "show-lineage",
      label: "Lineage Graph",
      icon: <ExternalLink size={13} className="text-fg-muted" />,
      run: () => void engine.call("lineage", "open")
    },
    {
      id: "show-covenant",
      label: "Covenant Graph",
      icon: <ExternalLink size={13} className="text-fg-muted" />,
      run: () => void engine.call("covenant", "open")
    }
  ];

  const runAsSubmenu: ContextEntry[] = [];
  if (isSil) {
    runAsSubmenu.push(
      {
        id: "run-compile",
        label: "1 SilverScript Compiler",
        shortcut: "Ctrl+Enter",
        icon: <Hammer size={13} className="text-accent" />,
        run: () => void compile(false)
      },
      {
        id: "run-deploy",
        label: "2 Compile & Deploy…",
        icon: <Rocket size={13} className="text-ok" />,
        run: () => void compile(true)
      },
      {
        id: "run-audit",
        label: "3 SilverScript Security Audit",
        icon: <ShieldAlert size={13} className="text-warn" />,
        run: () => void engine.get<CompilerPlugin>("silverCompiler").audit(n.path)
      }
    );
  }
  if (isTest) {
    runAsSubmenu.push({
      id: "run-vitest",
      label: "1 Vitest Test Suite",
      icon: <Play size={13} className="text-ok" />,
      run: () => void engine.call("tests", "runFile", n.path)
    });
  }
  runAsSubmenu.push({
    id: "run-all-tests",
    label: "Run All Workspace Tests",
    icon: <Play size={13} className="text-fg-muted" />,
    run: () => void engine.call("tests", "run")
  });

  const entries: ContextEntry[] = [
    {
      id: "new",
      label: "New",
      icon: <FilePlus2 size={13} className="text-accent" />,
      children: newSubmenu
    }
  ];

  if (n.type === "file") {
    entries.push({
      id: "open",
      label: "Open",
      shortcut: "Enter",
      icon: <FileIcon name={n.name} size={13} />,
      run: () => fm("open", n.path)
    });
  }

  entries.push({
    id: "show-in",
    label: "Show In",
    shortcut: "Alt+Shift+W",
    icon: <ExternalLink size={13} />,
    children: showInSubmenu
  });

  if (isDeploy) {
    entries.push(
      "sep",
      {
        id: "load-deployed",
        label: "Load as Deployed Contract",
        icon: <PackageOpen size={13} className="text-accent" />,
        run: () => {
          void engine.get<SilverPlugin>("silverContracts").loadDeployRecord(n.path);
          openDeployRun("silver");
        }
      }
    );
  }

  if (n.path) {
    entries.push(
      "sep",
      {
        id: "copy-path",
        label: "Copy Path",
        shortcut: "Ctrl+C",
        icon: <Copy size={13} />,
        run: () => void copyText(n.path)
      },
      {
        id: "rename",
        label: "Rename…",
        shortcut: "F2",
        icon: <Pencil size={13} />,
        run: async () => {
          const to = await promptDialog(`Rename ${n.path} to:`, n.path, { title: "Rename", confirmLabel: "Rename" });
          if (to && to !== n.path) fm("rename", n.path, to);
        }
      },
      {
        id: "delete",
        label: "Delete",
        shortcut: "Delete",
        icon: <Trash2 size={13} />,
        danger: true,
        run: async () => {
          await deletePaths(engine, [n.path]);
        }
      }
    );
  }

  entries.push(
    "sep",
    {
      id: "refresh",
      label: "Refresh",
      shortcut: "F5",
      icon: <RefreshCw size={13} />,
      run: () => fm("refresh")
    },
    "sep",
    {
      id: "run-as",
      label: "Run As",
      icon: <Play size={13} className="text-ok" />,
      children: runAsSubmenu
    }
  );

  if (isTest) {
    entries.push({
      id: "debug-as",
      label: "Debug As",
      icon: <Bug size={13} className="text-warn" />,
      children: [
        {
          id: "debug-vitest",
          label: "1 Vitest Test Debugger",
          shortcut: "F5",
          icon: <Bug size={13} className="text-warn" />,
          run: () => void engine.call("debug", "debugFile", n.path).catch((e: unknown) => engine.call("console", "error", String(e)))
        }
      ]
    });
  }

  if (multi) {
    entries.splice(0, entries.length,
      {
        id: "copy-paths",
        label: "Copy Paths",
        icon: <Copy size={13} />,
        run: () => void copyText(multi.join("\n"))
      },
      {
        id: "move",
        label: "Move to folder…",
        icon: <FolderPlus size={13} />,
        run: () => void movePaths(engine, multi)
      },
      "sep",
      {
        id: "delete",
        label: `Delete ${topLevelPaths(multi).length} items`,
        shortcut: "Delete",
        icon: <Trash2 size={13} />,
        danger: true,
        run: () => void deletePaths(engine, multi)
      }
    );
  }

  const menuWidth = 196;
  const subWidth = 190;
  const x = Math.min(menu.x, Math.max(8, window.innerWidth - menuWidth - 16));
  const y = Math.min(menu.y, Math.max(8, window.innerHeight - 320));
  const openRight = x + menuWidth + subWidth + 12 <= window.innerWidth;

  return (
    <ul
      role="menu"
      aria-label={multi ? `Actions for ${multi.length} selected items` : `Actions for ${n.name}`}
      className="fixed z-50 w-max min-w-[172px] max-w-[240px] rounded border border-border bg-bg-elev shadow-2xl py-0.5 text-[12px] select-none"
      style={{ left: x, top: y }}
      onClick={(e) => e.stopPropagation()}
    >
      {multi ? (
        <li role="presentation" className="px-2.5 py-[3px] text-[12px] text-fg-muted border-b border-border/60 mb-0.5">
          {multi.length} items selected
        </li>
      ) : n.path && (
        <li role="presentation" className="px-2.5 py-[3px] text-[12px] font-mono text-fg-muted border-b border-border/60 mb-0.5 truncate">
          {n.type === "dir" ? `📁 ${n.path}/` : n.path}
        </li>
      )}
      {entries.map((it, i) =>
        it === "sep" ? (
          <li key={`sep-${i}`} role="separator" className="my-0.5 border-t border-border" />
        ) : (
          <li
            key={it.id}
            role="none"
            className="relative"
            onMouseEnter={() => setActiveSubmenu(it.children ? it.id : null)}
          >
            <button
              type="button"
              role="menuitem"
              aria-haspopup={it.children ? "menu" : undefined}
              aria-expanded={it.children ? activeSubmenu === it.id : undefined}
              onClick={() => {
                if (it.children) {
                  setActiveSubmenu(it.id);
                  return;
                }
                onClose();
                it.run?.();
              }}
              className={clsx(
                "w-full text-left px-2.5 py-[3px] flex items-center justify-between gap-4 whitespace-nowrap cursor-pointer hover:bg-bg-hover",
                activeSubmenu === it.id && it.children && "bg-bg-hover",
                it.danger ? "text-error" : "text-fg"
              )}
            >
              <span className="flex items-center gap-2 min-w-0 truncate">
                {it.icon}
                <span className="truncate">{it.label}</span>
              </span>
              <span className="flex items-center gap-1 shrink-0 text-[12px] text-fg-muted">
                {it.shortcut && <span>{it.shortcut}</span>}
                {it.children && <ChevronRight size={12} />}
              </span>
            </button>

            {it.children && activeSubmenu === it.id && (
              <ul
                role="menu"
                aria-label={`${it.label} submenu`}
                className="absolute top-0 w-max min-w-[162px] max-w-[240px] rounded border border-border bg-bg-elev shadow-2xl py-0.5 text-[12px] z-50"
                style={openRight ? { left: "100%", marginLeft: 2 } : { right: "100%", marginRight: 2 }}
              >
                {it.children.map((sub, si) =>
                  sub === "sep" ? (
                    <li key={`subsep-${si}`} role="separator" className="my-0.5 border-t border-border" />
                  ) : (
                    <li key={sub.id} role="none">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onClose();
                          sub.run?.();
                        }}
                        className="w-full text-left px-2.5 py-[3px] flex items-center justify-between gap-4 whitespace-nowrap cursor-pointer hover:bg-bg-hover text-fg"
                      >
                        <span className="flex items-center gap-2 min-w-0 truncate">
                          {sub.icon}
                          <span className="truncate">{sub.label}</span>
                        </span>
                        {sub.shortcut && <span className="text-[12px] text-fg-muted shrink-0">{sub.shortcut}</span>}
                      </button>
                    </li>
                  )
                )}
              </ul>
            )}
          </li>
        )
      )}
    </ul>
  );
}
