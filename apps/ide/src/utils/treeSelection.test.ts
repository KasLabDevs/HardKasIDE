import { describe, expect, it } from "vitest";
import { EMPTY_SELECTION, planMove, selectOnClick, topLevelPaths, undoMoves } from "./treeSelection";

const rows = ["a", "b", "c", "d", "e"];
const plain = { shift: false, toggle: false };
const ctrl = { shift: false, toggle: true };
const shift = { shift: true, toggle: false };

describe("Explorer multi-selection", () => {
  it("a plain click selects one row and sets the anchor", () => {
    expect(selectOnClick({ paths: ["a", "b"], anchor: "a" }, "c", plain, rows)).toEqual({ paths: ["c"], anchor: "c" });
  });

  it("Ctrl + click adds and removes rows", () => {
    let s = selectOnClick(EMPTY_SELECTION, "b", plain, rows);
    s = selectOnClick(s, "d", ctrl, rows);
    expect(s.paths).toEqual(["b", "d"]);
    s = selectOnClick(s, "b", ctrl, rows);
    expect(s.paths).toEqual(["d"]);
  });

  it("Shift + click selects the range from the anchor, in either direction", () => {
    const s = selectOnClick(EMPTY_SELECTION, "b", plain, rows);
    expect(selectOnClick(s, "d", shift, rows).paths).toEqual(["b", "c", "d"]);
    expect(selectOnClick(s, "a", shift, rows).paths).toEqual(["a", "b"]);
    // a second Shift + click keeps the same anchor
    expect(selectOnClick(selectOnClick(s, "d", shift, rows), "e", shift, rows).paths).toEqual(["b", "c", "d", "e"]);
  });

  it("Ctrl + Shift + click adds the range to the selection", () => {
    let s = selectOnClick(EMPTY_SELECTION, "a", plain, rows);
    s = selectOnClick(s, "d", ctrl, rows);
    expect(selectOnClick(s, "e", { shift: true, toggle: true }, rows).paths).toEqual(["a", "d", "e"]);
  });

  it("deleting or moving a folder skips what is inside it", () => {
    expect(topLevelPaths(["src", "src/a.ts", "src/x/b.ts", "srcfile.ts", "test/c.ts"])).toEqual(["src", "srcfile.ts", "test/c.ts"]);
  });
});

describe("planMove", () => {
  it("moves each selected row into the folder, skipping what is already there", () => {
    expect(planMove(["a.md", "docs/b.md", "src/c.ts"], "docs")).toEqual({
      moves: [
        { from: "a.md", to: "docs/a.md" },
        { from: "src/c.ts", to: "docs/c.ts" }
      ],
      refused: []
    });
  });

  it("moves a folder once, not the files inside it again", () => {
    expect(planMove(["src", "src/c.ts"], "lib").moves).toEqual([{ from: "src", to: "lib/src" }]);
  });

  it("refuses a folder dropped on itself or inside itself", () => {
    expect(planMove(["src"], "src").refused).toHaveLength(1);
    expect(planMove(["src"], "src/inner").refused).toHaveLength(1);
    expect(planMove(["src"], "src2").moves).toEqual([{ from: "src", to: "src2/src" }]);
  });

  it("moves to the project root with an empty folder", () => {
    expect(planMove(["docs/a.md"], "").moves).toEqual([{ from: "docs/a.md", to: "a.md" }]);
  });

  it("undoes the last move first", () => {
    expect(undoMoves([{ from: "a", to: "d/a" }, { from: "b", to: "d/b" }])).toEqual([
      { from: "d/b", to: "b" },
      { from: "d/a", to: "a" }
    ]);
  });
});