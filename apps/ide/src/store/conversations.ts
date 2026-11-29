/**
 * The Assistant's conversations, kept per project (workspace root) in localStorage: switching projects shows that
 * project's conversations, "New" starts another one without losing the others, and any of them can be reopened.
 * Pure functions over a plain object, so the store and the tests share them.
 */

export interface SavedConversation<T> {
  id: string;
  title: string;
  updatedAt: number;
  turns: T[];
}

export interface ProjectConversations<T> {
  active: string | null;
  list: SavedConversation<T>[];
}

export type ConversationBook<T> = Record<string, ProjectConversations<T>>;

export const MAX_CONVERSATIONS = 30;
const TITLE_CHARS = 60;

/** A conversation is named after its first question. */
export function titleOf(turns: Array<{ role: string; content: string }>): string {
  const first = turns.find((t) => t.role === "user" && t.content.trim())?.content.trim().replace(/\s+/g, " ") ?? "";
  if (!first) return "New conversation";
  return first.length > TITLE_CHARS ? `${first.slice(0, TITLE_CHARS - 1)}…` : first;
}

export function projectOf<T>(book: ConversationBook<T>, project: string): ProjectConversations<T> {
  return book[project] ?? { active: null, list: [] };
}

/** Saves `turns` as conversation `id` of `project` (most recent first); an empty conversation is not kept. */
export function saveConversation<T extends { role: string; content: string }>(
  book: ConversationBook<T>,
  project: string,
  id: string,
  turns: T[],
  now = Date.now()
): ConversationBook<T> {
  const p = projectOf(book, project);
  const others = p.list.filter((c) => c.id !== id);
  if (turns.length === 0) return { ...book, [project]: { active: id, list: others } };
  const saved: SavedConversation<T> = { id, title: titleOf(turns), updatedAt: now, turns };
  return { ...book, [project]: { active: id, list: [saved, ...others].slice(0, MAX_CONVERSATIONS) } };
}

export function setActive<T>(book: ConversationBook<T>, project: string, id: string | null): ConversationBook<T> {
  return { ...book, [project]: { ...projectOf(book, project), active: id } };
}

export function deleteConversation<T>(book: ConversationBook<T>, project: string, id: string): ConversationBook<T> {
  const p = projectOf(book, project);
  return { ...book, [project]: { active: p.active === id ? null : p.active, list: p.list.filter((c) => c.id !== id) } };
}

export function newConversationId(): string {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
