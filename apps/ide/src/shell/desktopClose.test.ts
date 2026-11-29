import { describe, expect, it } from "vitest";
import { unsavedSummary } from "./desktopClose";

const file = (path: string, dirty: boolean, kind: "file" | "view" = "file") => ({ path, kind, content: dirty ? "x" : "", savedContent: "" });

describe("unsavedSummary", () => {
  it("names the edited files, not views or saved ones", () => {
    expect(unsavedSummary([file("contracts/Escrow.sil", true), file("a.ts", false), file("view:lineage", true, "view")])).toBe("Escrow.sil");
    expect(unsavedSummary([file("a.sil", true), file("b.ts", true), file("c.md", true), file("d.json", true), file("e.ts", true)])).toBe("a.sil, b.ts, c.md and 2 more");
  });

  it("is null when everything is saved", () => {
    expect(unsavedSummary([file("a.sil", false)])).toBeNull();
    expect(unsavedSummary([])).toBeNull();
  });
});
