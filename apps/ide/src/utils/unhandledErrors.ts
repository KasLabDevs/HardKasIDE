import { useIde } from "@/store/ide";

/**
 * The text a failed action shows, or null for rejections that are not failures the user should hear about
 * (a cancelled request, a closed stream, Monaco's own "Canceled").
 */
export function describeRejection(reason: unknown): string | null {
  if (reason === undefined || reason === null) return null;
  if (typeof reason === "object" && "name" in reason && (reason as { name?: unknown }).name === "AbortError") return null;
  const message = reason instanceof Error ? reason.message : typeof reason === "string" ? reason : (() => {
    try {
      return JSON.stringify(reason);
    } catch {
      return String(reason);
    }
  })();
  const text = message.trim();
  if (!text || /^canceled$/i.test(text) || /^cancelled$/i.test(text)) return null;
  return text.length > 400 ? `${text.slice(0, 397)}…` : text;
}

/**
 * A safety net under every `void doSomething()` in the UI: an action that fails without its own error handling
 * no longer vanishes into the browser devtools. It lands in the Console journal and the status bar, which say
 * what failed. Errors that already have a handler never reach this.
 */
export function installUnhandledErrorReporting(target: Pick<Window, "addEventListener"> = window): void {
  target.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
    const text = describeRejection(event.reason);
    if (!text) return;
    const ide = useIde.getState();
    ide.log("error", text);
    ide.setStatus(`Failed: ${text.split("\n")[0].slice(0, 140)} (details in the Console)`);
  });
}
