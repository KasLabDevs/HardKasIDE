import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Keeps the server's PATH in step with the machine, so the Node, npm and Docker the user installs are found:
 *   - Windows: the desktop app starts the server once, with the PATH of that moment. Installing Node or Docker
 *     afterwards changes the PATH in the registry only, and "Check again" kept saying "not found" until the app was
 *     restarted. The live Machine + User PATH is read from the registry and the new entries are appended.
 *   - macOS (and Linux desktops): an app opened from Finder gets launchd's short PATH (/usr/bin:/bin:…), without
 *     Homebrew, nvm, Volta or Docker Desktop's folders. The usual folders that exist are appended.
 * Entries already on the PATH keep their order; only missing ones are added at the end.
 */

/** Appends the entries of `extra` that `current` lacks (case-insensitively on Windows), skipping empty ones. */
export function mergePathEntries(current: string, extra: readonly string[], platform: NodeJS.Platform = process.platform): string {
  const sep = platform === "win32" ? ";" : ":";
  const norm = (p: string) => {
    const t = p.trim().replace(/[\\/]+$/, "");
    return platform === "win32" ? t.toLowerCase() : t;
  };
  const parts = current.split(sep).filter((p) => p.trim());
  const seen = new Set(parts.map(norm));
  for (const e of extra) {
    const n = norm(e);
    if (!n || seen.has(n)) continue;
    seen.add(n);
    parts.push(e.trim());
  }
  return parts.join(sep);
}

/** Expands %VAR% references the way Windows does for REG_EXPAND_SZ values; unknown ones stay as they are. */
export function expandWindowsVars(value: string, env: NodeJS.ProcessEnv = process.env): string {
  return value.replace(/%([^%]+)%/g, (whole, name: string) => {
    const hit = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
    return hit && env[hit] !== undefined ? String(env[hit]) : whole;
  });
}

function regPath(hiveKey: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile("reg", ["query", hiveKey, "/v", "Path"], { timeout: 3000, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) return resolve([]);
      const m = /^\s*Path\s+REG_(?:EXPAND_)?SZ\s+(.*)$/im.exec(String(stdout));
      resolve(m?.[1] ? expandWindowsVars(m[1].trim()).split(";").filter(Boolean) : []);
    });
  });
}

/** Folders a macOS/Linux GUI app misses, in the order a login shell usually has them. */
export function posixExtraPathDirs(home = os.homedir(), exists: (p: string) => boolean = existsSync): string[] {
  const candidates = [
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
    path.posix.join(home, ".volta", "bin"),
    path.posix.join(home, ".local", "bin"),
    path.posix.join(home, ".docker", "bin"),
    "/Applications/Docker.app/Contents/Resources/bin",
    // nvm: the release the HardKas CLI requires, when installed that way.
    path.posix.join(home, ".nvm", "versions", "node", "v24.22.1", "bin")
  ];
  return candidates.filter((d) => exists(d));
}

/** Updates process.env.PATH in place (children spawned afterwards see it). Never throws. */
export async function refreshProcessPath(): Promise<void> {
  // Unit tests run against the developer's machine: leave its PATH alone.
  if (process.env.HARDKAS_IDE_NO_LISTEN === "1") return;
  try {
    const current = process.env.PATH ?? "";
    if (process.platform === "win32") {
      const [machine, user] = await Promise.all([
        regPath("HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment"),
        regPath("HKCU\\Environment")
      ]);
      process.env.PATH = mergePathEntries(current, [...machine, ...user], "win32");
    } else {
      process.env.PATH = mergePathEntries(current, posixExtraPathDirs(), process.platform);
    }
  } catch {
    // keep the PATH the server started with
  }
}
