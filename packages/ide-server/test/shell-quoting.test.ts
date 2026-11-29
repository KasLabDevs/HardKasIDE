import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

process.env.HARDKAS_IDE_NO_LISTEN = "1";
const { shellSpawnArgs } = await import("../src/runner.js");

describe("shellSpawnArgs — Windows paths with spaces", () => {
  it("quotes a command and arguments that hold spaces, only for cmd.exe", () => {
    const cmd = "C:\\Users\\Ana Maria\\app\\node_modules\\.bin\\hardkas.cmd";
    assert.deepEqual(shellSpawnArgs(cmd, ["silver", "compile", "contracts/My Escrow.sil"], true, "win32"), [
      `"${cmd}"`,
      ["silver", "compile", '"contracts/My Escrow.sil"']
    ]);
    // No shell, or not Windows: Node passes argv as is, nothing to quote.
    assert.deepEqual(shellSpawnArgs(cmd, ["a b"], false, "win32"), [cmd, ["a b"]]);
    assert.deepEqual(shellSpawnArgs("/home/ana maria/hardkas", ["a b"], true, "linux"), ["/home/ana maria/hardkas", ["a b"]]);
    // An argument that already carries quotes is left to the caller.
    assert.deepEqual(shellSpawnArgs("npx.cmd", ['{"a": 1}'], true, "win32"), ["npx.cmd", ['{"a": 1}']]);
  });

  it("really runs a .cmd under a folder with a space (Windows only)", { skip: process.platform !== "win32" }, () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "hardkas ide space-"));
    try {
      const bin = path.join(dir, "echo args.cmd");
      writeFileSync(bin, "@echo [%~1] [%~2]\r\n", "ascii");
      const [command, args] = shellSpawnArgs(bin, ["one", "two words"], true);
      const r = spawnSync(command, args, { shell: true, encoding: "utf8", windowsHide: true });
      assert.equal(r.stdout.trim(), "[one] [two words]", r.stderr);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
