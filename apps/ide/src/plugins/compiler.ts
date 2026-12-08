import { useWorkbenchPrefs } from "@/store/workbenchPrefs";
import { Hammer } from "lucide-react";
import { api } from "@/api/client";
import { Plugin } from "@/engine/engine";
import { CompilePanel } from "@/panels/CompilePanel";
import { useDiagnostics } from "@/store/diagnostics";
import { useEnv } from "@/store/env";
import { useIde } from "@/store/ide";
import { useSilver } from "@/store/silver";
import { normalizeSilverArgsText } from "@/utils/silverArgs";
import { defaultConstructorArgs, missingConstructorArgsHint, type CtorDefaults } from "@/utils/silverCtorDefaults";
import { parseSilverDiagnostics } from "@/utils/silverInspector";
import { lintSilverSource } from "@/utils/silverLinter";
import type { EditorDiagnostic } from "./editor";
import type { ConsolePlugin } from "./console";

/**
 * SilverScript compiler plugin. Runs `hardkas silver compile <file> --json` and
 * emits `compilationFinished` so Deploy & Run can
 * list the compiled contracts without knowing about silverc.
 * Also runs non-polluting inline `silverc` checks on open/save/edit to paint
 * live red/amber squiggles directly in Monaco Editor.
 */

export interface SilverContract {
  name: string;
  entries?: unknown[];
  lockingScript?: string;
  address?: string;
}

export interface CompilationResult {
  file: string;
  ok: boolean;
  contracts: SilverContract[];
  /** Absolute path of the compile record written by the CLI (.hardkas/artifacts/silver/silverCompile-*.json). */
  recordPath?: string;
  raw: unknown;
  errorText?: string;
}

export class CompilerPlugin extends Plugin {
  view = CompilePanel;
  lastResult: CompilationResult | null = null;
  /** Remembered in the workbench preferences (Preferences > SilverScript compiler and the compiler view). */
  get autoCompile(): boolean {
    return useWorkbenchPrefs.getState().autoCompile;
  }
  private offs: Array<() => void> = [];
  private checkTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private checkSeq = new Map<string, number>();

  constructor() {
    super({
      name: "silverCompiler",
      displayName: "SilverScript compiler",
      description: "Compile .sil contracts with silverc through hardkas",
      location: "sidePanel",
      icon: Hammer,
      order: 20,
      methods: ["compile", "compileCurrent", "checkDiagnostics", "getLastResult", "setAutoCompile", "readArgs", "argsFileFor", "audit", "preflight", "doctor", "fuzz"],
      events: ["compilationFinished", "compilationFailed", "statusChanged"]
    });
  }

  onActivation(): void {
    const checkIfSil = (path: string | null | undefined, delayMs = 0) => {
      if (typeof path === "string" && path.endsWith(".sil")) {
        this.scheduleCheck(path, delayMs);
      }
    };

    checkIfSil(useIde.getState().activeFile, 120);

    let lastActive = useIde.getState().activeFile;
    const unsubIde = useIde.subscribe((state) => {
      if (state.activeFile !== lastActive) {
        lastActive = state.activeFile;
        checkIfSil(lastActive, 60);
      }
    });

    this.offs.push(
      unsubIde,
      this.on("editor", "editorMounted", () => {
        checkIfSil(useIde.getState().activeFile, 60);
      }),
      this.on("editor", "contentChanged", (path) => {
        if (typeof path === "string" && path.endsWith(".sil")) {
          // Instant client-side SilverScript & Covenant feedback as you type
          const content = useIde.getState().openFiles.find((t) => t.path === path)?.content;
          if (typeof content === "string") {
            const instant = lintSilverSource(path, content);
            useDiagnostics.getState().setFileDiagnostics(path, "sil-lint", instant);
            void this.call(
              "editor",
              "setFileMarkers",
              path,
              instant.map((d) => ({
                file: d.file,
                line: d.line,
                column: d.column,
                endLine: d.endLine,
                endColumn: d.endColumn,
                severity: d.severity,
                message: `[${d.code}] ${d.message}${d.hint ? ` (${d.hint})` : ""}`
              })),
              "sil-lint"
            );
          }
          if (this.autoCompile) {
            void this.call("fileManager", "saveFile", path).then(() => this.compile(path));
          } else {
            this.scheduleCheck(path, 650);
          }
        }
      }),
      this.on("fileManager", "fileSaved", (path) => {
        if (typeof path === "string" && path.endsWith(".sil")) {
          this.emit("statusChanged", { key: "edited", title: "Saved", type: "info" });
          this.scheduleCheck(path, 50);
        }
      })
    );
  }

  onDeactivation(): void {
    for (const t of this.checkTimers.values()) clearTimeout(t);
    this.checkTimers.clear();
    for (const off of this.offs) off();
    this.offs = [];
  }

  private scheduleCheck(file: string, delayMs: number): void {
    const existing = this.checkTimers.get(file);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.checkTimers.delete(file);
      void this.checkDiagnostics(file);
    }, delayMs);
    this.checkTimers.set(file, timer);
  }

  async checkDiagnostics(file: string): Promise<void> {
    if (!file.endsWith(".sil")) return;
    if (!useIde.getState().workspace?.root) return;

    const seq = (this.checkSeq.get(file) ?? 0) + 1;
    this.checkSeq.set(file, seq);

    let source = useIde.getState().openFiles.find((t) => t.path === file)?.content;
    if (source === undefined) {
      try {
        source = await this.call<string>("fileManager", "readFile", file);
      } catch {
        return;
      }
    }

    try {
      const check = await api.silver.check({ filePath: file, content: source });
      if (this.checkSeq.get(file) !== seq) return; // superseded by newer keystroke

      useSilver.getState().setCheckResult({
        file,
        ok: check.ok,
        errorText: check.ok ? undefined : check.message,
        checkedAt: Date.now()
      });

      const parsedDiags = parseSilverDiagnostics(file, source, {
        file,
        ok: check.ok,
        raw: check.raw,
        errorText: check.ok ? undefined : check.message
      });
      await this.applyMarkers(file, parsedDiags);
    } catch {
      // Fall back to static source diagnostics if server check is unavailable.
      if (this.checkSeq.get(file) !== seq) return;
      const staticDiags = parseSilverDiagnostics(file, source, null);
      await this.applyMarkers(file, staticDiags);
    }
  }

  private async applyMarkers(
    file: string,
    parsedDiags: ReturnType<typeof parseSilverDiagnostics>
  ): Promise<void> {
    const diagnostics: EditorDiagnostic[] = parsedDiags.map((d) => ({
      file: d.file,
      line: d.line,
      column: d.column,
      endLine: d.line,
      endColumn: d.endColumn ?? d.column + 1,
      severity: d.severity,
      message: `[${d.code}] ${d.message}${d.hint ? ` (${d.hint})` : ""}`
    }));

    // Keep global diagnostics store in sync (preserving quick fixes for CodeActionProvider & Problems view)
    useDiagnostics.getState().setFileDiagnostics(
      file,
      "silverc",
      parsedDiags.map((d, idx) => ({
        id: `silverc:${file}:${d.line}:${d.column}:${idx}`,
        file: d.file,
        source: d.code.startsWith("SIL-") ? "sil-lint" : "silverc",
        line: d.line,
        column: d.column,
        endLine: d.line,
        endColumn: d.endColumn ?? d.column + 1,
        severity: d.severity,
        code: d.code,
        message: d.message,
        hint: d.hint,
        fixes: d.fixes
      }))
    );
    // Clear separate sil-lint layer because parseSilverDiagnostics already merges static & silverc cleanly
    useDiagnostics.getState().setFileDiagnostics(file, "sil-lint", []);
    await this.call("editor", "clearErrorMarkers", "sil-lint", file);
    await this.call("editor", "setFileMarkers", file, diagnostics, "silverc");
  }

  setAutoCompile(value: boolean): void {
    useWorkbenchPrefs.getState().setAutoCompile(value);
  }

  getLastResult(): CompilationResult | null {
    return this.lastResult;
  }

  async compileCurrent(options?: { args?: string }): Promise<CompilationResult | null> {
    const current = useIde.getState().activeFile;
    // The palette lists "Compile" whatever is open: say why nothing happens instead of doing nothing.
    if (!current || !/\.sil$/i.test(current)) {
      useIde.getState().setStatus(current ? `${current.split("/").pop()} is not a SilverScript file: open a .sil contract to compile it.` : "Open a .sil contract to compile it.");
      return null;
    }
    await this.call("fileManager", "saveFile", current);
    return this.compile(current, options);
  }

  /** Constructor args live next to the source as `<name>.constructor-args.json` (HardKas fixture convention). */
  argsFileFor(file: string): string {
    return file.replace(/\.sil$/, "") + ".constructor-args.json";
  }

  async readArgs(file: string): Promise<string | null> {
    return (await this.findArgs(file))?.text ?? null;
  }

  /** The project's constructor values for `file`: `<name>.constructor-args.json`, else `<name>.ctor.json`. */
  private async findArgs(file: string): Promise<{ path: string; text: string } | null> {
    for (const path of [this.argsFileFor(file), file.replace(/\.sil$/, "") + ".ctor.json"]) {
      try {
        return { path, text: await this.call<string>("fileManager", "readFile", path) };
      } catch {
        // not there: try the next name
      }
    }
    return null;
  }

  private compiling = new Map<string, Promise<CompilationResult>>();

  /**
   * Compiles `file`. One compile of a file with the same arguments at a time: Ctrl+Enter reaches this twice (the
   * editor's own action and the window shortcut), and two runs wrote two records for one keystroke.
   */
  compile(file: string, options?: { args?: string }): Promise<CompilationResult> {
    const key = `${file}\n${options?.args ?? ""}`;
    const running = this.compiling.get(key);
    if (running) return running;
    const p = this.doCompile(file, options).finally(() => this.compiling.delete(key));
    this.compiling.set(key, p);
    return p;
  }

  /** The text of `file`: the open tab's (it may hold unsaved edits), else the file on disk. */
  private async sourceOf(file: string): Promise<string> {
    const open = useIde.getState().openFiles.find((t) => t.path === file)?.content;
    if (open) return open;
    try {
      return await this.call<string>("fileManager", "readFile", file);
    } catch {
      return "";
    }
  }

  private async doCompile(file: string, options?: { args?: string }): Promise<CompilationResult> {
    const terminal = this.engine.get<ConsolePlugin>("console");
    this.emit("statusChanged", { key: "compiling", title: "Compiling…", type: "info" });
    await this.call("editor", "clearErrorMarkers", "silverc");

    const cliArgs = ["silver", "compile", file];
    const argsFile = this.argsFileFor(file);
    let usedArgsText: string | null = null;
    /** Set when the constructor takes arguments and neither the user, the project nor a default gave them. */
    let unfilled: CtorDefaults | null = null;
    if (options?.args !== undefined && options.args.trim() !== "") {
      JSON.parse(options.args); // fail early on invalid JSON
      // Hex bytes and "pubkey" are written in the CLI's own form (bytes as a list of numbers).
      const normalized = normalizeSilverArgsText(options.args);
      await this.call("fileManager", "writeFile", argsFile, normalized);
      await this.call("fileManager", "refresh");
      usedArgsText = normalized;
      cliArgs.push("--args", argsFile);
    } else {
      const existing = await this.findArgs(file);
      if (existing !== null) {
        usedArgsText = existing.text;
        cliArgs.push("--args", existing.path);
      } else {
        // A contract with constructor parameters cannot be compiled without their values. A `pubkey` has an obvious
        // one, a dev account's key, written to the args file so it is visible and can be changed; nothing else is guessed.
        const defaults = defaultConstructorArgs(await this.sourceOf(file), useEnv.getState().accounts);
        if (defaults?.argsText) {
          await this.call("fileManager", "writeFile", argsFile, defaults.argsText);
          await this.call("fileManager", "refresh");
          usedArgsText = defaults.argsText;
          cliArgs.push("--args", argsFile);
          terminal.info(`${defaults.contract} was given no constructor arguments: compiling with ${defaults.filled.join(", ")} (written to ${argsFile}; change them in SilverScript compiler or in Deploy & Run).`);
        } else if (defaults) {
          unfilled = defaults;
        }
      }
    }
    cliArgs.push("--json");

    const run = await terminal.runHardkas(cliArgs);
    const raw = run.result as Record<string, unknown> | null;
    const ok = run.status === "succeeded" && (raw === null || raw.ok !== false);

    const contracts = extractContracts(raw);
    const result: CompilationResult = {
      file,
      ok,
      contracts,
      recordPath: typeof raw?.recordPath === "string" ? raw.recordPath : undefined,
      raw,
      // silverc's own words for missing arguments are "unsupported feature: constructor argument count mismatch":
      // say what is missing and where to write it, and keep the compiler's message after it.
      errorText: ok ? undefined : unfilled ? `${missingConstructorArgsHint(unfilled)} (${messageOf(raw, run)})` : messageOf(raw, run)
    };
    if (!ok && unfilled) terminal.warn(missingConstructorArgsHint(unfilled));
    this.lastResult = result;
    useSilver.getState().setCheckResult({
      file,
      ok,
      errorText: ok ? undefined : result.errorText,
      checkedAt: Date.now()
    });

    if (ok && usedArgsText && typeof raw?.contentHash === "string" && raw.contentHash) {
      await this.call("fileManager", "writeFile", `.hardkas/ide/covenant-args/${raw.contentHash}.json`, usedArgsText).catch(() => undefined);
    }

    // Read source code to extract line-accurate diagnostics & pragma checks
    let source = useIde.getState().openFiles.find((t) => t.path === file)?.content ?? "";
    if (!source) {
      try {
        source = await this.call<string>("fileManager", "readFile", file);
      } catch {
        source = "";
      }
    }

    const parsedDiags = parseSilverDiagnostics(file, source, {
      file,
      ok,
      contracts: contracts.map((c) => ({ name: c.name, lockingScript: c.lockingScript, address: c.address })),
      raw,
      errorText: result.errorText
    });

    await this.applyMarkers(file, parsedDiags);

    if (ok) {
      this.emit("statusChanged", { key: "ok", title: `${contracts.length} contract(s)`, type: "success" });
      this.emit("compilationFinished", result);
    } else {
      if (parsedDiags.length === 0) {
        await this.applyMarkers(file, [
          { file, line: 1, column: 1, severity: "error", code: "SILVERC-ERR", message: result.errorText ?? "Compilation failed" }
        ]);
      }
      this.emit("statusChanged", { key: "error", title: "Compilation failed", type: "error" });
      this.emit("compilationFailed", result);
    }
    return result;
  }

  async audit(file: string): Promise<{ ok: boolean; result: unknown; error?: string }> {
    const terminal = this.engine.get<ConsolePlugin>("console");
    const run = await terminal.runHardkas(["silver", "audit", file, "--json"]);
    return { ok: run.status === "succeeded", result: run.result, error: run.exitCode ? `exit code ${run.exitCode}` : undefined };
  }

  async preflight(file: string): Promise<{ ok: boolean; result: unknown; error?: string }> {
    const terminal = this.engine.get<ConsolePlugin>("console");
    const run = await terminal.runHardkas(["silver", "preflight", file, "--json"]);
    return { ok: run.status === "succeeded", result: run.result, error: run.exitCode ? `exit code ${run.exitCode}` : undefined };
  }

  async doctor(): Promise<{ ok: boolean; result: unknown }> {
    const terminal = this.engine.get<ConsolePlugin>("console");
    const run = await terminal.runHardkas(["silver", "doctor", "--json"]);
    return { ok: run.status === "succeeded", result: run.result };
  }

  async fuzz(file: string): Promise<{ ok: boolean; result: unknown; error?: string }> {
    const terminal = this.engine.get<ConsolePlugin>("console");
    const run = await terminal.runHardkas(["silver", "fuzz", file, "--json"]);
    return { ok: run.status === "succeeded", result: run.result, error: run.exitCode ? `exit code ${run.exitCode}` : undefined };
  }
}

function extractContracts(raw: unknown): SilverContract[] {
  if (!raw || typeof raw !== "object") return [];
  const obj = raw as Record<string, unknown>;
  const candidates = [obj.contracts, (obj.result as Record<string, unknown> | undefined)?.contracts, (obj.record as Record<string, unknown> | undefined)?.contracts];
  for (const c of candidates) {
    if (Array.isArray(c)) return c as SilverContract[];
  }
  return [];
}

function messageOf(raw: Record<string, unknown> | null, run: { exitCode: number | null }): string {
  if (raw && typeof raw.message === "string") return raw.message;
  if (raw && typeof raw.code === "string") return raw.code;
  return `silverc exited with code ${run.exitCode}`;
}
