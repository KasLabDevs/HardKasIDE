import { execFile, spawn } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Which Kaspa node the Local node runs: the official rusty-kaspa release (the default), or a custom build of someone's
 * branch or fork (a protocol change being tried out).
 *
 * The IDE never starts the node itself: it hands the choice to the HardKas CLI as `HARDKAS_KASPAD_IMAGE` on every
 * `hardkas` it runs. HardKas then starts that image as the localnet, proves it by its digest, and marks every record of
 * it as a custom build (never as the official release). The image is always pinned by its content (a registry digest
 * or a local image id), so what runs is exactly what was chosen.
 *
 * The choice is machine-wide like the localnet itself (one node per machine): ~/.hardkas-ide/node.json.
 */

export type NodeChoice =
  | { kind: "official" }
  | {
      kind: "custom";
      /** The pinned reference HardKas runs: `<repo>[:tag]@sha256:<hex>` or a local image id `sha256:<hex>`. */
      image: string;
      /** Where it came from: an image the user named, or one the IDE built from a git branch. */
      source: "image" | "build";
      /** What the user typed (image) or the repository and branch (build), for display. */
      label: string;
      repo?: string;
      branch?: string;
      /** A build from a rusty-kaspa folder on this machine. */
      folder?: string;
      chosenAt: string;
    };

export class NodeChoiceError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

const PINNED = /^(?:[^\s@]+@sha256:[0-9a-f]{64}|sha256:[0-9a-f]{64})$/;
/** A Docker image reference as a user types it (no shell characters, no spaces). */
const IMAGE_REF = /^[A-Za-z0-9][A-Za-z0-9._\-/:@]{0,255}$/;
/** A git repository HardKas may build from: an https URL (GitHub or any other host). */
const REPO_URL = /^https:\/\/[A-Za-z0-9.-]+(?::\d+)?\/[A-Za-z0-9._\-/]+$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._\-/]{0,199}$/;
/** The local tag the IDE gives the images it builds. */
export const BUILD_REPOSITORY = "hardkas-ide/kaspad-custom";

function choiceFile(): string {
  return path.join(process.env.HARDKAS_IDE_HOME ?? path.join(os.homedir(), ".hardkas-ide"), "node.json");
}

export function isPinnedImage(image: unknown): image is string {
  return typeof image === "string" && PINNED.test(image);
}

export async function readNodeChoice(): Promise<NodeChoice> {
  try {
    const raw = JSON.parse(await fs.readFile(choiceFile(), "utf8")) as Partial<NodeChoice>;
    if (raw && raw.kind === "custom" && isPinnedImage((raw as { image?: unknown }).image)) return raw as NodeChoice;
  } catch {
    // none saved yet (or unreadable): the official node
  }
  return { kind: "official" };
}

export async function writeNodeChoice(choice: NodeChoice): Promise<NodeChoice> {
  const file = choiceFile();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(choice, null, 2), "utf8");
  return choice;
}

/**
 * The environment every `hardkas` the IDE runs gets: the chosen custom image, or, for the official node, NO
 * HARDKAS_KASPAD_IMAGE at all (one inherited from the shell would otherwise pick another node behind the user's back).
 */
export function hardkasNodeEnv(choice: NodeChoice, base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...base };
  if (choice.kind === "custom") env.HARDKAS_KASPAD_IMAGE = choice.image;
  else delete env.HARDKAS_KASPAD_IMAGE;
  return env;
}

/** The choice cached in memory for the synchronous spawn paths; refreshed on every read and write. */
let current: NodeChoice = { kind: "official" };
export function currentNodeChoice(): NodeChoice {
  return current;
}
export async function loadNodeChoice(): Promise<NodeChoice> {
  current = await readNodeChoice();
  return current;
}
export async function setNodeChoice(choice: NodeChoice): Promise<NodeChoice> {
  current = await writeNodeChoice(choice);
  if (choice.kind === "custom") await rememberCustom(choice).catch(() => undefined);
  return current;
}

// ------------------------------------------------------------------ custom nodes used before
// So a build can be picked again later without building it again: ~/.hardkas-ide/node-recent.json, newest first.

export type CustomChoice = Extract<NodeChoice, { kind: "custom" }>;
const MAX_RECENT = 8;

function recentFile(): string {
  return path.join(path.dirname(choiceFile()), "node-recent.json");
}

export async function readRecentCustom(): Promise<CustomChoice[]> {
  try {
    const raw = JSON.parse(await fs.readFile(recentFile(), "utf8")) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((c): c is CustomChoice => !!c && (c as CustomChoice).kind === "custom" && isPinnedImage((c as CustomChoice).image) && typeof (c as CustomChoice).label === "string");
  } catch {
    return [];
  }
}

async function rememberCustom(choice: CustomChoice): Promise<void> {
  const list = [choice, ...(await readRecentCustom()).filter((c) => c.image !== choice.image)].slice(0, MAX_RECENT);
  await fs.mkdir(path.dirname(recentFile()), { recursive: true });
  await fs.writeFile(recentFile(), JSON.stringify(list, null, 2), "utf8");
}

/** Whether Docker still has an image (a custom node used before may have been deleted since). */
export async function imageExists(image: string): Promise<boolean> {
  return (await docker(["image", "inspect", "--format", "{{.Id}}", image])).ok;
}

/** The custom nodes used before that Docker still has, newest first. */
export async function availableRecentCustom(): Promise<CustomChoice[]> {
  const list = await readRecentCustom();
  const present = await Promise.all(list.map((c) => imageExists(c.image)));
  return list.filter((_, i) => present[i]);
}

function docker(args: string[], timeout = 15_000): Promise<{ ok: boolean; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile("docker", args, { timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolve({ ok: !error, out: String(stdout).trim(), err: String(stderr || (error ? error.message : "")).trim() })
    );
  });
}

/**
 * Pins an image the user named: a reference already pinned is used as is (pulled when it is not on this machine);
 * otherwise it is pulled when missing and pinned to its registry digest, or to its local image id when it has none
 * (an image built on this machine). Throws NodeChoiceError when Docker cannot find or pull it.
 */
export async function pinImage(reference: string, pullTimeoutMs = 10 * 60_000): Promise<string> {
  const ref = reference.trim();
  if (!IMAGE_REF.test(ref)) throw new NodeChoiceError(400, "BAD_IMAGE", `'${reference}' is not a Docker image reference (e.g. ghcr.io/me/kaspad:falcon or name@sha256:…).`);
  let inspect = await docker(["image", "inspect", "--format", "{{.Id}}|{{join .RepoDigests \",\"}}", ref]);
  if (!inspect.ok) {
    const pulled = await docker(["pull", ref], pullTimeoutMs);
    if (!pulled.ok) throw new NodeChoiceError(404, "IMAGE_NOT_FOUND", `Docker could not find or pull ${ref}: ${pulled.err.split("\n")[0] || "unknown error"}`);
    inspect = await docker(["image", "inspect", "--format", "{{.Id}}|{{join .RepoDigests \",\"}}", ref]);
    if (!inspect.ok) throw new NodeChoiceError(404, "IMAGE_NOT_FOUND", `Docker pulled ${ref} but cannot inspect it: ${inspect.err.split("\n")[0]}`);
  }
  if (PINNED.test(ref)) return ref;
  const [id = "", repoDigests = ""] = inspect.out.split("|");
  const repoDigest = repoDigests.split(",").find((d) => PINNED.test(d));
  if (repoDigest) return repoDigest;
  if (PINNED.test(id)) return id;
  throw new NodeChoiceError(500, "IMAGE_NOT_PINNED", `Docker reported no content digest for ${ref}.`);
}

export function validateBuildRequest(repo: unknown, branch: unknown): { repo: string; branch: string; context: string; tag: string } {
  if (typeof repo !== "string" || !REPO_URL.test(repo.trim().replace(/\.git$/, ""))) {
    throw new NodeChoiceError(400, "BAD_REPO", "The repository must be an https URL, e.g. https://github.com/kaspanet/rusty-kaspa");
  }
  if (typeof branch !== "string" || !BRANCH.test(branch.trim()) || branch.includes("..")) {
    throw new NodeChoiceError(400, "BAD_BRANCH", "The branch must be a git branch or tag name, e.g. master or my-feature");
  }
  const r = repo.trim().replace(/\/+$/, "").replace(/\.git$/, "");
  const b = branch.trim();
  const slug = `${r.split("/").slice(-2).join("-")}-${b}`.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+/, "").slice(0, 100) || "custom";
  return { repo: r, branch: b, context: `${r}.git#${b}`, tag: `${BUILD_REPOSITORY}:${slug}` };
}

/**
 * The Dockerfile laid over the image rusty-kaspa's own `docker/Dockerfile.kaspad` builds. That image starts kaspad as
 * `/app/kaspad` with no `kaspad` on the PATH, while HardKas runs `<image> kaspad <flags>` (as the official image allows):
 * this only puts /app on the PATH. The node's chain stays inside its container.
 */
export const RUN_LAYER_DOCKERFILE = (baseTag: string) => `FROM ${baseTag}\nENV PATH=/app:$PATH\n`;

export interface BuildLog {
  (stream: "stdout" | "stderr", text: string): void;
}

function runDocker(args: string[], log: BuildLog, stdin?: string): Promise<number> {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn("docker", args, { windowsHide: true, env: { ...process.env, DOCKER_BUILDKIT: "1" } });
    } catch (e) {
      log("stderr", `${e instanceof Error ? e.message : String(e)}\n`);
      resolve(1);
      return;
    }
    child.stdout.on("data", (c: Buffer) => log("stdout", c.toString("utf8")));
    child.stderr.on("data", (c: Buffer) => log("stderr", c.toString("utf8")));
    child.on("error", (e) => {
      log("stderr", `${e.message}\n`);
      resolve(1);
    });
    child.on("close", (code) => resolve(code ?? 1));
    if (stdin !== undefined) child.stdin.end(stdin);
    else child.stdin.end();
  });
}

/**
 * Builds kaspad from a git branch with rusty-kaspa's own Dockerfile (`docker/Dockerfile.kaspad`, a release build of
 * the whole node: it takes a long while the first time), adds the PATH layer, and returns the pinned local image id.
 */
export async function buildFromBranch(repo: string, branch: string, log: BuildLog): Promise<{ image: string; tag: string; repo: string; branch: string }> {
  const req = validateBuildRequest(repo, branch);
  log("stdout", `[1/3] Building kaspad from ${req.repo} (branch ${req.branch}) with its docker/Dockerfile.kaspad. A first build compiles the whole node: expect tens of minutes.\n`);
  const baseTag = `${req.tag}-base`;
  const built = await runDocker(["build", "--progress=plain", "-f", "docker/Dockerfile.kaspad", "-t", baseTag, req.context], log);
  if (built !== 0) throw new NodeChoiceError(500, "BUILD_FAILED", `docker build of ${req.repo}#${req.branch} failed (exit ${built}). Does the branch exist, and does it have docker/Dockerfile.kaspad?`);
  log("stdout", `\n[2/3] Making it runnable the way HardKas starts a node (kaspad on the PATH)...\n`);
  const layered = await runDocker(["build", "--progress=plain", "-t", req.tag, "-"], log, RUN_LAYER_DOCKERFILE(baseTag));
  if (layered !== 0) throw new NodeChoiceError(500, "BUILD_FAILED", `the PATH layer over ${baseTag} failed (exit ${layered}).`);
  log("stdout", `\n[3/3] Pinning the image by its content...\n`);
  const image = await pinImage(req.tag);
  log("stdout", `Pinned: ${image}\n`);
  return { image, tag: req.tag, repo: req.repo, branch: req.branch };
}

/**
 * Builds kaspad from a rusty-kaspa folder on this machine (the user's own checkout, with changes nobody pushed yet):
 * the same docker/Dockerfile.kaspad, so its cargo caches are reused between builds, then the PATH layer and the pin.
 */
export async function buildFromFolder(folder: string, log: BuildLog): Promise<{ image: string; tag: string; folder: string; branch: string }> {
  const dir = path.resolve(folder.trim());
  const dockerfile = path.join(dir, "docker", "Dockerfile.kaspad");
  if (!existsSync(dockerfile)) throw new NodeChoiceError(400, "NOT_RUSTY_KASPA", `${dir} has no docker/Dockerfile.kaspad: is it a rusty-kaspa checkout?`);
  const branch = await new Promise<string>((resolve) =>
    execFile("git", ["-C", dir, "rev-parse", "--abbrev-ref", "HEAD"], { windowsHide: true, timeout: 10_000 }, (e, out) => resolve(e ? "local" : String(out).trim() || "local"))
  );
  const slug = `local-${path.basename(dir)}-${branch}`.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+/, "").slice(0, 100) || "local";
  const tag = `${BUILD_REPOSITORY}:${slug}`;
  log("stdout", `[1/3] Building kaspad from ${dir} (branch ${branch}) with its docker/Dockerfile.kaspad. The first build compiles the whole node; later builds reuse the cargo cache.\n`);
  const built = await runDocker(["build", "--progress=plain", "-f", dockerfile, "-t", `${tag}-base`, dir], log);
  if (built !== 0) throw new NodeChoiceError(500, "BUILD_FAILED", `docker build of ${dir} failed (exit ${built}): see the log.`);
  log("stdout", `\n[2/3] Making it runnable the way HardKas starts a node (kaspad on the PATH)...\n`);
  const layered = await runDocker(["build", "--progress=plain", "-t", tag, "-"], log, RUN_LAYER_DOCKERFILE(`${tag}-base`));
  if (layered !== 0) throw new NodeChoiceError(500, "BUILD_FAILED", `the PATH layer over ${tag}-base failed (exit ${layered}).`);
  log("stdout", `\n[3/3] Pinning the image by its content...\n`);
  const image = await pinImage(tag);
  log("stdout", `Pinned: ${image}\n`);
  return { image, tag, folder: dir, branch };
}