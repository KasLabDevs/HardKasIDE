import { BUILTIN_THEMES } from "@/editor/builtinThemes";
import clsx from "clsx";
import { ChevronDown, ChevronRight, Search, ToggleLeft, ToggleRight, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/api/client";
import { AssistantSettings } from "@/panels/AssistantPanel";
import { NodeChoiceCard } from "@/panels/NodeChoiceCard";
import { AboutSection, LayoutSection, ServersSection, UpdatesSection, WorkspaceSection } from "@/panels/SettingsPanel";
import { useEnv } from "@/store/env";
import { useEngine } from "@/engine/context";
import type { DebugPlugin } from "@/plugins/debug";
import type { VsxPlugin } from "@/plugins/vsx";
import { useDebug } from "@/store/debug";
import { DEFAULT_ZOOM, ENVIRONMENTS, envOf, MAX_ZOOM, MIN_ZOOM, useIde } from "@/store/ide";
import { useVsx } from "@/store/vsx";
import { useWorkbenchPrefs } from "@/store/workbenchPrefs";
import { showGettingStarted } from "@/shell/actions";
import { usePreferences, type PreferencePage } from "@/store/preferences";
import { confirmDialog } from "@/utils/dialog";

interface PageDef {
  id: PreferencePage;
  label: string;
  /** The tree node this page sits under (none: a top-level node). */
  parent?: string;
  /** Words the filter box matches besides the label. */
  keywords: string;
  title: string;
  description: string;
}

/** The category tree, Eclipse-style: groups on the left, one page on the right. */
const GROUPS: { id: string; label: string }[] = [
  { id: "ide", label: "General" },
  { id: "kaspa", label: "Kaspa" },
  { id: "tools", label: "Tools" }
];

const PAGES: PageDef[] = [
  { id: "general", parent: "ide", label: "Workspace", keywords: "workspace project folder config servers ports dev-server explorer hidden files node_modules getting started guide", title: "Workspace", description: "The open project, the Explorer and the servers this IDE talks to." },
  { id: "appearance", parent: "ide", label: "Appearance", keywords: "layout zoom panels reset size theme color colour dark", title: "Appearance", description: "Color theme, zoom and panel layout." },
  { id: "updates", parent: "ide", label: "Updates", keywords: "version cli update release", title: "Updates", description: "IDE and HardKas CLI versions." },
  { id: "environment", parent: "kaspa", label: "Environment", keywords: "environment target network simulator localnet testnet tn10", title: "Environment", description: "Where transactions run: the Simulator, the Local node or testnet." },
  { id: "kaspaNode", parent: "kaspa", label: "Kaspa node", keywords: "node rusty-kaspa custom image branch build docker official fork", title: "Kaspa node", description: "Which Kaspa node the Local node runs: the official release, or a custom build." },
  { id: "rustyKaspa", parent: "kaspa", label: "rusty-kaspa source", keywords: "rusty-kaspa folder source cargo test bench target build disk", title: "rusty-kaspa source", description: "Your own rusty-kaspa copy: built into a custom node, and where cargo test and cargo bench run." },
  { id: "localNode", parent: "kaspa", label: "Local node", keywords: "miner mining auto blocks simnet", title: "Local node", description: "How the Local node gets its blocks." },
  { id: "compiler", parent: "tools", label: "SilverScript compiler", keywords: "silverc compile auto save sil", title: "SilverScript compiler", description: "When contracts are compiled." },
  { id: "debugger", parent: "tools", label: "Debugger", keywords: "debug tests exceptions pause breakpoints", title: "Debugger", description: "How tests run under the debugger." },
  { id: "assistant", parent: "tools", label: "Assistant", keywords: "ai model provider api key opencode anthropic openai chatgpt docs fallback", title: "Assistant", description: "Model and provider of the assistant." },
  { id: "extensions", parent: "tools", label: "Extensions", keywords: "plugins third-party vsx npm", title: "Extensions", description: "What extensions may be installed and run." },
  { id: "about", parent: "ide", label: "About", keywords: "about hardkas ide", title: "About", description: "" }
];

/**
 * Preferences, in a window of its own like Eclipse's Window > Preferences: a filterable category tree on the left,
 * the chosen page on the right. Most settings apply as soon as they are changed; a change that needs an action (switching
 * the Kaspa node) waits for Save, and closing with it unsaved asks first.
 */
export function PreferencesDialog() {
  const open = usePreferences((s) => s.open);
  const page = usePreferences((s) => s.page);
  const setPage = usePreferences((s) => s.setPage);
  const closeNow = usePreferences((s) => s.close);
  const pending = usePreferences((s) => s.pending);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [warnClose, setWarnClose] = useState(false);
  // Nothing waiting any more (saved, or the page left): no warning either.
  useEffect(() => {
    if (!pending) setWarnClose(false);
  }, [pending]);
  // Closing with a change not saved yet: say so once; a second Close discards it.
  const close = () => {
    if (pending && !warnClose) {
      setWarnClose(true);
      return;
    }
    setWarnClose(false);
    setSaveError(null);
    closeNow();
  };
  const save = async () => {
    if (!pending) return;
    setSaving(true);
    setSaveError(null);
    setWarnClose(false);
    try {
      await pending.save();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };
  const [filter, setFilter] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const filterRef = useRef<HTMLInputElement>(null);
  const openPreferences = usePreferences((s) => s.openPreferences);

  // Ctrl+, (Cmd+, on macOS) opens Preferences from anywhere, as in most desktop apps
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key === ",") {
        e.preventDefault();
        openPreferences();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openPreferences]);

  useEffect(() => {
    if (!open) return;
    setFilter("");
    const t = setTimeout(() => filterRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [open]);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? PAGES.filter((p) => `${p.label} ${p.keywords}`.toLowerCase().includes(q)) : PAGES;
  }, [filter]);

  if (!open) return null;
  const current = PAGES.find((p) => p.id === page) ?? PAGES[0];

  return (
    <div
      className="fixed inset-0 z-[900] grid place-items-center bg-black/50 backdrop-blur-[1px]"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
      }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="prefs-title" className="w-[880px] max-w-[96vw] h-[600px] max-h-[92vh] flex flex-col rounded-md border border-border bg-bg-panel shadow-2xl text-xs">
        <div className="flex items-center justify-between px-3 py-2 border-b border-border">
          <div id="prefs-title" className="text-sm font-semibold text-fg">
            Preferences
          </div>
          <button type="button" onClick={close} aria-label="Close preferences" className="p-1 rounded text-fg-muted hover:text-fg hover:bg-bg-hover cursor-pointer">
            <X size={14} />
          </button>
        </div>

        <div className="flex flex-1 min-h-0">
          {/* ---------------------------------------------------------------- category tree */}
          <nav aria-label="Preference categories" className="w-52 shrink-0 border-r border-border flex flex-col min-h-0">
            <div className="p-2 border-b border-border">
              <div className="relative">
                <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-fg-muted" />
                <input ref={filterRef} className="input !pl-6" placeholder="type filter text" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter preferences" />
              </div>
            </div>
            <ul role="tree" className="flex-1 overflow-auto py-1">
              {GROUPS.map((g) => {
                const children = visible.filter((p) => p.parent === g.id);
                if (children.length === 0) return null;
                const isOpen = filter.trim() !== "" || !collapsed[g.id];
                return (
                  <li key={g.id} role="treeitem" aria-expanded={isOpen}>
                    <button
                      type="button"
                      className="w-full flex items-center !justify-start gap-1 px-2 py-1 text-left text-fg hover:bg-bg-hover cursor-pointer"
                      onClick={() => setCollapsed((c) => ({ ...c, [g.id]: !c[g.id] }))}
                    >
                      {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />} {g.label}
                    </button>
                    {isOpen && (
                      <ul role="group">
                        {children.map((p) => (
                          <li key={p.id} role="treeitem" aria-selected={p.id === current.id}>
                            <button
                              type="button"
                              onClick={() => setPage(p.id)}
                              className={clsx("w-full text-left pl-7 pr-2 py-1 cursor-pointer", p.id === current.id ? "bg-bg-hover text-accent" : "text-fg-muted hover:text-fg hover:bg-bg-hover")}
                            >
                              {p.label}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
              {visible.length === 0 && <li className="px-3 py-2 text-fg-muted">No preference matches.</li>}
            </ul>
          </nav>

          {/* ---------------------------------------------------------------- page */}
          <section aria-labelledby="prefs-page-title" className="flex-1 min-w-0 flex flex-col min-h-0">
            <div className="px-4 py-2.5 border-b border-border">
              <h2 id="prefs-page-title" className="text-[13px] font-semibold text-fg">
                {current.title}
              </h2>
              {current.description && <p className="text-fg-muted mt-0.5">{current.description}</p>}
            </div>
            <div className="flex-1 overflow-auto p-4 space-y-4">
              <PageBody page={current.id} onClose={close} />
            </div>
          </section>
        </div>

        <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-border bg-bg/40 rounded-b-md">
          <span className={clsx("min-w-0 truncate", saveError || warnClose ? "text-warn" : "text-fg-muted")} title={saveError ?? pending?.label}>
            {saveError ?? (warnClose && pending ? `Not saved: ${pending.label}. Save it, or Close again to discard.` : pending ? `Not saved yet: ${pending.label}` : "Changes apply right away.")}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button type="button" className="btn-primary" disabled={!pending || saving} onClick={() => void save()}>
              {saving ? "Saving…" : "Save"}
            </button>
            <button type="button" className="btn-ghost" onClick={close}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function PageBody({ page, onClose }: { page: PreferencePage; onClose: () => void }) {
  switch (page) {
    case "general":
      return (
        <>
          <WorkspaceSection />
          <ExplorerSection />
          <ServersSection />
        </>
      );
    case "appearance":
      return (
        <>
          <ThemeSection />
          <ZoomSection />
          <LayoutSection />
        </>
      );
    case "updates":
      return <UpdatesSection />;
    case "environment":
      return <EnvironmentSection />;
    case "kaspaNode":
      return <NodeChoiceCard />;
    case "rustyKaspa":
      return <RustyKaspaSection />;
    case "localNode":
      return <AutoMineSection />;
    case "compiler":
      return <CompilerSection />;
    case "debugger":
      return <DebuggerSection />;
    case "assistant":
      return (
        <div className="-m-4 flex flex-col">
          <AssistantSettings onClose={onClose} />
        </div>
      );
    case "extensions":
      return <ThirdPartySection />;
    case "about":
      return <AboutSection />;
  }
}

function ZoomSection() {
  const zoom = useIde((s) => s.zoom);
  const setZoom = useIde((s) => s.setZoom);
  return (
    <div>
      <div className="label">Zoom</div>
      <div className="flex items-center gap-2">
        <button type="button" className="btn-ghost" disabled={zoom <= MIN_ZOOM} onClick={() => setZoom(zoom - 10)} aria-label="Zoom out">
          −
        </button>
        <span className="tabular-nums w-12 text-center">{zoom}%</span>
        <button type="button" className="btn-ghost" disabled={zoom >= MAX_ZOOM} onClick={() => setZoom(zoom + 10)} aria-label="Zoom in">
          +
        </button>
        <button type="button" className="btn-ghost" disabled={zoom === DEFAULT_ZOOM} onClick={() => setZoom(DEFAULT_ZOOM)}>
          Reset
        </button>
      </div>
    </div>
  );
}

function AutoMineSection() {
  const autoMine = useEnv((s) => s.autoMine);
  const setAutoMine = useEnv((s) => s.setAutoMine);
  return (
    <div>
      <div className="label">Mining</div>
      <label className="flex items-start gap-2 cursor-pointer">
        <input type="checkbox" className="mt-0.5 shrink-0" checked={autoMine} onChange={(e) => setAutoMine(e.target.checked)} />
        <span>
          <span className="text-fg">Mine automatically when something is sent</span>
          <span className="block text-fg-muted">On the Local node, a short burst of blocks after each send, so it confirms without leaving the miner running. The miner controls are in the Servers view.</span>
        </span>
      </label>
    </div>
  );
}

function ThirdPartySection() {
  // Open VSX and npm / URL plugins run code nobody reviewed: the server keeps them off until the user turns them on.
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    api.settings.get().then((s) => setOn(s.thirdPartyExtensions)).catch(() => setOn(false));
  }, []);
  const toggle = async (next: boolean) => {
    if (
      next &&
      !(await confirmDialog(
        "Turn on third-party extensions?\n\nOpen VSX extensions and plugins from npm or a URL are code that the HardKas team has not reviewed. Plugins run in a sandbox and ask before they use the IDE, but install only what you trust.\n\nThe IDE reloads to load them.",
        { title: "Third-party extensions", confirmLabel: "Turn on" }
      ))
    )
      return;
    const s = await api.settings.set({ thirdPartyExtensions: next });
    setOn(s.thirdPartyExtensions);
    location.reload();
  };
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-fg">Third-party extensions</span>
        {on !== null && (
          <button
            type="button"
            onClick={() => void toggle(!on)}
            aria-pressed={on}
            aria-label={on ? "Turn off third-party extensions" : "Turn on third-party extensions"}
            className={clsx("cursor-pointer", on ? "text-accent" : "text-fg-muted hover:text-fg")}
          >
            {on ? <ToggleRight size={20} /> : <ToggleLeft size={20} />}
          </button>
        )}
      </div>
      <div className="text-fg-muted mt-1">
        {on
          ? "On: Open VSX extensions and plugins from npm or a URL can be installed and run."
          : "Off: Open VSX extensions and plugins from npm or a URL are not installed or run. The built-in views and the bundled example plugins work as usual."}
      </div>
      <div className="text-fg-muted mt-2">Installing and removing extensions is in the Plugin manager.</div>
    </div>
  );
}

/** A checkbox row: the setting, and one line on what it does. */
function CheckRow({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex items-start gap-2 cursor-pointer">
      <input type="checkbox" className="mt-0.5 shrink-0" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="text-fg">{label}</span>
        <span className="block text-fg-muted">{hint}</span>
      </span>
    </label>
  );
}

function ExplorerSection() {
  const showHidden = useWorkbenchPrefs((s) => s.showHiddenFiles);
  const setShowHidden = useWorkbenchPrefs((s) => s.setShowHiddenFiles);
  return (
    <div className="space-y-2">
      <div className="label">Explorer</div>
      <CheckRow
        checked={showHidden}
        onChange={setShowHidden}
        label="Show hidden folders"
        hint="node_modules, dist, coverage and other build folders. Same as the eye button in the Explorer."
      />
      <div className="flex items-center justify-between gap-2">
        <span className="text-fg-muted">The getting-started guide, if you hid it.</span>
        <button type="button" className="btn-ghost" onClick={() => void showGettingStarted()}>
          Show the guide
        </button>
      </div>
    </div>
  );
}

function ThemeSection() {
  const engine = useEngine();
  const vsx = engine.get<VsxPlugin>("vsx");
  const activeTheme = useVsx((s) => s.activeTheme);
  const applyUi = useVsx((s) => s.applyUi);
  useVsx((s) => s.installed); // re-render when extensions (and their themes) change
  useEffect(() => {
    void vsx.refresh().catch(() => undefined);
  }, [vsx]);
  const themes = vsx.themes();
  return (
    <div className="space-y-1">
      <label htmlFor="prefs-color-theme" className="label">
        Color theme
      </label>
      <select id="prefs-color-theme" className="input" value={activeTheme ?? ""} onChange={(e) => void vsx.applyTheme(e.target.value || null)}>
        <option value="">HardKas dark (built in)</option>
        {BUILTIN_THEMES.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label} (built in)
          </option>
        ))}
        {themes.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label} · {t.ext.displayName}
          </option>
        ))}
      </select>
      <div className="text-fg-muted">The built-in themes keep the Kaspa green.</div>
      {themes.length > 0 ? (
        <label className="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={applyUi} onChange={(e) => void vsx.setApplyUi(e.target.checked)} />
          <span>Also recolor the IDE with the theme's workbench colors</span>
        </label>
      ) : (
        <div className="text-fg-muted">More themes come from Open VSX extensions, installed in the Plugin manager.</div>
      )}
    </div>
  );
}

function EnvironmentSection() {
  const target = useIde((s) => s.target);
  const setTarget = useIde((s) => s.setTarget);
  const current = envOf(target);
  return (
    <div className="space-y-1">
      <label htmlFor="prefs-env-select" className="label">
        Environment
      </label>
      <select id="prefs-env-select" className="input" value={target} onChange={(e) => setTarget(e.target.value as typeof target)}>
        {ENVIRONMENTS.map((e) => (
          <option key={e.id} value={e.id}>
            {e.label} · {e.networkId}
          </option>
        ))}
      </select>
      <div className="text-fg-muted">{current.description}</div>
      <div className="text-fg-muted">
        HardKas CLI: <code>--target {current.id}</code> · <code>--network {current.networkId}</code>. Same choice as in the Servers view.
      </div>
    </div>
  );
}

function CompilerSection() {
  const autoCompile = useWorkbenchPrefs((s) => s.autoCompile);
  const setAutoCompile = useWorkbenchPrefs((s) => s.setAutoCompile);
  return (
    <CheckRow
      checked={autoCompile}
      onChange={setAutoCompile}
      label="Auto-compile on save"
      hint="A .sil contract is saved and compiled with silverc as you edit it, instead of only being checked. Same as the box in the compiler view."
    />
  );
}

function DebuggerSection() {
  const engine = useEngine();
  const debug = engine.get<DebugPlugin>("debug");
  const pauseOnExceptions = useDebug((s) => s.pauseOnExceptions);
  return (
    <CheckRow
      checked={pauseOnExceptions !== "none"}
      onChange={(v) => void debug.setPauseOnExceptions(v ? "all" : "none")}
      label="Pause when an exception is thrown"
      hint="While a test runs under the debugger, it stops where the exception is thrown. Same as the box in the Tests view."
    />
  );
}
function RustyKaspaSection() {
  const folder = useWorkbenchPrefs((s) => s.rustyKaspaFolder);
  const setFolder = useWorkbenchPrefs((s) => s.setRustyKaspaFolder);
  const targetDir = useWorkbenchPrefs((s) => s.cargoTargetDir);
  const setTargetDir = useWorkbenchPrefs((s) => s.setCargoTargetDir);
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor="prefs-rk-folder" className="label">
          rusty-kaspa folder
        </label>
        <input id="prefs-rk-folder" className="input font-mono" placeholder={"C:\\Users\\me\\rusty-kaspa"} value={folder} onChange={(e) => setFolder(e.target.value)} />
        <div className="text-fg-muted mt-0.5">A git checkout of rusty-kaspa with your changes. Kaspa node can build it into a custom node, and the rusty-kaspa tests view runs cargo test / bench in it.</div>
      </div>
      <div>
        <label htmlFor="prefs-cargo-target" className="label">
          Build folder for cargo test / bench (CARGO_TARGET_DIR)
        </label>
        <input id="prefs-cargo-target" className="input font-mono" placeholder={"D:\\cargo-target\\rusty-kaspa (empty: inside the folder)"} value={targetDir} onChange={(e) => setTargetDir(e.target.value)} />
        <div className="text-fg-muted mt-0.5">cargo writes several GB here. Put it on a disk with room. The custom node build runs inside Docker and uses Docker&apos;s own disk.</div>
      </div>
    </div>
  );
}