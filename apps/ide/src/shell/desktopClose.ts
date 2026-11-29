import type { OpenFile } from "@/store/ide";
import { useIde } from "@/store/ide";
import { confirmDialog } from "@/utils/dialog";

/** "a.sil, b.ts and 2 more" for the files with unsaved edits, or null when everything is saved. */
export function unsavedSummary(files: readonly Pick<OpenFile, "path" | "kind" | "content" | "savedContent">[]): string | null {
  const dirty = files.filter((f) => f.kind !== "view" && f.content !== f.savedContent);
  if (dirty.length === 0) return null;
  const names = dirty.slice(0, 3).map((f) => f.path.split("/").pop() ?? f.path).join(", ");
  return dirty.length > 3 ? `${names} and ${dirty.length - 3} more` : names;
}

/** Asks before closing with unsaved edits; true when the window may close. */
export async function confirmCloseWithUnsaved(): Promise<boolean> {
  const files = useIde.getState().openFiles;
  const summary = unsavedSummary(files);
  if (!summary) return true;
  const one = files.filter((f) => f.kind !== "view" && f.content !== f.savedContent).length === 1;
  return confirmDialog(`${summary} ${one ? "has" : "have"} unsaved changes. Close HardKas IDE and lose them?`, {
    title: "Unsaved changes",
    confirmLabel: "Close without saving",
    danger: true
  });
}

type CloseEvent = { preventDefault(): void };
type TauriWindow = { label: string; onCloseRequested(handler: (event: CloseEvent) => void | Promise<void>): Promise<() => void> };

/**
 * The desktop window is frameless and closes natively (its X, Alt+F4, the taskbar), so the page's `beforeunload`
 * warning never shows there. Tauri's close-requested event covers every way of closing: ask there. Only the main
 * window: detached views own no unsaved buffers (they hand them back on Dock back). Any failure lets the window
 * close, never traps the user in it.
 */
export async function installDesktopCloseGuard(): Promise<() => void> {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const win = getCurrentWindow() as unknown as TauriWindow;
  if (win.label !== "main") return () => undefined;
  return win.onCloseRequested(async (event) => {
    let close = true;
    try {
      close = await confirmCloseWithUnsaved();
    } catch {
      close = true;
    }
    if (!close) event.preventDefault();
  });
}
