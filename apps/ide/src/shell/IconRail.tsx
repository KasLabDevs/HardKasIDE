import { useEffect } from "react";
import clsx from "clsx";
import { ListTree, PanelLeft, Settings, Sparkles, TerminalSquare } from "lucide-react";
import { useEngine, useEngineVersion } from "@/engine/context";
import type { Plugin } from "@/engine/engine";
import { useIde, VIEW_PREFIX } from "@/store/ide";
import { isCustomNode, useNodeChoice } from "@/store/nodeChoice";
import { usePreferences } from "@/store/preferences";

const PINNED_BOTTOM_PLUGINS = new Set(["assistant", "settings"]);
/** Plugins that belong with the files rather than with HardKas when their profile says no `group` (external ones, older ones). */
const WORKSPACE_PLUGINS = new Set(["files", "scripts", "tests"]);

/**
 * The rail in two blocks: what any editor has (Explorer, Scripts, Tests), then HardKas (node, accounts, compiler,
 * Deploy & Run, history, the graphs, the index, plugins). Side panels and editor-area views sit together in their
 * block, by `order`.
 */
export function IconRail() {
  const engine = useEngine();
  useEngineVersion();
  const active = useIde((s) => s.activeSidePlugin);
  const docks = useIde((s) => s.docks);
  const hiddenPanels = useIde((s) => s.hiddenPanels);
  const togglePanelHidden = useIde((s) => s.togglePanelHidden);
  const closeFile = useIde((s) => s.closeFile);
  // Side-panel plugins live at the top of the rail, except Assistant & Settings which live in the bottom bar.
  const allSidePlugins = engine.listByLocation("sidePanel");
  const sidePlugins = allSidePlugins.filter((p) => !PINNED_BOTTOM_PLUGINS.has(p.profile.name));
  const assistantPlugin = allSidePlugins.find((p) => p.profile.name === "assistant");
  const settingsPlugin = allSidePlugins.find((p) => p.profile.name === "settings");
  const revealPlugin = useIde((s) => s.revealPlugin);
  // The RPC console exists only for a custom node: HardKas refuses `rpc call` with the official one.
  const customNode = useNodeChoice((s) => isCustomNode(s.choice));
  useEffect(() => {
    void useNodeChoice.getState().load();
  }, []);
  const mainViews = engine.listByLocation("mainPanel").filter((p) => p.profile.name !== "rpcConsole" || customNode);
  const openView = useIde((s) => s.openView);
  const activeFile = useIde((s) => s.activeFile);
  const sidebarOpen = useIde((s) => s.sidebarOpen);
  const setSidebarOpen = useIde((s) => s.setSidebarOpen);
  const outlineOpen = useIde((s) => s.outlineOpen);
  const setOutlineOpen = useIde((s) => s.setOutlineOpen);
  const terminalOpen = useIde((s) => s.terminalOpen);
  const setTerminalOpen = useIde((s) => s.setTerminalOpen);
  const prefsOpen = usePreferences((s) => s.open);
  const openPreferences = usePreferences((s) => s.openPreferences);

  const sideToggleState = (p: Plugin) => {
    const dock = docks[p.profile.name] ?? "left";
    const isHidden = Boolean(hiddenPanels[p.profile.name]);
    const viewPath = VIEW_PREFIX + p.profile.name;
    const isActive =
      dock === "left"
        ? sidebarOpen && active === p.profile.name
        : dock === "right"
          ? !isHidden
          : dock === "leftBottom"
            ? sidebarOpen && !isHidden
            : activeFile === viewPath;
    const where = dock === "left" ? "" : dock === "right" ? " (right panel)" : dock === "leftBottom" ? " (below Explorer)" : " (tab)";
    const toggle = () => {
      if (dock === "left") {
        if (isActive) setSidebarOpen(false);
        else revealPlugin(p.profile.name, p.profile.displayName);
      } else if (dock === "right") {
        togglePanelHidden(p.profile.name);
      } else if (dock === "leftBottom") {
        if (!sidebarOpen) revealPlugin(p.profile.name, p.profile.displayName);
        else togglePanelHidden(p.profile.name);
      } else {
        if (isActive) closeFile(viewPath);
        else revealPlugin(p.profile.name, p.profile.displayName);
      }
    };
    return { isActive, where, toggle };
  };
  // Node logs opens inside the node (its details, Logs tab), so the rail asks the plugin instead of opening a tab of its own.
  const mainViewState = (p: Plugin) =>
    p.profile.name === "nodeLogs"
      ? { isActive: false, where: "", toggle: () => void engine.call("nodeLogs", "open") }
      : { isActive: activeFile === `${VIEW_PREFIX}${p.profile.name}`, where: "", toggle: () => openView(p.profile.name, p.profile.displayName) };

  const isWorkspace = (p: Plugin) => (p.profile.group ?? (WORKSPACE_PLUGINS.has(p.profile.name) ? "workspace" : "hardkas")) === "workspace";
  type Entry = { plugin: Plugin; state: { isActive: boolean; where: string; toggle: () => void }; tab: boolean };
  const entries: Entry[] = [
    ...sidePlugins.map((plugin) => ({ plugin, state: sideToggleState(plugin), tab: (docks[plugin.profile.name] ?? "left") === "main" })),
    ...mainViews.map((plugin) => ({ plugin, state: mainViewState(plugin), tab: true }))
  ].sort((a, b) => (a.plugin.profile.order ?? 100) - (b.plugin.profile.order ?? 100));
  const workspace = entries.filter((e) => isWorkspace(e.plugin));
  const hardkas = entries.filter((e) => !isWorkspace(e.plugin));

  const renderBottomPlugin = (plugin: Plugin, FallbackIcon: typeof Sparkles) => {
    const st = sideToggleState(plugin);
    const PluginIcon = plugin.profile.icon ?? FallbackIcon;
    return (
      <RailToggle
        on={st.isActive}
        onClick={st.toggle}
        onLabel={`Hide ${plugin.profile.displayName}`}
        offLabel={`Show ${plugin.profile.displayName}`}
        icon={<PluginIcon size={17} />}
      />
    );
  };

  const renderPlugin = (p: Plugin, st: { isActive: boolean; where: string; toggle: () => void }, tab: boolean) => {
    const Icon = p.profile.icon;
    return (
      <button
        key={p.profile.name}
        type="button"
        title={`${p.profile.displayName}${st.where}`}
        aria-label={`${p.profile.displayName}${st.where}`}
        aria-pressed={st.isActive}
        onClick={st.toggle}
        className={clsx("w-8 h-8 grid place-items-center rounded relative cursor-pointer transition-colors", st.isActive ? "text-accent bg-bg-hover" : "text-fg-muted hover:text-fg hover:bg-bg-hover")}
      >
        {/* A view open as a tab is marked on the right edge, a side panel on the left: two lit icons tell apart. */}
        {st.isActive && <span className={clsx("absolute top-1.5 bottom-1.5 w-0.5 bg-accent", tab ? "right-0 rounded-l" : "left-0 rounded-r")} />}
        {Icon ? <Icon size={17} /> : <span className="text-xs font-semibold">{p.profile.displayName[0]}</span>}
      </button>
    );
  };

  return (
    <nav aria-label="Workbench navigation" className="w-10 shrink-0 bg-bg-panel flex flex-col items-center py-1.5 gap-0.5 select-none overflow-y-auto overflow-x-hidden">
      {workspace.map((e) => renderPlugin(e.plugin, e.state, e.tab))}
      {workspace.length > 0 && hardkas.length > 0 && <div className="w-5 border-t border-border my-1" role="separator" aria-label="HardKas" title="HardKas: node, accounts, compiler, Deploy & Run, graphs" />}
      {hardkas.map((e) => renderPlugin(e.plugin, e.state, e.tab))}
      {/* layout toggles and workspace settings, pinned to the bottom of the rail */}
      <div className="mt-auto flex flex-col items-center gap-0.5 pt-1.5 border-t border-border w-full">
        {assistantPlugin && renderBottomPlugin(assistantPlugin, Sparkles)}
        <RailToggle on={sidebarOpen} onClick={() => setSidebarOpen(!sidebarOpen)} onLabel="Hide primary side bar" offLabel="Show primary side bar" keys="Ctrl+B" icon={<PanelLeft size={17} />} />
        <RailToggle on={outlineOpen} onClick={() => setOutlineOpen(!outlineOpen)} onLabel="Hide Outline" offLabel="Show Outline" icon={<ListTree size={17} />} />
        <RailToggle on={terminalOpen} onClick={() => setTerminalOpen(!terminalOpen)} onLabel="Hide console / terminal" offLabel="Show console / terminal" keys="Ctrl+J" icon={<TerminalSquare size={17} />} />
        {/* Preferences open in a window of their own, like Eclipse Window > Preferences */}
        {settingsPlugin && <RailToggle on={prefsOpen} onClick={() => openPreferences()} onLabel="Preferences" offLabel="Preferences" keys="Ctrl+," icon={<Settings size={17} />} />}
      </div>
    </nav>
  );
}

function RailToggle({ on, onClick, onLabel, offLabel, keys, icon }: { on: boolean; onClick: () => void; onLabel: string; offLabel: string; keys?: string; icon: React.ReactNode }) {
  const label = on ? onLabel : offLabel;
  return (
    <button
      type="button"
      title={keys ? `${label} (${keys})` : label}
      aria-label={label}
      aria-pressed={on}
      onClick={onClick}
      className={clsx("w-8 h-8 grid place-items-center rounded cursor-pointer transition-colors", on ? "text-accent bg-bg-hover/60" : "text-fg-muted hover:text-fg hover:bg-bg-hover")}
    >
      {icon}
    </button>
  );
}
