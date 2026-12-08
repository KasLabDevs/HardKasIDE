import { execFile, spawn, type ChildProcess } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

/**
 * `cargo test` / `cargo bench` on a local rusty-kaspa checkout, for the IDE's rusty-kaspa view: the user's own copy of
 * the node, where they try a change before building it into a custom node. Only a folder that is a rusty-kaspa
 * workspace is accepted, and only these two cargo commands with a package and a name filter. CARGO_TARGET_DIR may
 * point the (large) build output at another disk.
 */

export class CargoError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export type CargoAction = "test" | "bench";

export interface CargoRequest {
  folder: string;
  action: CargoAction;
  /** A workspace package (`-p`); empty runs the whole workspace. */
  pkg: string;
  /** Only tests / benches whose name contains this. */
  filter: string;
  /** CARGO_TARGET_DIR: where cargo writes the build; empty keeps cargo's default (`<folder>/target`). */
  targetDir: string;
}

const PACKAGE = /^[A-Za-z0-9_-]{1,80}$/;
const FILTER = /^[A-Za-z0-9_:.-]{1,200}$/;

/** A rusty-kaspa workspace: a Cargo.toml with a [workspace] that lists kaspad. */
export async function isRustyKaspa(folder: string): Promise<boolean> {
  try {
    const toml = await readFile(path.join(folder, "Cargo.toml"), "utf8");
    return /\[workspace\]/.test(toml) && /"kaspad"/.test(toml);
  } catch {
    return false;
  }
}

export async function validateCargoRequest(body: Partial<Record<keyof CargoRequest, unknown>>): Promise<CargoRequest> {
  const folder = typeof body.folder === "string" ? body.folder.trim() : "";
  if (!folder || !path.isAbsolute(folder)) throw new CargoError(400, "BAD_FOLDER", "Give the full path of your rusty-kaspa folder.");
  if (!(await isRustyKaspa(folder))) throw new CargoError(400, "NOT_RUSTY_KASPA", `${folder} is not a rusty-kaspa checkout (no Cargo.toml workspace with kaspad).`);
  const action = body.action;
  if (action !== "test" && action !== "bench") throw new CargoError(400, "BAD_ACTION", "action must be test or bench");
  const pkg = typeof body.pkg === "string" ? body.pkg.trim() : "";
  if (pkg && !PACKAGE.test(pkg)) throw new CargoError(400, "BAD_PACKAGE", `'${pkg}' is not a cargo package name.`);
  const filter = typeof body.filter === "string" ? body.filter.trim() : "";
  if (filter && !FILTER.test(filter)) throw new CargoError(400, "BAD_FILTER", "The filter is a test name or part of one (letters, digits, _ : . -).");
  const targetDir = typeof body.targetDir === "string" ? body.targetDir.trim() : "";
  if (targetDir) {
    if (!path.isAbsolute(targetDir)) throw new CargoError(400, "BAD_TARGET_DIR", "The build folder must be a full path, e.g. D:\\cargo-target\\rusty-kaspa");
    const parent = await stat(path.dirname(targetDir)).catch(() => null);
    if (!parent?.isDirectory()) throw new CargoError(400, "BAD_TARGET_DIR", `${path.dirname(targetDir)} does not exist.`);
  }
  return { folder, action, pkg, filter, targetDir };
}

export function cargoArgs(req: CargoRequest): string[] {
  return [req.action, ...(req.pkg ? ["-p", req.pkg] : ["--workspace"]), ...(req.filter ? [req.filter] : []), "--color", "never"];
}

/** The workspace packages, for the package picker (`cargo metadata --no-deps`). */
export async function cargoPackages(folder: string): Promise<string[]> {
  if (!(await isRustyKaspa(folder))) throw new CargoError(400, "NOT_RUSTY_KASPA", `${folder} is not a rusty-kaspa checkout.`);
  return new Promise((resolve, reject) => {
    execFile("cargo", ["metadata", "--no-deps", "--format-version", "1"], { cwd: folder, windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 60_000 }, (error, stdout, stderr) => {
      if (error) return reject(new CargoError(500, "CARGO_METADATA_FAILED", String(stderr || error.message).split("\n")[0]));
      try {
        const meta = JSON.parse(stdout) as { packages?: Array<{ name: string }> };
        resolve((meta.packages ?? []).map((p) => p.name).sort());
      } catch (e) {
        reject(new CargoError(500, "CARGO_METADATA_FAILED", e instanceof Error ? e.message : String(e)));
      }
    });
  });
}

const running = new Map<string, ChildProcess>();

/** Runs cargo, streaming its output to `log`; resolves with its exit code. `key` lets stopCargo end it. */
export function runCargo(key: string, req: CargoRequest, log: (stream: "stdout" | "stderr", text: string) => void): Promise<number> {
  return new Promise((resolve) => {
    const env = { ...process.env, ...(req.targetDir ? { CARGO_TARGET_DIR: req.targetDir } : {}), CARGO_TERM_COLOR: "never" };
    let child: ChildProcess;
    try {
      child = spawn("cargo", cargoArgs(req), { cwd: req.folder, env, windowsHide: true });
    } catch (e) {
      log("stderr", `${e instanceof Error ? e.message : String(e)}\n`);
      resolve(1);
      return;
    }
    running.set(key, child);
    child.stdout?.on("data", (c: Buffer) => log("stdout", c.toString("utf8")));
    child.stderr?.on("data", (c: Buffer) => log("stderr", c.toString("utf8")));
    child.on("error", (e) => {
      log("stderr", `${e.message}\n`);
    });
    child.on("close", (code) => {
      running.delete(key);
      resolve(code ?? 1);
    });
  });
}

export function stopCargo(key: string): boolean {
  const child = running.get(key);
  if (!child) return false;
  child.kill();
  return true;
}
