/**
 * Client for the HardKas IDE server (packages/ide-server), reached through the
 * Vite proxy at /api. The dev-server (hardkas dev) is reached via /api/dev/*.
 */

export interface WorkspaceInfo {
  root: string | null;
  name: string | null;
  hasConfig: boolean;
  configFile: string | null;
  hasHardkasDir: boolean;
  hasDevServerToken: boolean;
  /** False until the user trusts the folder: an untrusted folder runs no CLI, npm, tests, debugger or agent. */
  trusted?: boolean;
}

export interface SilverRunnerInfo {
  available: boolean;
  path: string | null;
  sha256: string | null;
  trust: "UNVERIFIED";
  approved: boolean;
  message: string;
}

export interface SilverDebugView {
  state: "idle" | "paused" | "finished" | "failed" | "stopped";
  file: string | null;
  entry: string | null;
  line: number | null;
  variables: Array<{ section: string; name: string; type: string; value: string }>;
  stack: string[];
  error: { message: string; line: number | null; column: number | null } | null;
  output: string;
  runner: { path: string; sha256: string; trust: "UNVERIFIED" } | null;
}

export interface RecentEntry {
  path: string;
  name: string;
  openedAt: string;
}

export interface TreeNode {
  name: string;
  path: string;
  type: "file" | "dir";
  children?: TreeNode[];
  /** Build output or dependencies (node_modules, dist…): listed but not read; `api.fs.dir` loads it on request. */
  hidden?: true;
  /** A key store: listed so people know it is there, never opened. */
  locked?: true;
}

export interface SearchMatchLine {
  line: number;
  column: number;
  matchLength: number;
  lineText: string;
  matchText: string;
}

export interface SearchFileResult {
  path: string;
  matches: SearchMatchLine[];
}

export interface WorkspaceSearchOptions {
  query: string;
  caseSensitive?: boolean;
  regex?: boolean;
  wholeWord?: boolean;
  filePatterns?: string;
  scopeDir?: string;
  includeFiles?: string[];
  maxResults?: number;
}

export interface WorkspaceSearchResponse {
  query: string;
  files: SearchFileResult[];
  totalMatches: number;
  totalFiles: number;
  truncated: boolean;
}

export interface JobSummary {
  id: string;
  command: string;
  args: string[];
  cwd: string;
  status: "running" | "succeeded" | "failed";
  exitCode: number | null;
  startedAt: string;
  endedAt: string | null;
  result: unknown;
}

/** Which Kaspa node the Local node runs (server `nodeChoice.ts`). */
export interface NodeLogLine {
  /** Docker's timestamp of the line (RFC 3339, nanoseconds). */
  at: string;
  level: "ERROR" | "WARN" | "INFO" | "DEBUG" | "TRACE" | string;
  text: string;
}

export interface NodeLogs {
  container: string;
  exists: boolean;
  running: boolean;
  image: string | null;
  lines: NodeLogLine[];
}

export type NodeChoice =
  | { kind: "official" }
  | { kind: "custom"; image: string; source: "image" | "build"; label: string; repo?: string; branch?: string; folder?: string; chosenAt: string };

export interface JobDetail extends JobSummary {
  stdout: string;
  stderr: string;
}

export interface ProjectTemplate {
  id: string;
  label: string;
  description: string;
  command: "init" | "create";
}

export interface FrontendStackOption {
  id: string;
  label: string;
  language: string;
  framework: string;
  description: string;
}

export type PackageManager = "pnpm" | "npm" | "yarn" | "bun";
export type ScriptKind = "launch" | "deploy" | "test" | "build" | "other";

export interface PackageScriptEntry {
  name: string;
  command: string;
  kind: ScriptKind;
  manager: PackageManager;
  cliPreview: string;
}

export interface WorkspacePackageScripts {
  id: string;
  name: string;
  relDir: string;
  manifestPath: string;
  manager: PackageManager;
  scripts: PackageScriptEntry[];
}

/** Assistant settings as the browser sees them: the API key itself never leaves the server. */
export interface AssistantConfigView {
  provider: "opencode" | "anthropic" | "openai";
  baseUrl: string;
  model: string;
  docs: "off" | "core" | "full";
  maxTokens: number;
  hasKey: boolean;
  keyHint: string;
  /** Where the key in use comes from: an environment variable, the system credential store, or (no store available) the settings file. */
  keySource?: "env" | "keychain" | "file" | null;
  /** The host the saved key may be sent to (it was saved for that Base URL); null when there is no key. */
  keyBoundTo?: string | null;
  /** Whether OpenAI uses ChatGPT browser/device login ("oauth") or API key / local URL ("api"). */
  openaiAuthMode?: "oauth" | "api";
  /** The user agreed that prompts and the files the agent reads go to OpenCode's hosted models. */
  opencodeConsent?: boolean;
  /** Automatically fail over across OpenCode free models when a rate limit is hit. */
  opencodeAutoFallback?: boolean;
}

export interface AssistantKeyState {
  hasKey: boolean;
  keyHint: string;
  keySource: "env" | "keychain" | "file" | null;
  keyBoundTo: string | null;
}

export interface AssistantKeyCommands {
  anthropic: {
    envVar: "ANTHROPIC_API_KEY";
    baseUrlVar: "ANTHROPIC_BASE_URL";
    command: string;
    powershellCommand: string;
    posixCommand: string;
    liveDetection: boolean;
  };
}

export interface AssistantAuthAccount {
  target: string;
  label: string;
  credentialId?: string;
  method?: string;
}

export interface RankedOpenCodeModel {
  id: string;
  shortId: string;
  name: string;
  rank: number;
  tier: "frontier" | "strong" | "balanced" | "fast";
  contextWindow?: number;
  outputLimit?: number;
  summary: string;
  free: boolean;
}

export interface ModelCooldownInfo {
  model: string;
  limitedAt: number;
  retryAt: number;
  reason: string;
}

export interface AssistantAuthStatus {
  installed: boolean;
  accounts: AssistantAuthAccount[];
  models: string[];
  rankedFreeModels?: RankedOpenCodeModel[];
  cooldowns?: ModelCooldownInfo[];
}

export interface AssistantAuthSession {
  id: string;
  target: "opencode" | "openai";
  method: "device" | "chatgpt-browser" | "chatgpt-headless";
  status: "starting" | "pending" | "succeeded" | "failed" | "cancelled";
  url?: string;
  code?: string;
  error?: string;
  startedAt: number;
}

/** Which `hardkas` the server runs and whether it is the version this IDE was tested with. */
export interface CliInfo {
  version: string | null;
  pinned: string;
  source: "project" | "env" | "repo" | "npx";
  command: string;
  error: string | null;
  /** The CLI was not run because the folder is not trusted yet: `version` says nothing about it. */
  untrusted?: boolean;
}

export interface CliCatalogArgument {
  name: string;
  description: string;
  required: boolean;
  variadic: boolean;
  defaultValue?: unknown;
  choices?: string[];
}

export interface CliCatalogOption {
  flags: string;
  long: string | null;
  short: string | null;
  attribute: string | null;
  description: string;
  takesValue: boolean;
  valueOptional: boolean;
  variadic: boolean;
  mandatory: boolean;
  negate: boolean;
  defaultValue?: unknown;
  choices?: string[];
}

export interface CliCatalogCommand {
  name: string;
  path: string[];
  aliases: string[];
  description: string;
  summary: string;
  hidden: boolean;
  arguments: CliCatalogArgument[];
  options: CliCatalogOption[];
  commands: CliCatalogCommand[];
}

export interface CliCatalog {
  ok: boolean;
  version: string | null;
  globalOptions: CliCatalogOption[];
  commands: CliCatalogCommand[];
  error?: string;
}

export interface IdeUpdateInfo {
  currentVersion: string;
  latestVersion: string | null;
  hasUpdate: boolean;
  releaseName: string | null;
  releaseUrl: string;
  downloadUrl: string | null;
  publishedAt: string | null;
  notes: string | null;
  error: string | null;
}

export interface CliUpdateInfo {
  runtimeVersion: string | null;
  runtimeSource: "project" | "env" | "repo" | "npx";
  projectVersion: string | null;
  pinnedVersion: string;
  npmLatest: string | null;
  npmNext: string | null;
  targetVersion: string;
  hasUpdate: boolean;
  reason: "project-behind" | "npm-newer" | "mismatch" | "missing" | null;
  updateCommand: string;
  error: string | null;
}

export interface UpdateReport {
  checkedAt: string;
  ide: IdeUpdateInfo;
  cli: CliUpdateInfo;
}

export interface ApiError {
  ok: false;
  code: string;
  message: string;
}

export class IdeApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number
  ) {
    super(message);
  }
}

const TAB_ID_KEY = "hardkas.tabId";
const TAB_ROOT_KEY = "hardkas.tabRoot";

/** Returns a stable per-browser-tab identifier (persists across reloads, isolated between tabs/windows; detached Tauri/popup windows inherit `detachTab`). */
export function getTabId(): string | null {
  try {
    if (typeof window === "undefined" || typeof window.sessionStorage === "undefined") return null;
    const urlTab = typeof window.location?.search === "string"
      ? new URLSearchParams(window.location.search).get("detachTab")?.trim()
      : undefined;
    let id = urlTab || window.sessionStorage.getItem(TAB_ID_KEY)?.trim();
    if (!id) {
      id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    }
    window.sessionStorage.setItem(TAB_ID_KEY, id);
    return id;
  } catch {
    return null;
  }
}

export function getSavedTabWorkspace(): string | null {
  try {
    if (typeof window === "undefined" || typeof window.sessionStorage === "undefined") return null;
    return window.sessionStorage.getItem(TAB_ROOT_KEY) || null;
  } catch {
    return null;
  }
}

export function setSavedTabWorkspace(root: string | null): void {
  try {
    if (typeof window === "undefined" || typeof window.sessionStorage === "undefined") return;
    if (root) window.sessionStorage.setItem(TAB_ROOT_KEY, root);
    else window.sessionStorage.removeItem(TAB_ROOT_KEY);
  } catch {
    // ignore storage errors
  }
}

function tabHeaders(): Record<string, string> {
  const id = getTabId();
  return id ? { "x-hardkas-tab": id } : {};
}

export function withTabQuery(path: string): string {
  const id = getTabId();
  if (!id) return path;
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}tab=${encodeURIComponent(id)}`;
}

/** fetch failed before any HTTP answer: the IDE server is not running (or restarting). */
export const SERVER_UNREACHABLE = "SERVER_UNREACHABLE";

/** One reopen at a time, shared by every request that found the server without this tab's workspace. */
let rebinding: Promise<boolean> | null = null;

/**
 * The server keeps each tab's open folder in memory, so a restart of the server forgets it and every call answers
 * NO_WORKSPACE while the page still shows the project. The tab remembers its folder: open it again, once, and retry.
 */
function rebindWorkspace(): Promise<boolean> {
  const root = getSavedTabWorkspace();
  if (!root) return Promise.resolve(false);
  rebinding ??= fetch("/api/workspace/open", {
    method: "POST",
    headers: { "content-type": "application/json", ...tabHeaders() },
    body: JSON.stringify({ path: root })
  })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      rebinding = null;
    });
  return rebinding;
}

async function request<T>(path: string, init?: RequestInit, retried = false): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: { "content-type": "application/json", ...tabHeaders(), ...(init?.headers ?? {}) }
    });
  } catch (e) {
    if ((e instanceof DOMException && e.name === "AbortError") || init?.signal?.aborted) throw e;
    throw new IdeApiError(
      SERVER_UNREACHABLE,
      "The HardKas IDE server is not answering. If you started it from a terminal (pnpm dev:server), start it again; in the desktop app, reopen the app. Then reload this page.",
      0
    );
  }
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { ok: false, code: "BAD_JSON", message: text.slice(0, 200) };
  }
  if (!response.ok || (body && typeof body === "object" && (body as { ok?: boolean }).ok === false)) {
    const err = (body ?? {}) as Partial<ApiError>;
    if (err.code === "NO_WORKSPACE" && !retried && !path.startsWith("/api/workspace/") && (await rebindWorkspace())) return request<T>(path, init, true);
    throw new IdeApiError(err.code ?? "HTTP_ERROR", err.message ?? response.statusText, response.status);
  }
  return body as T;
}

export const api = {
  tabId: () => getTabId(),
  workspace: {
    get: () => request<{ workspace: WorkspaceInfo }>("/api/workspace").then((r) => r.workspace),
    recents: () => request<{ recents: RecentEntry[]; home: string }>("/api/workspace/recents"),
    open: (path: string) =>
      request<{ workspace: WorkspaceInfo }>("/api/workspace/open", { method: "POST", body: JSON.stringify({ path }) }).then((r) => r.workspace),
    close: () => request<{ ok: true }>("/api/workspace/close", { method: "POST" }),
    /** Trusts the open folder: from now on it may run the CLI, npm scripts, tests, the debugger and the agent. */
    trust: () => request<{ workspace: WorkspaceInfo }>("/api/workspace/trust", { method: "POST" }).then((r) => r.workspace)
  },
  fs: {
    tree: () => request<{ root: string; tree: TreeNode[] }>("/api/fs/tree"),
    /** One level of a folder (sub-folders without children): how the Explorer opens node_modules, dist… */
    dir: (path: string) => request<{ nodes: TreeNode[]; truncated: boolean }>(`/api/fs/dir?path=${encodeURIComponent(path)}`),
    read: (path: string) => request<{ content: string }>(`/api/fs/file?path=${encodeURIComponent(path)}`).then((r) => r.content),
    /** Files under `dir` whose name ends with `suffix`, newest first; at most `limit` (the server's default is 20). */
    find: (dir: string, suffix: string, limit?: number) =>
      request<{ files: string[] }>(`/api/fs/find?dir=${encodeURIComponent(dir)}&suffix=${encodeURIComponent(suffix)}${limit ? `&limit=${limit}` : ""}`).then((r) => r.files),
    write: (path: string, content: string) => request<{ ok: true }>("/api/fs/file", { method: "PUT", body: JSON.stringify({ path, content }) }),
    mkdir: (path: string) => request<{ ok: true }>("/api/fs/mkdir", { method: "POST", body: JSON.stringify({ path }) }),
    rename: (from: string, to: string) => request<{ ok: true }>("/api/fs/rename", { method: "POST", body: JSON.stringify({ from, to }) }),
    remove: (path: string) => request<{ ok: true }>(`/api/fs?path=${encodeURIComponent(path)}`, { method: "DELETE" }),
    search: (body: WorkspaceSearchOptions) =>
      request<WorkspaceSearchResponse>("/api/fs/search", { method: "POST", body: JSON.stringify(body) }),
    replace: (body: WorkspaceSearchOptions & { replacement: string; targetFiles?: string[] }) =>
      request<{ replacedFiles: number; replacedMatches: number }>("/api/fs/replace", { method: "POST", body: JSON.stringify(body) }),
    intellisense: () =>
      request<{ sourceFiles: Array<{ path: string; content: string }>; typeDefs: Array<{ path: string; content: string }>; truncated: boolean }>("/api/fs/intellisense")
  },
  devkeys: {
    /** Aliases with a keystore in .hardkas/dev-accounts (alice…erin). */
    list: () => request<{ names: string[] }>("/api/devkeys").then((r) => r.names),
    /** Known public simnet addresses for .hardkas/dev-accounts and simnet real accounts (no private keys read). */
    addresses: () => request<{ addresses?: Record<string, string> }>("/api/devkeys").then((r) => r.addresses ?? {}),
    /** Decrypts a simnet dev keystore (fixed HardKas dev password) and returns its raw hex private key. */
    reveal: (name: string) =>
      request<{ name: string; address: string; network: string; privateKey: string }>("/api/devkeys/reveal", {
        method: "POST",
        body: JSON.stringify({ name }),
        cache: "no-store"
      })
  },
  jobs: {
    run: (args: string[], options?: { cwd?: string; command?: string; wait?: boolean }) =>
      request<{ job: JobSummary }>("/api/run", { method: "POST", body: JSON.stringify({ args, ...options }) }).then((r) => r.job),
    get: (id: string) => request<{ job: JobDetail }>(`/api/jobs/${id}`).then((r) => r.job),
    list: () => request<{ jobs: JobSummary[] }>("/api/jobs").then((r) => r.jobs),
    /** Stops a running job (its process is killed); `killed` is false when it had already ended. */
    kill: (id: string, options?: { keepalive?: boolean }) =>
      request<{ killed: boolean; job: JobSummary }>(`/api/jobs/${id}`, { method: "DELETE", keepalive: options?.keepalive }),
    /**
     * Opens a job's SSE stream and hands every stdout/stderr chunk to `onEvent` as it arrives (for a long-lived
     * command such as `hardkas watch`). `done` settles when the job ends; `close()` just stops listening.
     */
    open: (
      id: string,
      onEvent: (type: "stdout" | "stderr" | "error", data: string) => void
    ): { done: Promise<{ status: JobSummary["status"]; exitCode: number | null; result: unknown }>; close(): void } => {
      const source = new EventSource(withTabQuery(`/api/jobs/${id}/stream`));
      let closed = false;
      const done = new Promise<{ status: JobSummary["status"]; exitCode: number | null; result: unknown }>((resolve, reject) => {
        for (const type of ["stdout", "stderr", "error"] as const) {
          source.addEventListener(type, (e) => onEvent(type, (e as MessageEvent).data as string));
        }
        source.addEventListener("done", (e) => {
          source.close();
          resolve(JSON.parse((e as MessageEvent).data as string));
        });
        source.onerror = () => {
          source.close();
          if (!closed) reject(new Error("job stream closed unexpectedly"));
        };
      });
      done.catch(() => {});
      return {
        done,
        close: () => {
          closed = true;
          source.close();
        }
      };
    },
    /** Follows a job over SSE. Resolves with the final status/result when it ends. */
    follow: (
      id: string,
      onEvent: (type: "stdout" | "stderr" | "error", data: string) => void
    ): Promise<{ status: JobSummary["status"]; exitCode: number | null; result: unknown }> =>
      new Promise((resolve, reject) => {
        const source = new EventSource(withTabQuery(`/api/jobs/${id}/stream`));
        let received = false;
        for (const type of ["stdout", "stderr", "error"] as const) {
          source.addEventListener(type, (e) => {
            received = true;
            onEvent(type, (e as MessageEvent).data as string);
          });
        }
        source.addEventListener("done", (e) => {
          source.close();
          resolve(JSON.parse((e as MessageEvent).data as string));
        });
        source.onerror = () => {
          source.close();
          // A job that ended before the stream opened (a quick failure) closes it at once: read how it ended instead.
          request<{ job: JobDetail }>(`/api/jobs/${id}`)
            .then(({ job }) => {
              if (job.status === "running") throw new Error("running");
              if (!received) {
                if (job.stdout) onEvent("stdout", job.stdout);
                if (job.stderr) onEvent("stderr", job.stderr);
              }
              resolve({ status: job.status, exitCode: job.exitCode, result: job.result });
            })
            .catch(() => reject(new Error("job stream closed unexpectedly")));
        };
      })
  },
  project: {
    templates: () => request<{ templates: ProjectTemplate[]; frontends?: FrontendStackOption[]; defaultParent: string }>("/api/project/templates"),
    create: (body: {
      template?: string;
      name: string;
      parentDir: string;
      install?: boolean;
      frontend?: string;
      starterContract?: {
        kind: "none" | "silver-basic" | "covenant-1-n" | "covenant-1-1" | "covenant-escrow" | "covenant-timelock";
        className?: string;
        fanout?: number;
      };
      /** The user confirmed creating a missing location folder. */
      createParent?: boolean;
    }) => request<{ job: JobSummary; dest: string }>("/api/project/create", { method: "POST", body: JSON.stringify(body) })
  },
  store: {
    lineage: () =>
      request<{
        artifacts: Array<{
          artifactId: string;
          contentHash?: string;
          schema: string;
          kind?: string;
          mode?: string;
          networkId?: string;
          txId?: string;
          createdAt?: string;
          path?: string;
          integrityStatus?: string;
          summary?: import("@/utils/artifactSummary").ArtifactSummary;
          keys?: string[];
          parentArtifactId?: string;
          flowId?: string;
        }>;
        edges: Array<{ id: string; source: string; target: string }>;
        source: "store" | "disk";
      }>("/api/store/lineage")
  },
  /** SilverScript step debugger: one session of the local cli-debugger build (see packages/ide-server/src/silverDebug.ts). */
  silverDebug: {
    runner: () => request<{ runner: SilverRunnerInfo }>("/api/silver-debug/runner").then((r) => r.runner),
    approve: (sha256: string) => request<{ runner: SilverRunnerInfo }>("/api/silver-debug/approve", { method: "POST", body: JSON.stringify({ sha256 }) }).then((r) => r.runner),
    get: () => request<{ session: SilverDebugView }>("/api/silver-debug").then((r) => r.session),
    start: (body: { file: string; entry: string; constructorArgs: unknown[]; args: unknown[]; breakpoints?: number[] }) =>
      request<{ session: SilverDebugView }>("/api/silver-debug/start", { method: "POST", body: JSON.stringify(body) }).then((r) => r.session),
    command: (cmd: "next" | "step" | "stepOpcode" | "finish" | "continue" | "break" | "eval" | "stack", arg?: string | number) =>
      request<{ session: SilverDebugView }>("/api/silver-debug/command", { method: "POST", body: JSON.stringify({ cmd, arg }) }).then((r) => r.session),
    stop: () => request<{ session: SilverDebugView }>("/api/silver-debug/stop", { method: "POST" }).then((r) => r.session)
  },
  /** IDE-wide settings the server keeps (~/.hardkas-ide/settings.json). */
  settings: {
    get: () => request<{ settings: { thirdPartyExtensions: boolean } }>("/api/settings").then((r) => r.settings),
    set: (patch: { thirdPartyExtensions?: boolean }) =>
      request<{ settings: { thirdPartyExtensions: boolean } }>("/api/settings", { method: "POST", body: JSON.stringify(patch) }).then((r) => r.settings)
  },
  plugins: {
    /** Fetches a remote text/JSON document through ide-server (no CORS issues). */
    fetch: (url: string) => request<{ text: string }>(`/api/plugins/fetch?url=${encodeURIComponent(url)}`).then((r) => r.text),
    /** Installs an npm package under .hardkas/ide/plugins and returns its hardkasPlugin manifest. */
    npm: (pkg: string) =>
      request<{ manifest: Record<string, unknown>; package: string; version: string }>("/api/plugins/npm", { method: "POST", body: JSON.stringify({ package: pkg }) }),
    examples: () => request<{ examples: Array<{ name: string; manifestUrl: string }> }>("/api/plugins/examples").then((r) => r.examples),
    /** Registry entries and npm packages tagged hardkas-plugin matching the query. */
    search: (q: string) =>
      request<{
        registry: Array<{ name: string; displayName: string; description?: string; version?: string; author?: string; tags?: string[]; manifestUrl: string; homepage?: string }>;
        results: Array<{ name: string; version: string; description: string; author?: string; date?: string; links?: { npm?: string; homepage?: string } }>;
      }>(`/api/plugins/search?q=${encodeURIComponent(q)}`)
  },
  assistant: {
    config: () =>
      request<{
        config: AssistantConfigView;
        defaults: Record<"opencode" | "anthropic" | "openai", { baseUrl: string; model: string }>;
        keyCommands?: AssistantKeyCommands;
        keyStates?: Record<"anthropic" | "openai", AssistantKeyState>;
      }>("/api/assistant/config"),
    saveConfig: (patch: Partial<AssistantConfigView> & { apiKey?: string; clearKey?: boolean }) =>
      request<{
        config: AssistantConfigView;
        keyCommands?: AssistantKeyCommands;
        keyStates?: Record<"anthropic" | "openai", AssistantKeyState>;
      }>("/api/assistant/config", { method: "PUT", body: JSON.stringify(patch) }).then((r) => r.config),
    docs: (mode: "off" | "core" | "full") =>
      request<{ mode: string; chars: number; approxTokens: number; fetchedAt: number | null; stale: boolean; source: string }>(`/api/assistant/docs?mode=${mode}`),
    authStatus: (refresh = false) =>
      request<{ ok: true } & AssistantAuthStatus>(`/api/assistant/auth${refresh ? "?refresh=1" : ""}`),
    startAuthLogin: (target: "opencode" | "openai", method?: "device" | "chatgpt-browser" | "chatgpt-headless") =>
      request<{ ok: true; session: AssistantAuthSession }>("/api/assistant/auth/login", { method: "POST", body: JSON.stringify({ target, method }) }).then((r) => r.session),
    pollAuthLogin: (id: string) =>
      request<{ ok: true; session: AssistantAuthSession }>(`/api/assistant/auth/login/${encodeURIComponent(id)}`).then((r) => r.session),
    cancelAuthLogin: (id: string) =>
      request<{ ok: true }>(`/api/assistant/auth/login/${encodeURIComponent(id)}`, { method: "DELETE" }),
    logoutAuth: (target: "opencode" | "openai") =>
      request<{ ok: true } & AssistantAuthStatus>("/api/assistant/auth/logout", { method: "POST", body: JSON.stringify({ target }) }),
    clearCooldowns: (model?: string) =>
      request<{ ok: true; cooldowns: ModelCooldownInfo[] }>("/api/assistant/cooldowns/clear", {
        method: "POST",
        body: JSON.stringify(model ? { model } : {})
      }),
    testConnection: (body: { provider: "anthropic" | "openai"; baseUrl?: string; apiKey?: string }) =>
      request<{ ok: boolean; message: string; models?: string[] }>("/api/assistant/test", { method: "POST", body: JSON.stringify(body) }),
    /** Streams a chat answer; resolves when it ends. Events: meta, delta, error, done. */
    chat: async (
      body: { messages: Array<{ role: "user" | "assistant"; content: string }>; context?: unknown },
      signal: AbortSignal,
      onEvent: (event: string, data: Record<string, unknown>) => void
    ): Promise<void> => {
      const res = await fetch("/api/assistant/chat", {
        method: "POST",
        headers: { "content-type": "application/json", ...tabHeaders() },
        body: JSON.stringify(body),
        signal
      });
      if (!res.ok || !res.body) throw new IdeApiError("HTTP_ERROR", `Assistant request failed (${res.status})`, res.status);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buffer.search(/\r?\n\r?\n/)) >= 0) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx).replace(/^\r?\n\r?\n/, "");
          let event = "message";
          const data: string[] = [];
          for (const line of block.split(/\r?\n/)) {
            if (line.startsWith("event:")) event = line.slice(6).trim();
            else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
          }
          if (data.length === 0) continue;
          try {
            onEvent(event, JSON.parse(data.join("\n")) as Record<string, unknown>);
          } catch {
            // ignore malformed event
          }
        }
      }
    },
    /** Answers a "confirm" event of the running agent: run the proposed terminal command (once, or for the rest of the run) or decline it. */
    agentConfirm: (id: string, approved: boolean, allForRun = false) =>
      request<{ ok: true }>("/api/assistant/agent/confirm", { method: "POST", body: JSON.stringify({ id, approved, allForRun }) }),
    /** Streams an autonomous agent run; resolves when it ends. Events: step, thought, confirm, done, error. */
    agent: async (
      body: { goal: string; history?: Array<{ role: "user" | "assistant"; content: string }>; context?: unknown },
      signal: AbortSignal,
      onEvent: (event: string, data: Record<string, unknown>) => void
    ): Promise<void> => {
      const res = await fetch("/api/assistant/agent", {
        method: "POST",
        headers: { "content-type": "application/json", ...tabHeaders() },
        body: JSON.stringify(body),
        signal
      });
      if (!res.ok || !res.body) throw new IdeApiError("HTTP_ERROR", `Agent request failed (${res.status})`, res.status);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buffer.search(/\r?\n\r?\n/)) >= 0) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx).replace(/^\r?\n\r?\n/, "");
          let event = "message";
          const data: string[] = [];
          for (const line of block.split(/\r?\n/)) {
            if (line.startsWith("event:")) event = line.slice(6).trim();
            else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
          }
          if (data.length === 0) continue;
          try {
            onEvent(event, JSON.parse(data.join("\n")) as Record<string, unknown>);
          } catch {
            // ignore malformed event
          }
        }
      }
    }
  },
  system: () =>
    request<{ docker: { installed: boolean; running: boolean; clientVersion: string | null; serverVersion: string | null; error: string | null }; node: string; platform: string }>("/api/system"),
  /** The hardkas binary the server runs for the open workspace, and its version against the one the IDE was tested with. */
  cli: Object.assign(
    (refresh = false) => request<{ cli: CliInfo }>(`/api/cli${refresh ? "?refresh=1" : ""}`).then((r) => r.cli),
    {
      catalog: () => request<CliCatalog>("/api/cli/catalog")
    }
  ),
  /** Checks IDE GitHub releases and workspace HardKas CLI version alignment. */
  updates: (refresh = false) =>
    request<{ updates: UpdateReport }>(
      `/api/updates?appVersion=${encodeURIComponent(__APP_VERSION__)}${refresh ? "&refresh=1" : ""}`
    ).then((r) => r.updates),
  node: {
    /** Blocks the local CPU miner found, its state, and how often the node refused its blocks ("route is full"). */
    blocks: (limit = 30) =>
      request<{ exists: boolean; running: boolean; perSecond: number; windowBlocks: number; routeFull: number; blocks: Array<{ hash: string; at: string }> }>(`/api/node/blocks?limit=${limit}`),
    /** Starts or stops the existing miner container (HardKas creates it on the first fund). */
    miner: (action: "start" | "stop") => request<{ running: boolean }>("/api/node/miner", { method: "POST", body: JSON.stringify({ action }) }),
    /**
     * Prepares the workspace for a fresh local chain: wipes `.hardkas/node-data` and `.hardkas/localnet`, moves the
     * simnet dev keystores to `backupDir` and copies `accounts.real.json` there (it stays in place). No container is removed.
     */
    reset: () =>
      request<{ ok: true; wiped: string[]; moved: string[]; copied: string[]; backupDir: string | null; containersRemoved: boolean }>("/api/node/reset", { method: "POST" }),
    /** The node container's log: the last `tail` lines, or what came after `since` (a docker timestamp). */
    logs: (opts: { since?: string; tail?: number; container?: string } = {}) => {
      const q = new URLSearchParams();
      if (opts.since) q.set("since", opts.since);
      if (opts.tail) q.set("tail", String(opts.tail));
      if (opts.container) q.set("container", opts.container);
      return request<NodeLogs>(`/api/node/logs?${q.toString()}`);
    },
    /** What happened to a node's container: created, started, stopped, died, restarted (the node details' Events tab). */
    events: (name: string) =>
      request<{ events: Array<{ at: string; action: string; exitCode?: number; detail?: string }>; partial: boolean; restarts: number }>(
        `/api/cluster/events?name=${encodeURIComponent(name)}`
      ),
    /** Which Kaspa node the Local node runs: the official release, or a custom build (pinned image). */
    choice: () => request<{ choice: NodeChoice }>("/api/node/choice").then((r) => r.choice),
    /** Back to the official node, or a custom image (the server pulls it if needed and pins it by digest). */
    /** Custom nodes used before that Docker still has (newest first): picked again without building them again. */
    recent: () => request<{ recent: Array<Extract<NodeChoice, { kind: "custom" }>> }>("/api/node/recent").then((r) => r.recent),
    choose: (body: { kind: "official" } | { kind: "image"; image: string } | { kind: "recent"; image: string }) =>
      request<{ choice: NodeChoice }>("/api/node/choice", { method: "POST", body: JSON.stringify(body) }).then((r) => r.choice),
    /** Builds kaspad from a git branch with rusty-kaspa's Dockerfile, as a job; on success it becomes the choice. */
    build: (repo: string, branch: string) => request<{ job: JobSummary }>("/api/node/build", { method: "POST", body: JSON.stringify({ repo, branch }) }).then((r) => r.job),
    /** Builds the node from a rusty-kaspa folder on this machine (changes nobody pushed). */
    buildFolder: (folder: string) => request<{ job: JobSummary }>("/api/node/build", { method: "POST", body: JSON.stringify({ folder }) }).then((r) => r.job),
    cargo: {
      packages: (folder: string) => request<{ packages: string[] }>(`/api/node/cargo/packages?folder=${encodeURIComponent(folder)}`).then((r) => r.packages),
      run: (req: { folder: string; action: "test" | "bench"; pkg: string; filter: string; targetDir: string }) =>
        request<{ job: JobSummary }>("/api/node/cargo", { method: "POST", body: JSON.stringify(req) }).then((r) => r.job),
      stop: (job: string) => request<{ stopped: boolean }>("/api/node/cargo/stop", { method: "POST", body: JSON.stringify({ job }) }).then((r) => r.stopped)
    }
  },
  vsx: {
    search: (q: string, size = 24) => request<{ total: number; hits: import("@/store/vsx").VsxSearchHit[] }>(`/api/vsx/search?q=${encodeURIComponent(q)}&size=${size}`),
    installed: () => request<{ installed: import("@/store/vsx").InstalledVsx[] }>("/api/vsx/installed").then((r) => r.installed),
    install: (namespace: string, name: string, version?: string) =>
      request<{ extension: import("@/store/vsx").InstalledVsx }>("/api/vsx/install", { method: "POST", body: JSON.stringify({ namespace, name, version }) }).then((r) => r.extension),
    setEnabled: (id: string, enabled: boolean) => request<{ ok: true }>("/api/vsx/enable", { method: "POST", body: JSON.stringify({ id, enabled }) }),
    uninstall: (id: string) => request<{ ok: true }>(`/api/vsx/${encodeURIComponent(id)}`, { method: "DELETE" }),
    /** URL of a file inside an installed extension (theme json, grammar, snippets). */
    fileUrl: (id: string, relative: string) => `/api/vsx/file/${encodeURIComponent(id)}/${relative.split("/").map(encodeURIComponent).join("/")}`
  },
  /** Probes whether the HardKas dev-server (:7420) is listening without causing proxy 502s. */
  devStatus: () => request<{ available: boolean; url: string }>("/api/dev/status"),
  /** Raw call to the HardKas dev-server through the proxy, e.g. dev("/accounts"). */
  dev: async <T = unknown>(path: string, init?: RequestInit): Promise<T> => {
    const status = await request<{ available: boolean; url: string }>("/api/dev/status");
    if (!status.available) {
      throw new IdeApiError("DEV_SERVER_UNREACHABLE", `HardKas dev-server is not running at ${status.url}. Start it with "hardkas dev" in the project folder.`, 503);
    }
    return request<T>(`/api/dev${path}`, init);
  },
  silver: {
    /** Non-polluting inline compile check via temporary `--out` path. */
    check: (body: { filePath: string; content?: string; constructorArgs?: string }) =>
      request<{
        check: {
          ok: boolean;
          code?: string;
          message: string;
          contracts?: unknown[];
          raw?: unknown;
        };
      }>("/api/silver/check", { method: "POST", body: JSON.stringify(body) }).then((r) => r.check)
  },
  scripts: () => request<{ root: string; packages: WorkspacePackageScripts[] }>("/api/scripts"),
  terminal: {
    stop: (id: string) => request<{ stopped: boolean }>(`/api/terminal/${encodeURIComponent(id)}/stop`, { method: "POST" })
  }
};
