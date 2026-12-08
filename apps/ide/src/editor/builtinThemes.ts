import type * as Monaco from "monaco-editor";
import { buildMonacoTheme } from "./theme";

/**
 * Color themes that come with the IDE, besides the default HardKas dark. Each one only changes the backgrounds, text
 * and borders: the accent stays Kaspa green on every one (the light theme uses a deeper shade of it so text in that
 * color stays readable on white).
 */
export interface BuiltinTheme {
  id: string;
  label: string;
  light: boolean;
  vars: Record<"--bg" | "--bg-elev" | "--bg-panel" | "--bg-shell" | "--bg-hover" | "--border" | "--fg" | "--fg-muted" | "--accent" | "--accent-fg", string> &
    Partial<Record<"--warn" | "--error" | "--ok", string>>;
}

const KASPA_GREEN = "#49eacb";
const ON_GREEN = "#06201c";

export const BUILTIN_THEMES: BuiltinTheme[] = [
  {
    id: "builtin:midnight",
    label: "HardKas midnight",
    light: false,
    vars: { "--bg": "#0d1117", "--bg-elev": "#161b22", "--bg-panel": "#0a0e14", "--bg-shell": "#0a0e14", "--bg-hover": "#1c2330", "--border": "#21262d", "--fg": "#d7e0ea", "--fg-muted": "#7d8b9a", "--accent": KASPA_GREEN, "--accent-fg": ON_GREEN }
  },
  {
    id: "builtin:black",
    label: "HardKas black",
    light: false,
    vars: { "--bg": "#000000", "--bg-elev": "#0e0e0e", "--bg-panel": "#000000", "--bg-shell": "#000000", "--bg-hover": "#161616", "--border": "#1f1f1f", "--fg": "#e6e6e6", "--fg-muted": "#8a8a8a", "--accent": KASPA_GREEN, "--accent-fg": ON_GREEN }
  },
  {
    id: "builtin:forest",
    label: "HardKas forest",
    light: false,
    vars: { "--bg": "#0f1a17", "--bg-elev": "#15231f", "--bg-panel": "#0b1411", "--bg-shell": "#0b1411", "--bg-hover": "#1b2d28", "--border": "#1f322c", "--fg": "#d5e6e0", "--fg-muted": "#7f9a91", "--accent": KASPA_GREEN, "--accent-fg": ON_GREEN }
  },
  {
    id: "builtin:slate",
    label: "HardKas slate",
    light: false,
    vars: { "--bg": "#2a2e35", "--bg-elev": "#323741", "--bg-panel": "#23272d", "--bg-shell": "#23272d", "--bg-hover": "#3a404b", "--border": "#3b414c", "--fg": "#e1e6ec", "--fg-muted": "#9aa5b1", "--accent": KASPA_GREEN, "--accent-fg": ON_GREEN }
  },
  {
    id: "builtin:contrast",
    label: "HardKas high contrast",
    light: false,
    vars: { "--bg": "#000000", "--bg-elev": "#000000", "--bg-panel": "#000000", "--bg-shell": "#000000", "--bg-hover": "#1a1a1a", "--border": "#6b6b6b", "--fg": "#ffffff", "--fg-muted": "#c8c8c8", "--accent": KASPA_GREEN, "--accent-fg": ON_GREEN }
  },
  {
    id: "builtin:light",
    label: "HardKas light",
    light: true,
    // Soft, not bright: warm grey paper instead of pure white, and text a little short of black.
    vars: { "--bg": "#e8e6e1", "--bg-elev": "#e1dfd9", "--bg-panel": "#dcdad4", "--bg-shell": "#d5d3cd", "--bg-hover": "#d2d0ca", "--border": "#c6c3bc", "--fg": "#2b3236", "--fg-muted": "#5f676b", "--accent": "#0f8f78", "--accent-fg": "#f4f3ef",
      // The dark themes' amber, red and green are made to sit on near-black; on paper they wash out, so deeper shades.
      "--warn": "#9a5b00", "--error": "#b42323", "--ok": "#1d7a3e" }
  }
];

export function isBuiltinTheme(id: string | null | undefined): boolean {
  return !!id && id.startsWith("builtin:");
}

const VARS = ["--bg", "--bg-elev", "--bg-panel", "--bg-shell", "--bg-hover", "--border", "--fg", "--fg-muted", "--accent", "--accent-fg", "--warn", "--error", "--ok", "color-scheme"];

/** Paints the IDE with a built-in theme (null: back to the default HardKas dark from index.css). */
export function applyBuiltinToIde(theme: BuiltinTheme | null): void {
  const root = document.documentElement.style;
  for (const v of VARS) root.removeProperty(v);
  if (!theme) return;
  for (const [k, v] of Object.entries(theme.vars)) root.setProperty(k, v);
  root.setProperty("color-scheme", theme.light ? "light" : "dark");
}

/** Defines and selects the editor theme that matches a built-in theme (read from the CSS variables just set). */
export function applyBuiltinToEditor(monaco: typeof Monaco, theme: BuiltinTheme): void {
  const name = "hardkas-" + theme.id.slice("builtin:".length);
  if (theme.light) {
    monaco.editor.defineTheme(name, {
      base: "vs",
      inherit: true,
      rules: [],
      colors: {
        "editor.background": theme.vars["--bg"],
        "editorWidget.background": theme.vars["--bg-elev"],
        "editorSuggestWidget.background": theme.vars["--bg-elev"],
        "minimap.background": theme.vars["--bg"]
      }
    });
  } else {
    monaco.editor.defineTheme(name, buildMonacoTheme());
  }
  monaco.editor.setTheme(name);
}
