import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { hardkasNodeEnv, isPinnedImage, loadNodeChoice, NodeChoiceError, readNodeChoice, RUN_LAYER_DOCKERFILE, setNodeChoice, validateBuildRequest } from "../src/nodeChoice.js";

const DIGEST = `sha256:${"a".repeat(64)}`;
const home = await fs.mkdtemp(path.join(os.tmpdir(), "hardkas-ide-nodechoice-"));
const savedHome = process.env.HARDKAS_IDE_HOME;
process.env.HARDKAS_IDE_HOME = home;
after(async () => {
  if (savedHome === undefined) delete process.env.HARDKAS_IDE_HOME;
  else process.env.HARDKAS_IDE_HOME = savedHome;
  await fs.rm(home, { recursive: true, force: true });
});

describe("node choice", () => {
  it("is the official node until a custom one is saved, and a saved one survives a reload", async () => {
    assert.deepEqual(await readNodeChoice(), { kind: "official" });
    await setNodeChoice({ kind: "custom", image: `me/kaspad@${DIGEST}`, source: "image", label: "me/kaspad:falcon", chosenAt: "2026-12-07T00:00:00.000Z" });
    assert.equal((await loadNodeChoice()).kind, "custom");
    await setNodeChoice({ kind: "official" });
    assert.deepEqual(await loadNodeChoice(), { kind: "official" });
  });

  it("a saved custom choice whose image is not pinned reads as the official node", async () => {
    await fs.writeFile(path.join(home, "node.json"), JSON.stringify({ kind: "custom", image: "me/kaspad:latest", source: "image", label: "x" }), "utf8");
    assert.deepEqual(await readNodeChoice(), { kind: "official" });
  });

  it("hands the custom image to hardkas, and strips an inherited one for the official node", () => {
    const base = { PATH: "x", HARDKAS_KASPAD_IMAGE: `other@${DIGEST}` };
    assert.equal(hardkasNodeEnv({ kind: "official" }, base).HARDKAS_KASPAD_IMAGE, undefined);
    assert.equal(hardkasNodeEnv({ kind: "official" }, base).PATH, "x");
    const custom = hardkasNodeEnv({ kind: "custom", image: DIGEST, source: "build", label: "r#b", chosenAt: "" }, {});
    assert.equal(custom.HARDKAS_KASPAD_IMAGE, DIGEST);
    assert.equal(base.HARDKAS_KASPAD_IMAGE, `other@${DIGEST}`, "the base environment is not changed");
  });

  it("pinned means a registry digest or a local image id", () => {
    for (const ok of [`a/b@${DIGEST}`, `a/b:tag@${DIGEST}`, DIGEST]) assert.equal(isPinnedImage(ok), true, ok);
    for (const bad of ["a/b:tag", "a/b", `@${DIGEST}`, `sha256:${"A".repeat(64)}`, `a b@${DIGEST}`, 42]) assert.equal(isPinnedImage(bad), false, String(bad));
  });

  it("builds only from an https repository and a plain branch name, into a local tag", () => {
    const r = validateBuildRequest("https://github.com/someone/rusty-kaspa.git", "falcon-512");
    assert.equal(r.context, "https://github.com/someone/rusty-kaspa.git#falcon-512");
    assert.match(r.tag, /^hardkas-ide\/kaspad-custom:someone-rusty-kaspa-falcon-512$/);
    for (const [repo, branch] of [
      ["git@github.com:a/b.git", "main"],
      ["http://github.com/a/b", "main"],
      ["https://github.com/a/b;rm -rf", "main"],
      ["https://github.com/a/b", "../x"],
      ["https://github.com/a/b", "-x"],
      ["https://github.com/a/b", "a b"]
    ]) {
      assert.throws(() => validateBuildRequest(repo, branch), NodeChoiceError, `${repo} ${branch}`);
    }
  });

  it("the run layer only puts /app on the PATH", () => {
    assert.equal(RUN_LAYER_DOCKERFILE("t:base"), "FROM t:base\nENV PATH=/app:$PATH\n");
  });
});
