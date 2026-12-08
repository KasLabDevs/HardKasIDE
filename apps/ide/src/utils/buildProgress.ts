/**
 * Progress of a custom node build, read from its log: `docker build --progress=plain` steps (`#12 [builder 5/6] RUN
 * …`, `#12 CACHED`) and cargo's `Compiling <crate> v<version>` lines. Only what the log says: no guessed percentages.
 */
export interface BuildProgress {
  /** The IDE's own phase, from its `[n/3]` lines. */
  phase: string | null;
  /** The Dockerfile step running now, e.g. "builder 5/6 · RUN cargo build --release --bin kaspad". */
  step: string | null;
  /** Docker steps reused from an earlier build. */
  cachedSteps: number;
  /** Crates cargo has compiled so far, and the last one. */
  crates: number;
  lastCrate: string | null;
  /** The image is built and pinned. */
  finished: boolean;
}

const PHASES: Record<string, string> = { "1": "Compiling the node", "2": "Making it runnable by HardKas", "3": "Pinning the image" };

export function readBuildProgress(log: string): BuildProgress {
  let phase: string | null = null;
  let step: string | null = null;
  const cached = new Set<string>();
  const crates = new Set<string>();
  let lastCrate: string | null = null;
  for (const line of log.split(/\r?\n/)) {
    const ph = /^\[(\d)\/3\]\s*(.*)$/.exec(line);
    if (ph) phase = `${ph[1]}/3 ${PHASES[ph[1]] ?? ph[2]}`;
    const st = /^#(\d+) \[([^\]]+)\] (.*)$/.exec(line);
    if (st) step = `${st[2]} · ${st[3].replace(/--mount=\S+\s*/g, "").trim()}`.slice(0, 160);
    const ca = /^#(\d+) CACHED\s*$/.exec(line);
    if (ca) cached.add(ca[1]);
    const cr = /Compiling ([A-Za-z0-9_-]+) v([0-9][^\s]*)/.exec(line);
    if (cr) {
      crates.add(`${cr[1]}@${cr[2]}`);
      lastCrate = `${cr[1]} ${cr[2]}`;
    }
  }
  return { phase, step, cachedSteps: cached.size, crates: crates.size, lastCrate, finished: /Pinned: /.test(log) };
}

export interface CargoTestResult {
  name: string;
  status: "ok" | "FAILED" | "ignored";
}

export interface CargoBenchResult {
  name: string;
  /** As cargo printed it: "1,234 ns/iter (+/- 56)" or criterion's "[1.2 ms 1.3 ms 1.4 ms]". */
  value: string;
}

export interface CargoSummary {
  tests: CargoTestResult[];
  benches: CargoBenchResult[];
  passed: number;
  failed: number;
  ignored: number;
}

/** Results of `cargo test` / `cargo bench`, from libtest's and criterion's lines in the log. */
export function readCargoResults(log: string): CargoSummary {
  const tests: CargoTestResult[] = [];
  const benches: CargoBenchResult[] = [];
  let criterionName: string | null = null;
  for (const raw of log.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const bench = /^test (\S+) \.\.\. bench:\s+(.+)$/.exec(line);
    if (bench) {
      benches.push({ name: bench[1], value: bench[2].trim() });
      continue;
    }
    const t = /^test (\S+) \.\.\. (ok|FAILED|ignored)\b/.exec(line);
    if (t) {
      tests.push({ name: t[1], status: t[2] as CargoTestResult["status"] });
      continue;
    }
    // criterion: "name            time:   [1.2 ms 1.3 ms 1.4 ms]", or the name on its own line before it
    const crit = /^(\S.*?)\s+time:\s+(\[.+\])$/.exec(line);
    if (crit) {
      benches.push({ name: crit[1].trim(), value: crit[2] });
      criterionName = null;
      continue;
    }
    const critTime = /^\s+time:\s+(\[.+\])$/.exec(line);
    if (critTime && criterionName) {
      benches.push({ name: criterionName, value: critTime[1] });
      criterionName = null;
      continue;
    }
    if (/^[A-Za-z0-9_][^\s]*(\/[^\s]+)*$/.test(line) && !/^(test|running|Running|Compiling|Finished|warning|error)/.test(line)) criterionName = line;
  }
  return {
    tests,
    benches,
    passed: tests.filter((t) => t.status === "ok").length,
    failed: tests.filter((t) => t.status === "FAILED").length,
    ignored: tests.filter((t) => t.status === "ignored").length
  };
}
