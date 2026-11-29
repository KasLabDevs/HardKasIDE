import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deleteConversation, MAX_CONVERSATIONS, saveConversation, setActive, titleOf, type ConversationBook } from "./conversations";
import { BOOK_KEY, useAssistant } from "./assistant";

type T = { role: string; content: string };
const q = (content: string): T[] => [
  { role: "user", content },
  { role: "assistant", content: "ok" }
];

describe("conversations per project", () => {
  it("names a conversation after its first question", () => {
    expect(titleOf(q("  Write an   escrow  "))).toBe("Write an escrow");
    expect(titleOf([])).toBe("New conversation");
    expect(titleOf(q("x".repeat(80)))).toHaveLength(60);
  });

  it("keeps each project's conversations apart, most recent first, and drops empty ones", () => {
    let book: ConversationBook<T> = {};
    book = saveConversation(book, "/a", "c1", q("escrow"), 1);
    book = saveConversation(book, "/a", "c2", q("auction"), 2);
    book = saveConversation(book, "/b", "c3", q("counter"), 3);
    expect(book["/a"].list.map((c) => c.id)).toEqual(["c2", "c1"]);
    expect(book["/a"].active).toBe("c2");
    expect(book["/b"].list.map((c) => c.title)).toEqual(["counter"]);

    book = saveConversation(book, "/a", "c1", q("escrow again"), 4);
    expect(book["/a"].list.map((c) => c.id)).toEqual(["c1", "c2"]);
    book = saveConversation(book, "/a", "c9", [], 5);
    expect(book["/a"].list).toHaveLength(2);

    book = setActive(book, "/a", "c2");
    book = deleteConversation(book, "/a", "c2");
    expect(book["/a"]).toEqual({ active: null, list: [expect.objectContaining({ id: "c1" })] });
  });

  it("keeps at most MAX_CONVERSATIONS per project", () => {
    let book: ConversationBook<T> = {};
    for (let i = 0; i < MAX_CONVERSATIONS + 5; i++) book = saveConversation(book, "/a", `c${i}`, q(`q${i}`), i);
    expect(book["/a"].list).toHaveLength(MAX_CONVERSATIONS);
    expect(book["/a"].list[0].id).toBe(`c${MAX_CONVERSATIONS + 4}`);
  });
});

describe("the Assistant follows the open project", () => {
  const original = globalThis.localStorage;
  beforeEach(() => {
    const bag = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => bag.get(k) ?? null,
        setItem: (k: string, v: string) => void bag.set(k, v),
        removeItem: (k: string) => void bag.delete(k)
      }
    });
    useAssistant.setState({ project: null, turns: [], conversations: [], busy: false });
  });
  afterEach(() => {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: original });
  });

  const ask = (prompt: string) => {
    const id = useAssistant.getState().startTurnPair("chat", prompt);
    useAssistant.getState().finishTurn(id, { content: "answer", ok: true });
  };

  it("switching projects shows that project's chat; New keeps the old one in the list; any can be reopened", () => {
    const s = () => useAssistant.getState();
    s().setProject("/merchant-pos-demo");
    ask("Write an escrow");
    expect(s().conversations.map((c) => c.title)).toEqual(["Write an escrow"]);

    s().setProject("/juegoKASpa");
    expect(s().turns).toEqual([]);
    expect(s().conversations).toEqual([]);
    ask("Explain the game contract");

    s().setProject("/merchant-pos-demo");
    expect(s().turns[0].content).toBe("Write an escrow");

    const first = s().conversationId;
    s().clear();
    expect(s().turns).toEqual([]);
    ask("Write an auction");
    expect(s().conversations.map((c) => c.title)).toEqual(["Write an auction", "Write an escrow"]);

    s().openConversation(first);
    expect(s().turns[0].content).toBe("Write an escrow");
    expect(JSON.parse(localStorage.getItem(BOOK_KEY) ?? "{}")["/merchant-pos-demo"].active).toBe(first);

    s().removeConversation(first);
    expect(s().turns).toEqual([]);
    expect(s().conversations.map((c) => c.title)).toEqual(["Write an auction"]);
  });
});
