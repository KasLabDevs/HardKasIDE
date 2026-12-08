import assert from "node:assert/strict";
import { promises as fs, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

// A temp home for the trust list, and a server that never listens: these tests touch nothing real.
const home = mkdtempSync(path.join(os.tmpdir(), "hk-mv-home-"));
process.env.USERPROFILE = home;
process.env.HOME = home;
process.env.HARDKAS_IDE_NO_LISTEN = "1";

const workspace = await import("../src/workspace.ts");
const wsfs = await import("../src/fs.ts");

const project = mkdtempSync(path.join(os.tmpdir(), "hk-mv-proj-"));
const read = (rel: string) => fs.readFile(path.join(project, ...rel.split("/")), "utf8");

before(async () => {
  await fs.mkdir(path.join(project, "docs"), { recursive: true });
  await fs.writeFile(path.join(project, "a.md"), "outer", "utf8");
  await fs.writeFile(path.join(project, "b.md"), "b", "utf8");
  await fs.writeFile(path.join(project, "docs", "a.md"), "inner", "utf8");
  await workspace.trustFolder(project);
  await workspace.openWorkspace(project);
});

after(async () => {
  workspace.closeWorkspace();
  await fs.rm(project, { recursive: true, force: true });
  await fs.rm(home, { recursive: true, force: true });
});

describe("rename never overwrites", () => {
  it("refuses a move onto an existing file and leaves both files as they were", async () => {
    await assert.rejects(wsfs.rename("a.md", "docs/a.md"), (e: unknown) => (e as { code?: string }).code === "EXISTS");
    assert.equal(await read("a.md"), "outer");
    assert.equal(await read("docs/a.md"), "inner");
  });

  it("moves into a folder when the name is free, and back again", async () => {
    await wsfs.rename("b.md", "docs/b.md");
    assert.equal(await read("docs/b.md"), "b");
    await wsfs.rename("docs/b.md", "b.md");
    assert.equal(await read("b.md"), "b");
  });

  it("still allows a case-only rename", async () => {
    await wsfs.rename("b.md", "B.md");
    const names = await fs.readdir(project);
    assert.ok(names.includes("B.md"));
  });
});
