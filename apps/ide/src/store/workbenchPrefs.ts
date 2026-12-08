import { create } from "zustand";

/**
 * Small workbench preferences that a view and the Preferences window both change, so they live in one store and
 * stay in step: the Explorer's hidden folders and the compiler's auto-compile. Remembered in localStorage.
 */

const SHOW_HIDDEN_KEY = "hardkas-ide.explorer-show-hidden";
const AUTO_COMPILE_KEY = "hardkas-ide.auto-compile";
const RK_FOLDER_KEY = "hardkas-ide.rusty-kaspa-folder";
const CARGO_TARGET_KEY = "hardkas-ide.cargo-target-dir";

function readText(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function writeText(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // not remembered: it still applies for this session
  }
}

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // not remembered: it still applies for this session
  }
}

interface WorkbenchPrefsState {
  /** node_modules, dist, coverage, .turbo: listed by the server but kept out of sight until asked for. */
  showHiddenFiles: boolean;
  /** Compile a .sil contract as it is edited (saved first) instead of only checking it. */
  autoCompile: boolean;
  /** Your rusty-kaspa checkout: built into a custom node, and where cargo test / bench run. */
  rustyKaspaFolder: string;
  /** CARGO_TARGET_DIR for cargo test / bench (the build output is large: put it on a roomy disk). Empty: cargo default. */
  cargoTargetDir: string;
  setShowHiddenFiles(v: boolean): void;
  setAutoCompile(v: boolean): void;
  setRustyKaspaFolder(v: string): void;
  setCargoTargetDir(v: string): void;
}

export const useWorkbenchPrefs = create<WorkbenchPrefsState>((set) => ({
  showHiddenFiles: readFlag(SHOW_HIDDEN_KEY),
  autoCompile: readFlag(AUTO_COMPILE_KEY),
  rustyKaspaFolder: readText(RK_FOLDER_KEY),
  cargoTargetDir: readText(CARGO_TARGET_KEY),
  setShowHiddenFiles: (showHiddenFiles) => {
    writeFlag(SHOW_HIDDEN_KEY, showHiddenFiles);
    set({ showHiddenFiles });
  },
  setAutoCompile: (autoCompile) => {
    writeFlag(AUTO_COMPILE_KEY, autoCompile);
    set({ autoCompile });
  },
  setRustyKaspaFolder: (rustyKaspaFolder) => {
    writeText(RK_FOLDER_KEY, rustyKaspaFolder);
    set({ rustyKaspaFolder });
  },
  setCargoTargetDir: (cargoTargetDir) => {
    writeText(CARGO_TARGET_KEY, cargoTargetDir);
    set({ cargoTargetDir });
  }
}));
