import clsx from "clsx";
import { AlertTriangle, FolderOpen, XCircle } from "lucide-react";
import { useDiagnostics } from "@/store/diagnostics";
import { cliMismatch, cliVersionLabel, useEnv } from "@/store/env";
import { useEditorCursor } from "@/store/editorCursor";
import { envOf, useIde } from "@/store/ide";
import { useScripts } from "@/store/scripts";
import { EnvAccountsTrigger } from "./EnvAccountsTrigger";
import { StatusEnvPill } from "./StatusEnvPill";
import { isTextFile, openPalette } from "./actions";
import { SILVER_TOOLCHAIN } from "@/utils/silverInspector";

export function StatusBar({ borderless = false }: { borderless?: boolean } = {}) {
  const workspace = useIde((s) => s.workspace);
  const target = useIde((s) => s.target);
  const setTerminalOpen = useIde((s) => s.setTerminalOpen);
  const activeFile = useIde((s) => s.activeFile);
  const status = useIde((s) => s.statusMessage);
  const cli = useEnv((s) => s.cli);
  const node = useEnv((s) => s.node);
  const diagTotals = useDiagnostics((s) => s.totals);
  const setActiveBottomTab = useScripts((s) => s.setActiveBottomTab);
  const cursorFile = useEditorCursor((s) => s.file);
  const line = useEditorCursor((s) => s.line);
  const column = useEditorCursor((s) => s.column);
  const showCursor = isTextFile(activeFile) && cursorFile === activeFile;
  const currentEnv = envOf(target);
  const accountsReady = !currentEnv.needsNode || Boolean(node?.running && node?.rpcReady);

  const openProblems = () => {
    setTerminalOpen(true);
    setActiveBottomTab({ kind: "problems" });
  };

  return (
    <footer className={clsx("h-[1.45rem] shrink-0 bg-bg-panel flex items-center gap-2.5 px-2.5 text-[12px] text-fg-muted select-none overflow-visible relative z-30", !borderless && "border-t border-border")}>
      <span className="flex items-center gap-1.5 text-fg shrink-0 max-w-[180px] truncate" title={workspace?.root ?? ""}>
        <FolderOpen size={12} className="shrink-0" /> <span className="truncate">{workspace?.name ?? "no workspace"}</span>
      </span>
      <button
        type="button"
        onClick={openProblems}
        className="shrink-0 flex items-center gap-1.5 px-1.5 py-0.5 rounded hover:bg-bg-hover cursor-pointer tabular-nums transition-colors"
        title="Show Problems panel"
        aria-label={`Problems: ${diagTotals.errors} errors, ${diagTotals.warnings} warnings`}
      >
        <span className={clsx("inline-flex items-center gap-0.5", diagTotals.errors > 0 && "text-error font-medium")}>
          <XCircle size={11} /> {diagTotals.errors}
        </span>
        <span className={clsx("inline-flex items-center gap-0.5", diagTotals.warnings > 0 && "text-warn font-medium")}>
          <AlertTriangle size={11} /> {diagTotals.warnings}
        </span>
      </button>
      {activeFile && (
        <span className="truncate min-w-0 max-w-[260px] font-mono text-[12px]" title={activeFile}>
          {activeFile}
        </span>
      )}
      <span role="status" aria-live="polite" className="ml-auto truncate min-w-0 max-w-[360px]" title={status}>
        {status}
      </span>
      {showCursor && (
        <button
          type="button"
          onClick={() => openPalette(":")}
          className="shrink-0 px-1.5 py-0.5 rounded hover:bg-bg-hover hover:text-fg cursor-pointer tabular-nums transition-colors"
          title="Go to Line/Column (Ctrl+G)"
        >
          Ln {line}, Col {column}
        </button>
      )}
      <StatusEnvPill />
      {accountsReady && <EnvAccountsTrigger />}
      <span
        className="shrink-0 hidden md:inline font-mono text-[12px] px-1.5 py-0.5 rounded bg-bg border border-border text-accent"
        title={`The SilverScript compiler and language version this IDE targets (HardKas installs silverc ${SILVER_TOOLCHAIN.silvercVersion} per project; Getting started shows whether it is installed). Pin 'pragma silverscript ${SILVER_TOOLCHAIN.supportedPragma};' in your .sil contracts: the SilverScript API evolves rapidly.`}
      >
        silverc v{SILVER_TOOLCHAIN.silvercVersion} · SilverScript {SILVER_TOOLCHAIN.supportedPragma}
      </span>
      {/* A CLI other than the tested one is worth knowing, not worth shouting: a small ⚠, the details on hover. */}
      <span
        className="shrink-0 hidden sm:inline-flex items-center gap-1 tabular-nums"
        title={
          !cli
            ? "Asking the server which hardkas it runs…"
            : cli.untrusted
              ? `hardkas has not been run: this folder is not trusted yet (${cli.command})`
              : cliMismatch(cli)
                ? `This project uses hardkas ${cli.version} (from ${cli.source}); this IDE was tested with ${cli.pinned}. Records and command output may differ.`
                : cli.version
                  ? `hardkas ${cli.version} from ${cli.source} (${cli.command})`
                  : `hardkas did not answer (${cli.command})${cli.error ? `: ${cli.error}` : ""}`
        }
      >
        HardKas IDE {__APP_VERSION__} · CLI {cli ? cliVersionLabel(cli) : "…"}
        {cliMismatch(cli) && <AlertTriangle size={11} className="text-warn" aria-label={`Tested with ${cli!.pinned}`} />}
      </span>
    </footer>
  );
}
