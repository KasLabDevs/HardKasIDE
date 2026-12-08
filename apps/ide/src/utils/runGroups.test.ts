import { describe, expect, it } from "vitest";
import { groupRuns, parseRunName } from "./runGroups";

const n = (name: string) => ({ name });

describe("parseRunName", () => {
  it("reads prefix, time and sequence", () => {
    expect(parseRunName("run-1790957492931-2")).toEqual({ prefix: "run", at: 1790957492931, seq: 2 });
    expect(parseRunName("probe-double-spend-1790956387046")).toEqual({ prefix: "probe-double-spend", at: 1790956387046, seq: 0 });
    expect(parseRunName("contracts")).toBeNull();
    expect(parseRunName("v-0000000000123")).toBeNull();
  });
});

describe("groupRuns", () => {
  it("leaves a short list alone", () => {
    const nodes = [n("run-1790941490293"), n("README.md")];
    expect(groupRuns(nodes)).toEqual({ plain: nodes, groups: [] });
  });

  it("groups by prefix, newest first, groups by their newest run", () => {
    const runs = Array.from({ length: 12 }, (_, i) => n(`run-${1790941490000 + i * 1000}-1`));
    const nodes = [...runs, n("covenant-1790999999999"), n("covenant-1790999999000"), n("notes.txt")];
    const { plain, groups } = groupRuns(nodes);
    expect(plain.map((p) => p.name)).toEqual(["notes.txt"]);
    expect(groups.map((g) => g.prefix)).toEqual(["covenant", "run"]);
    expect(groups[1].items[0].node.name).toBe("run-1790941501000-1");
    expect(groups[1].items).toHaveLength(12);
  });

  it("keeps a kind with a single run as a plain row", () => {
    const runs = Array.from({ length: 12 }, (_, i) => n(`run-${1790941490000 + i * 1000}`));
    const { plain, groups } = groupRuns([...runs, n("covenant-1790999999999")]);
    expect(plain.map((p) => p.name)).toEqual(["covenant-1790999999999"]);
    expect(groups.map((g) => g.prefix)).toEqual(["run"]);
  });
});
