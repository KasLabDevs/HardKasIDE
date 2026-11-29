import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { expandWindowsVars, mergePathEntries, posixExtraPathDirs } from "../src/pathEnv.js";

describe("PATH refresh", () => {
  it("appends only the missing entries, keeping the current order", () => {
    assert.equal(
      mergePathEntries("C:\\Windows;C:\\Tools", ["c:\\windows\\", "C:\\Program Files\\nodejs", "", "C:\\Tools"], "win32"),
      "C:\\Windows;C:\\Tools;C:\\Program Files\\nodejs"
    );
    assert.equal(mergePathEntries("/usr/bin:/bin", ["/opt/homebrew/bin", "/usr/bin"], "darwin"), "/usr/bin:/bin:/opt/homebrew/bin");
    // POSIX paths are case-sensitive.
    assert.equal(mergePathEntries("/usr/Bin", ["/usr/bin"], "linux"), "/usr/Bin:/usr/bin");
  });

  it("expands %VAR% like REG_EXPAND_SZ, case-insensitively, leaving unknown ones", () => {
    assert.equal(expandWindowsVars("%SystemRoot%\\system32;%NOPE%\\x", { SYSTEMROOT: "C:\\Windows" }), "C:\\Windows\\system32;%NOPE%\\x");
  });

  it("offers the usual macOS/Linux folders that exist", () => {
    const dirs = posixExtraPathDirs("/Users/ana", (p) => p === "/opt/homebrew/bin" || p === "/Users/ana/.volta/bin");
    assert.deepEqual(dirs, ["/opt/homebrew/bin", "/Users/ana/.volta/bin"]);
  });
});
