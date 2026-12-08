import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "@/api/client";

type Frame = { type: "ready"; id: string } | { type: "data"; data: string } | { type: "exit"; exitCode: number | null } | { type: "error"; message: string };

/**
 * A shell inside a node's container (OpenShift's pod "Terminal"): `docker exec -it <container>` on ide-server, through
 * the same terminal WebSocket as the bottom panel's shells. Closing the tab ends the shell; the node keeps running.
 */
export function NodeTerminalView({ container }: { container: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState(1);
  const [ended, setEnded] = useState<string | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    setEnded(null);
    const css = getComputedStyle(document.documentElement);
    const v = (name: string, fb: string) => css.getPropertyValue(name).trim() || fb;
    const term = new XTerm({
      cursorBlink: true,
      fontFamily: v("--font-mono", "monospace"),
      fontSize: 13,
      lineHeight: 1.2,
      scrollback: 5000,
      theme: {
        background: v("--bg", "#1f1f1f"),
        foreground: v("--fg", "#d7e0ea"),
        cursor: v("--accent", "#49eacb"),
        selectionBackground: v("--border", "#2b2b2b"),
        brightBlack: v("--fg-muted", "#8696a7"),
        green: v("--ok", "#4ade80"),
        yellow: v("--warn", "#f5b942"),
        red: v("--error", "#ff6b6b"),
        cyan: v("--accent", "#49eacb")
      }
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    try {
      fit.fit();
    } catch {
      // not laid out yet: the observer fits it
    }

    const params = new URLSearchParams({ cols: String(term.cols || 100), rows: String(term.rows || 30), events: "json", container });
    const tabId = api.tabId();
    if (tabId) params.set("tab", tabId);
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/terminal/ws?${params.toString()}`);
    let done = false;
    ws.onmessage = (e) => {
      const raw = typeof e.data === "string" ? e.data : "";
      try {
        const f = JSON.parse(raw) as Frame;
        if (f.type === "data") term.write(f.data);
        else if (f.type === "exit") {
          done = true;
          setEnded(`Shell ended (exit ${f.exitCode ?? "?"}).`);
        } else if (f.type === "error") {
          done = true;
          term.write(`\r\n\x1b[31m[${f.message}]\x1b[0m\r\n`);
          setEnded(f.message);
        }
      } catch {
        term.write(raw);
      }
    };
    ws.onclose = () => {
      if (!done) setEnded("Disconnected.");
    };
    ws.onerror = () => term.write("\r\n\x1b[31m[could not connect to ide-server terminal]\x1b[0m\r\n");

    const input = term.onData((data) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ type: "input", data })));
    const resize = term.onResize(({ cols, rows }) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ type: "resize", cols, rows })));
    const observer = new ResizeObserver(() => {
      if (host.offsetWidth === 0 || host.offsetHeight === 0) return;
      try {
        fit.fit();
      } catch {
        // transient layout
      }
    });
    observer.observe(host);
    const focus = setTimeout(() => term.focus(), 50);

    return () => {
      clearTimeout(focus);
      observer.disconnect();
      input.dispose();
      resize.dispose();
      ws.onclose = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.close();
      term.dispose();
    };
  }, [container, session]);

  return (
    <div className="h-full flex flex-col min-h-0 text-xs">
      <div className="shrink-0 flex items-center gap-2 px-3 py-1.5 border-b border-border">
        <span className="font-mono text-[12px] text-fg">docker exec -it {container} sh</span>
        {ended && <span className="text-fg-muted">{ended}</span>}
        <button type="button" className="btn-ghost ml-auto py-1 px-2 text-[11px]" onClick={() => setSession((s) => s + 1)} title="Open a new shell in the container">
          <RotateCw size={11} /> {ended ? "Reconnect" : "New shell"}
        </button>
      </div>
      <div ref={hostRef} className="flex-1 min-h-0 px-2 py-1" />
    </div>
  );
}
