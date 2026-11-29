import assert from "node:assert/strict";
import { existsSync, mkdtempSync, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const tempHome = mkdtempSync(path.join(os.tmpdir(), "hardkas-create-home-"));
process.env.USERPROFILE = tempHome;
process.env.HOME = tempHome;
process.env.HARDKAS_IDE_NO_LISTEN = "1";

const { app } = await import("../src/index.js");

async function create(body: Record<string, unknown>, headers: Record<string, string> = {}) {
  const res = await app.request("http://127.0.0.1:7421/api/project/create", {
    method: "POST",
    headers: { host: "127.0.0.1:7421", "content-type": "application/json", ...headers },
    body: JSON.stringify({ template: "init", name: "demo-app", install: false, ...body })
  });
  return { status: res.status, body: (await res.json()) as { ok: boolean; code?: string; message?: string } };
}

after(async () => {
  await fs.rm(tempHome, { recursive: true, force: true });
});

// Only the refusals are exercised here: a request that passes the checks starts the HardKas CLI.
describe("POST /api/project/create — the location folder", () => {
  it("refuses a missing location that is not the default one, and says how to fix it", async () => {
    const missing = path.join(tempHome, "my-hardkas-project");
    const r = await create({ parentDir: missing });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "NO_PARENT_FOLDER");
    assert.match(r.body.message ?? "", /does not exist yet/);
    assert.equal(existsSync(missing), false, "nothing is created without the user's confirmation");
  });

  it("never lets an agent create folders, even when it asks to", async () => {
    const missing = path.join(tempHome, "agent-made");
    const r = await create({ parentDir: missing, createParent: true }, { "x-hardkas-client": "mcp" });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "NO_PARENT_FOLDER");
    assert.equal(existsSync(missing), false);
  });

  it("refuses a location that is a file", async () => {
    const file = path.join(tempHome, "not-a-folder.txt");
    await fs.writeFile(file, "x", "utf8");
    const r = await create({ parentDir: file });
    assert.equal(r.status, 400);
    assert.match(r.body.message ?? "", /is a file/);
  });

  it("refuses a destination that already exists", async () => {
    const parent = path.join(tempHome, "projects");
    await fs.mkdir(path.join(parent, "demo-app"), { recursive: true });
    const r = await create({ parentDir: parent });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "ALREADY_EXISTS");
  });
});
