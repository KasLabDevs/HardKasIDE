import { describe, expect, it } from "vitest";
import { useIde } from "@/store/ide";
import { describeRejection, installUnhandledErrorReporting } from "./unhandledErrors";

describe("unhandled rejection reporting", () => {
  it("describes real failures and ignores cancellations", () => {
    expect(describeRejection(new Error("Could not create account bob"))).toBe("Could not create account bob");
    expect(describeRejection("plain text")).toBe("plain text");
    expect(describeRejection({ code: "X" })).toBe('{"code":"X"}');
    expect(describeRejection(Object.assign(new Error("aborted"), { name: "AbortError" }))).toBeNull();
    expect(describeRejection(new Error("Canceled"))).toBeNull();
    expect(describeRejection(undefined)).toBeNull();
  });

  it("puts a failed action in the Console journal and the status bar", () => {
    let handler: ((e: PromiseRejectionEvent) => void) | null = null;
    installUnhandledErrorReporting({
      addEventListener: ((type: string, fn: (e: PromiseRejectionEvent) => void) => {
        if (type === "unhandledrejection") handler = fn;
      }) as Window["addEventListener"]
    });
    handler!({ reason: new Error("Workspace folder was moved") } as PromiseRejectionEvent);
    const s = useIde.getState();
    expect(s.journal.at(-1)).toMatchObject({ kind: "error", text: "Workspace folder was moved" });
    expect(s.statusMessage).toContain("Failed: Workspace folder was moved");
  });
});
