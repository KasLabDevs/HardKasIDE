import { describe, expect, it } from "vitest";
import { readBuildProgress, readCargoResults } from "./buildProgress";

describe("custom node build progress", () => {
  it("reads the phase, the Docker step, cached steps and compiled crates from the log", () => {
    const log = [
      "[1/3] Building kaspad from C:\\rk (branch demo) with its docker/Dockerfile.kaspad. The first build...",
      "#7 [chef 2/3] RUN apk --no-cache add musl-dev",
      "#7 CACHED",
      "#12 [builder 5/6] RUN --mount=type=cache,id=cargo-registry,target=/usr/local/cargo/registry cargo build --release --bin kaspad",
      "#12 41.2    Compiling serde v1.0.219",
      "#12 43.0    Compiling kaspa-rpc-core v2.1.0 (/app/rpc/core)",
      "#12 43.1    Compiling serde v1.0.219"
    ].join("\n");
    const p = readBuildProgress(log);
    expect(p.phase).toBe("1/3 Compiling the node");
    expect(p.step).toBe("builder 5/6 · RUN cargo build --release --bin kaspad");
    expect(p.cachedSteps).toBe(1);
    expect(p.crates).toBe(2);
    expect(p.lastCrate).toBe("serde 1.0.219");
    expect(p.finished).toBe(false);
    expect(readBuildProgress(log + "\nPinned: sha256:abc").finished).toBe(true);
  });
});

describe("cargo test / bench results", () => {
  it("reads libtest results and benches", () => {
    const log = [
      "running 3 tests",
      "test api::ops::tests::names ... ok",
      "test model::tests::hello ... FAILED",
      "test slow::thing ... ignored, takes long",
      "test bench_hash ... bench:       1,234 ns/iter (+/- 56)",
      "test result: FAILED. 1 passed; 1 failed; 1 ignored"
    ].join("\n");
    const r = readCargoResults(log);
    expect(r.tests.map((t) => t.status)).toEqual(["ok", "FAILED", "ignored"]);
    expect([r.passed, r.failed, r.ignored]).toEqual([1, 1, 1]);
    expect(r.benches).toEqual([{ name: "bench_hash", value: "1,234 ns/iter (+/- 56)" }]);
  });

  it("reads criterion benches, with the name on the same line or the line before", () => {
    const log = ["mass/calc          time:   [1.20 ms 1.30 ms 1.40 ms]", "a_very_long_benchmark_name/with/parts", "                        time:   [5.0 us 5.1 us 5.2 us]"].join("\n");
    expect(readCargoResults(log).benches).toEqual([
      { name: "mass/calc", value: "[1.20 ms 1.30 ms 1.40 ms]" },
      { name: "a_very_long_benchmark_name/with/parts", value: "[5.0 us 5.1 us 5.2 us]" }
    ]);
  });
});
