import { usePreferences } from "./preferences";
import { create } from "zustand";
import type { AssistantAuthStatus, AssistantConfigView, AssistantKeyCommands, AssistantKeyState } from "@/api/client";
import {
  deleteConversation,
  newConversationId,
  projectOf,
  saveConversation,
  setActive,
  type ConversationBook
} from "./conversations";

/**
 * Unified Assistant conversation state (Claude Code / Gemini style):
 * Ask (read-only) and Agent (autonomous tools) turns live together in a continuous thread. Each project keeps its
 * own conversations in localStorage (see ./conversations); API keys always stay on ide-server.
 */

export interface AgentStep {
  id: string;
  title: string;
  tool: string;
  status: "running" | "succeeded" | "failed";
  input?: Record<string, unknown>;
  output?: string;
  error?: string;
}

export interface AssistantTurn {
  id: number;
  role: "user" | "assistant";
  mode: "chat" | "agent";
  content: string;
  attachedFile?: string | null;
  streaming?: boolean;
  thoughts?: string[];
  steps?: AgentStep[];
  pendingConfirm?: { id: string; command: string } | null;
  error?: string;
  ok?: boolean;
  startedAt?: number;
  endedAt?: number;
}

export interface AnswerMeta {
  model: string;
  docs: { mode: string; chars: number; stale: boolean } | null;
}

const KEY = "hardkas-ide.assistant.thread.v2";
export const BOOK_KEY = "hardkas-ide.assistant.conversations.v1";

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: number;
}
const MODE_KEY = "hardkas-ide.assistant.mode";
const MAX_SAVED = 40;

function sanitizeStep(s: unknown): AgentStep | null {
  if (!s || typeof s !== "object") return null;
  const r = s as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.title !== "string" || typeof r.tool !== "string") return null;
  const status = r.status === "succeeded" || r.status === "failed" ? r.status : "failed";
  return {
    id: r.id,
    title: r.title,
    tool: r.tool,
    status,
    input: r.input && typeof r.input === "object" && !Array.isArray(r.input) ? (r.input as Record<string, unknown>) : undefined,
    output: typeof r.output === "string" ? r.output : undefined,
    error: typeof r.error === "string" ? r.error : undefined
  };
}

/** The single thread older versions kept for every project (moved into the first project opened). */
function loadLegacy(): AssistantTurn[] {
  try {
    return sanitizeTurns(JSON.parse(localStorage.getItem(KEY) ?? "[]"));
  } catch {
    return [];
  }
}

function loadBook(): ConversationBook<AssistantTurn> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(BOOK_KEY) ?? "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const book: ConversationBook<AssistantTurn> = {};
    for (const [project, value] of Object.entries(raw as Record<string, unknown>)) {
      const v = value as { active?: unknown; list?: unknown };
      if (!v || !Array.isArray(v.list)) continue;
      const list = v.list
        .filter((c): c is Record<string, unknown> => !!c && typeof c === "object" && typeof (c as { id?: unknown }).id === "string")
        .map((c) => ({
          id: c.id as string,
          title: typeof c.title === "string" ? c.title : "Conversation",
          updatedAt: typeof c.updatedAt === "number" ? c.updatedAt : 0,
          turns: sanitizeTurns(c.turns)
        }));
      book[project] = { active: typeof v.active === "string" ? v.active : null, list };
    }
    return book;
  } catch {
    return {};
  }
}

function saveBook(book: ConversationBook<AssistantTurn>): void {
  try {
    localStorage.setItem(BOOK_KEY, JSON.stringify(book));
  } catch {
    // storage unavailable or full: conversations last for the session only
  }
}

function summaries(book: ConversationBook<AssistantTurn>, project: string | null): ConversationSummary[] {
  return project ? projectOf(book, project).list.map(({ id, title, updatedAt }) => ({ id, title, updatedAt })) : [];
}

function sanitizeTurns(raw: unknown): AssistantTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
      .filter((t): t is Record<string, unknown> => !!t && typeof t === "object" && (t.role === "user" || t.role === "assistant") && typeof t.content === "string")
      .map((t, i) => ({
        id: typeof t.id === "number" ? t.id : i + 1,
        role: t.role as "user" | "assistant",
        mode: t.mode === "agent" ? "agent" : "chat",
        content: t.content as string,
        attachedFile: typeof t.attachedFile === "string" ? t.attachedFile : undefined,
        streaming: false,
        thoughts: Array.isArray(t.thoughts) ? t.thoughts.filter((x): x is string => typeof x === "string") : undefined,
        steps: Array.isArray(t.steps) ? t.steps.map(sanitizeStep).filter((x): x is AgentStep => x !== null) : undefined,
        pendingConfirm: null,
        error: typeof t.error === "string" ? t.error : undefined,
        ok: typeof t.ok === "boolean" ? t.ok : undefined,
        startedAt: typeof t.startedAt === "number" ? t.startedAt : undefined,
        endedAt: typeof t.endedAt === "number" ? t.endedAt : undefined
      }));
}

function loadMode(): "chat" | "agent" {
  try {
    const saved = localStorage.getItem(MODE_KEY);
    return saved === "chat" ? "chat" : "agent";
  } catch {
    return "agent";
  }
}

/** Saves the conversation into its project's list; returns the list to show (before a project opens: nothing saved). */
function persist(project: string | null, conversationId: string, turns: AssistantTurn[]): ConversationSummary[] {
  if (!project) return [];
  const clean = turns
    .filter((t) => !t.streaming)
    .slice(-MAX_SAVED)
    .map(({ pendingConfirm: _pc, ...rest }) => rest as AssistantTurn);
  const book = saveConversation(loadBook(), project, conversationId, clean);
  saveBook(book);
  return summaries(book, project);
}

let seq = Date.now();

interface AssistantState {
  mode: "chat" | "agent";
  turns: AssistantTurn[];
  busy: boolean;
  config: AssistantConfigView | null;
  auth: AssistantAuthStatus | null;
  defaults: Record<"opencode" | "anthropic" | "openai", { baseUrl: string; model: string }> | null;
  keyCommands: AssistantKeyCommands | null;
  keyStates: Record<"anthropic" | "openai", AssistantKeyState> | null;
  meta: AnswerMeta | null;
  includeFile: boolean;
  settingsOpen: boolean;
  setMode(m: "chat" | "agent"): void;
  startTurnPair(mode: "chat" | "agent", prompt: string, attachedFile?: string | null): number;
  append(id: number, text: string): void;
  addThought(id: number, thought: string): void;
  upsertStep(id: number, step: AgentStep): void;
  setConfirm(id: number, confirm: { id: string; command: string } | null): void;
  finishTurn(id: number, opts: { content?: string; error?: string; ok?: boolean }): void;
  /** Starts a new conversation; the current one stays in the project's list. */
  clear(): void;
  /** The open project (workspace root): its conversations, its last one open. */
  project: string | null;
  conversationId: string;
  /** This project's saved conversations, most recent first. */
  conversations: ConversationSummary[];
  setProject(root: string | null): void;
  openConversation(id: string): void;
  removeConversation(id: string): void;
  /** Another window (the agent popped out) changed the conversations: show what it saved. */
  syncFromStorage(): void;
  setBusy(b: boolean): void;
  setConfig(
    c: AssistantConfigView,
    defaults?: AssistantState["defaults"],
    keyCommands?: AssistantState["keyCommands"],
    keyStates?: AssistantState["keyStates"]
  ): void;
  setAuth(auth: AssistantAuthStatus | null): void;
  setMeta(m: AnswerMeta | null): void;
  setIncludeFile(v: boolean): void;
  setSettingsOpen(v: boolean): void;
}

export const useAssistant = create<AssistantState>((set, get) => ({
  mode: loadMode(),
  turns: [],
  project: null,
  conversationId: newConversationId(),
  conversations: [],
  busy: false,
  config: null,
  auth: null,
  defaults: null,
  keyCommands: null,
  keyStates: null,
  meta: null,
  includeFile: true,
  settingsOpen: false,

  setMode: (mode) => {
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      // ignore
    }
    set({ mode });
  },

  startTurnPair: (mode, prompt, attachedFile) => {
    const userId = ++seq;
    const answerId = ++seq;
    set((s) => {
      const next: AssistantTurn[] = [
        ...s.turns,
        { id: userId, role: "user", mode, content: prompt, attachedFile: attachedFile ?? undefined },
        {
          id: answerId,
          role: "assistant",
          mode,
          content: "",
          streaming: true,
          thoughts: mode === "agent" ? [] : undefined,
          steps: mode === "agent" ? [] : undefined,
          pendingConfirm: null,
          startedAt: Date.now()
        }
      ];
      return { turns: next, busy: true };
    });
    return answerId;
  },

  append: (id, text) =>
    set((s) => ({
      turns: s.turns.map((t) => (t.id === id ? { ...t, content: t.content + text } : t))
    })),

  addThought: (id, thought) =>
    set((s) => ({
      turns: s.turns.map((t) => (t.id === id ? { ...t, thoughts: [...(t.thoughts ?? []), thought] } : t))
    })),

  upsertStep: (id, step) =>
    set((s) => ({
      turns: s.turns.map((t) => {
        if (t.id !== id) return t;
        const steps = t.steps ?? [];
        const idx = steps.findIndex((x) => x.id === step.id);
        const nextSteps = idx >= 0 ? steps.map((x, i) => (i === idx ? { ...x, ...step } : x)) : [...steps, step];
        return { ...t, steps: nextSteps };
      })
    })),

  setConfirm: (id, confirm) =>
    set((s) => ({
      turns: s.turns.map((t) => (t.id === id ? { ...t, pendingConfirm: confirm } : t))
    })),

  finishTurn: (id, { content, error, ok }) =>
    set((s) => {
      const turns = s.turns.map((t) =>
        t.id === id
          ? {
              ...t,
              content: content !== undefined ? content : t.content,
              streaming: false,
              pendingConfirm: null,
              error,
              ok: ok ?? !error,
              endedAt: Date.now()
            }
          : t
      );
      const conversations = persist(s.project, s.conversationId, turns);
      return { turns, busy: false, conversations: s.project ? conversations : s.conversations };
    }),

  clear: () => {
    const { project } = get();
    const conversationId = newConversationId();
    if (project) saveBook(setActive(loadBook(), project, conversationId));
    set({ turns: [], busy: false, conversationId });
  },

  setProject: (root) => {
    if (root === get().project) return;
    if (!root) {
      set({ project: null, turns: [], conversations: [], conversationId: newConversationId() });
      return;
    }
    let book = loadBook();
    // The one thread older versions kept goes to the first project opened, then the old key is dropped.
    const legacy = loadLegacy();
    if (legacy.length > 0) {
      book = saveConversation(book, root, newConversationId(), legacy);
      saveBook(book);
      try {
        localStorage.removeItem(KEY);
      } catch {
        // ignore
      }
    }
    const p = projectOf(book, root);
    const open = p.list.find((c) => c.id === p.active) ?? (p.active ? null : p.list[0]) ?? null;
    set({
      project: root,
      conversationId: open?.id ?? p.active ?? newConversationId(),
      turns: open?.turns ?? [],
      conversations: summaries(book, root),
      busy: false
    });
  },

  openConversation: (id) => {
    const { project } = get();
    if (!project) return;
    const book = setActive(loadBook(), project, id);
    saveBook(book);
    const found = projectOf(book, project).list.find((c) => c.id === id);
    if (found) set({ conversationId: id, turns: found.turns, busy: false });
  },

  removeConversation: (id) => {
    const { project, conversationId } = get();
    if (!project) return;
    const book = deleteConversation(loadBook(), project, id);
    saveBook(book);
    set({
      conversations: summaries(book, project),
      ...(id === conversationId ? { conversationId: newConversationId(), turns: [], busy: false } : {})
    });
  },

  syncFromStorage: () => {
    const { project, busy } = get();
    if (!project || busy) return;
    const book = loadBook();
    const p = projectOf(book, project);
    const open = p.list.find((c) => c.id === p.active);
    set({
      conversations: summaries(book, project),
      ...(p.active ? { conversationId: p.active, turns: open?.turns ?? [] } : {})
    });
  },

  setBusy: (busy) => set({ busy }),
  setConfig: (config, defaults, keyCommands, keyStates) =>
    set((s) => ({
      config,
      defaults: defaults ?? s.defaults,
      keyCommands: keyCommands ?? s.keyCommands,
      keyStates: keyStates ?? s.keyStates
    })),
  setAuth: (auth) => set({ auth }),
  setMeta: (meta) => set({ meta }),
  setIncludeFile: (includeFile) => set({ includeFile }),
  // Model & provider settings live in the Preferences window (Tools > Assistant), not in a popup of the panel.
  setSettingsOpen: (open) => {
    if (open) usePreferences.getState().openPreferences("assistant");
    set({ settingsOpen: false });
  }
}));
