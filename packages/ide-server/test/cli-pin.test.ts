import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildDefaultHardkasConfig } from "../src/frontendScaffold.js";
import { HARDKAS_CLI_VERSION } from "../src/runner.js";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/**
 * HARDKAS_CLI_VERSION (src/runner.ts) is the one place the IDE reads its CLI version from. Two files outside the
 * TypeScript sources have to spell it out; this fails when one of them is left behind on the next change of the pin.
 */
describe("the pinned HardKas CLI version", () => {
  it("is a plain semver", () => {
    assert.match(HARDKAS_CLI_VERSION, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  });

  it("is the version CI and the template check install silverc with", async () => {
    for (const file of [".github/workflows/ci.yml", "scripts/check-templates.mjs"]) {
      const text = await fs.readFile(path.join(REPO, file), "utf8");
      const named = [...text.matchAll(/@hardkas\/cli@(\d[\w.-]*)/g)].map((m) => m[1]);
      assert.ok(named.length > 0, `${file} no longer names an @hardkas/cli version: update this test`);
      assert.deepEqual([...new Set(named)], [HARDKAS_CLI_VERSION], `${file} must install the CLI the IDE pins`);
    }
  });

  it("heads the default hardkas.config.ts, which loads with nothing installed", async () => {
    const source = buildDefaultHardkasConfig();
    assert.ok(source.includes(`HardKAS v${HARDKAS_CLI_VERSION} Configuration`));
    // The IDE writes this file into folders where `npm install` may not have run yet: an import would stop every command.
    assert.doesNotMatch(source, /^\s*import\s/m);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hk-default-config-"));
    try {
      const file = path.join(dir, "hardkas.config.mjs");
      await fs.writeFile(file, source, "utf8");
      const loaded = (await import(pathToFileURL(file).href)) as {
        default: {
          execution: { default: string; targets: Record<string, { mode: string; network: string }> };
          network: { allowPublic: boolean };
          networks: Record<string, { kind: string; rpcUrl?: string }>;
        };
      };
      const config = loaded.default;
      assert.equal(config.execution.default, "simulator");
      assert.deepEqual(Object.keys(config.execution.targets), ["simulator", "localnet"]);
      assert.equal(config.execution.targets.localnet.network, "simnet");
      assert.equal(config.network.allowPublic, false);
      assert.equal(config.networks.simnet.rpcUrl, "ws://127.0.0.1:18210");
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });
});
