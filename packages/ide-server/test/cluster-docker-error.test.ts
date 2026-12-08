import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dockerError } from "../src/cluster.js";

describe("dockerError", () => {
  it("keeps the daemon's reason, not the --help footer", () => {
    const stderr = [
      "Unable to find image 'hardkas-ide/kaspad-custom@sha256:4c5b' locally",
      "docker: Error response from daemon: pull access denied for hardkas-ide/kaspad-custom, repository does not exist or may require 'docker login'",
      "",
      "Run 'docker run --help' for more information"
    ].join("\n");
    const msg = dockerError(stderr, "docker run failed");
    assert.match(msg, /Unable to find image/);
    assert.match(msg, /pull access denied/);
    assert.doesNotMatch(msg, /--help/);
  });

  it("falls back to the last lines, then to the fallback", () => {
    assert.equal(dockerError("first\nsecond\nthird", "x"), "second third");
    assert.equal(dockerError("", "docker run failed"), "docker run failed");
  });
});
