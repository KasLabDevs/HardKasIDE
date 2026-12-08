import clsx from "clsx";
import { Copy, Loader2, Send, Star, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/api/client";
import { useEngine } from "@/engine/context";
import type { ConsolePlugin } from "@/plugins/console";
import { isCustomNode, useNodeChoice } from "@/store/nodeChoice";
import { usePreferences } from "@/store/preferences";
import { copyText } from "@/utils/clipboard";

/** Methods of the official node, offered as suggestions; any other name a custom build adds can be typed. */
const KNOWN_METHODS = [
  "ping",
  "getServerInfo",
  "getInfo",
  "getSystemInfo",
  "getBlockDagInfo",
  "getBlockCount",
  "getSink",
  "getSinkBlueScore",
  "getCurrentNetwork",
  "getSyncStatus",
  "getCoinSupply",
  "getFeeEstimate",
  "getMetrics",
  "getConnectedPeerInfo",
  "getMempoolEntries",
  "getBlock",
  "getBlocks",
  "getHeaders",
  "getUtxosByAddresses",
  "getBalanceByAddress",
  "getVirtualChainFromBlock",
  "getDaaScoreTimestampEstimate"
];

interface RpcRequest {
  method: string;
  params: string;
}

interface HistoryEntry extends RpcRequest {
  at: string;
  ok: boolean;
  ms: number;
}

interface Stored {
  history: HistoryEntry[];
  saved: RpcRequest[];
}

const STORE_KEY = "hardkas-ide.rpc-console";
/** The params go to `hardkas rpc call` in a file, so no shell ever touches the JSON quotes. */
const PARAMS_FILE = ".hardkas/rpc-console/params.json";

function loadStored(): Stored {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as Partial<Stored>;
    return { history: Array.isArray(s.history) ? s.history : [], saved: Array.isArray(s.saved) ? s.saved : [] };
  } catch {
    return { history: [], saved: [] };
  }
}

function saveStored(s: Stored): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(s));
  } catch {
    // not remembered: fine
  }
}

type Response = { ok: true; ms: number; url?: string; result: unknown } | { ok: false; ms: number; code: string; message: string };

/**
 * A Postman-style console for the node's RPC: method, params, Send, the answer, history and saved requests. It runs
 * `hardkas rpc call`, which HardKas allows only while the Local node runs a custom build it has verified, so this
 * view exists only for a custom node (the rail hides it otherwise).
 */
export function RpcConsoleView() {
  const engine = useEngine();
  const choice = useNodeChoice((s) => s.choice);
  const [method, setMethod] = useState("ping");
  const [params, setParams] = useState("{}");
  const [busy, setBusy] = useState(false);
  const [response, setResponse] = useState<Response | null>(null);
  const [stored, setStored] = useState<Stored>(loadStored);

  useEffect(() => {
    void useNodeChoice.getState().load();
  }, []);

  const paramsError = useMemo(() => {
    if (params.trim() === "") return null;
    try {
      const v: unknown = JSON.parse(params);
      return v && typeof v === "object" && !Array.isArray(v) ? null : "The params must be a JSON object, e.g. {}";
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [params]);

  const methodOk = /^[a-z][A-Za-z0-9]{0,63}$/.test(method);
  const cli = `hardkas rpc call ${method}${params.trim() && params.trim() !== "{}" ? ` --params '${JSON.stringify(JSON.parse(paramsError ? "{}" : params))}'` : ""}`;

  const update = (next: Stored) => {
    setStored(next);
    saveStored(next);
  };

  const send = async () => {
    if (!methodOk || paramsError || busy) return;
    setBusy(true);
    setResponse(null);
    const started = performance.now();
    try {
      const body = JSON.stringify(params.trim() === "" ? {} : JSON.parse(params));
      await api.fs.mkdir(".hardkas/rpc-console").catch(() => undefined);
      await api.fs.write(PARAMS_FILE, body);
      const run = await engine.get<ConsolePlugin>("console").runHardkas(["rpc", "call", method, "--params-file", PARAMS_FILE, "--json"]);
      const ms = Math.round(performance.now() - started);
      const out = (run.result ?? {}) as { ok?: boolean; url?: string; result?: unknown; code?: string; message?: string; error?: { code?: string; message?: string } };
      const ok = run.status === "succeeded" && out.ok !== false;
      const res: Response = ok
        ? { ok: true, ms, url: out.url, result: out.result }
        : { ok: false, ms, code: out.code ?? out.error?.code ?? `EXIT_${run.exitCode ?? "?"}`, message: out.message ?? out.error?.message ?? "The call failed: see the console for the output." };
      setResponse(res);
      update({ ...stored, history: [{ method, params: body, at: new Date().toISOString(), ok: res.ok, ms }, ...stored.history].slice(0, 50) });
    } catch (e) {
      setResponse({ ok: false, ms: Math.round(performance.now() - started), code: "NOT_RUN", message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const load = (r: RpcRequest) => {
    setMethod(r.method);
    setParams(prettyParams(r.params));
    setResponse(null);
  };

  const saveCurrent = () => {
    const body = paramsError ? params : JSON.stringify(params.trim() === "" ? {} : JSON.parse(params));
    if (stored.saved.some((s) => s.method === method && s.params === body)) return;
    update({ ...stored, saved: [{ method, params: body }, ...stored.saved].slice(0, 100) });
  };

  if (!isCustomNode(choice)) {
    return (
      <div className="h-full grid place-items-center p-6 text-xs">
        <div className="max-w-md space-y-2 text-center">
          <div className="text-sm font-semibold text-fg">RPC console</div>
          <div className="text-fg-muted">
            {choice === null
              ? "Checking which node the Local node runs…"
              : "The RPC console is for a custom Kaspa node: with the official node, every method already has its own command in HardKas. Choose a custom build in Preferences > Kaspa > Kaspa node."}
          </div>
          {choice !== null && (
            <button type="button" className="btn-ghost" onClick={() => usePreferences.getState().openPreferences("kaspaNode")}>
              Open Kaspa node preferences
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex text-xs min-h-0">
      {/* ------------------------------------------------------------- saved + history */}
      <aside className="w-[30%] min-w-[7rem] max-w-56 shrink-0 border-r border-border flex flex-col min-h-0">
        <div className="px-2 py-1.5 label mb-0">Saved</div>
        <ul className="max-h-[40%] overflow-auto">
          {stored.saved.length === 0 && <li className="px-2 pb-2 text-fg-muted">Star a request to keep it here.</li>}
          {stored.saved.map((r, i) => (
            <li key={`${r.method}-${i}`} className="group flex items-center gap-1 px-2 py-0.5 hover:bg-bg-hover">
              <button type="button" className="flex-1 min-w-0 text-left truncate cursor-pointer font-mono" onClick={() => load(r)} title={`${r.method} ${r.params}`}>
                {r.method}
              </button>
              <button
                type="button"
                aria-label={`Remove ${r.method} from saved`}
                className="opacity-0 group-hover:opacity-100 text-fg-muted hover:text-error cursor-pointer"
                onClick={() => update({ ...stored, saved: stored.saved.filter((_, j) => j !== i) })}
              >
                <Trash2 size={12} />
              </button>
            </li>
          ))}
        </ul>
        <div className="px-2 py-1.5 label mb-0 border-t border-border flex items-center justify-between">
          History
          {stored.history.length > 0 && (
            <button type="button" className="text-fg-muted hover:text-fg cursor-pointer normal-case" onClick={() => update({ ...stored, history: [] })}>
              Clear
            </button>
          )}
        </div>
        <ul className="flex-1 overflow-auto">
          {stored.history.length === 0 && <li className="px-2 text-fg-muted">Nothing sent yet.</li>}
          {stored.history.map((h, i) => (
            <li key={`${h.at}-${i}`}>
              <button type="button" className="w-full text-left px-2 py-0.5 hover:bg-bg-hover cursor-pointer flex items-center gap-1.5" onClick={() => load(h)} title={`${h.params}\n${new Date(h.at).toLocaleString()}`}>
                <span className={clsx("w-1.5 h-1.5 rounded-full shrink-0", h.ok ? "bg-ok" : "bg-error")} />
                <span className="font-mono truncate flex-1">{h.method}</span>
                <span className="text-fg-muted tabular-nums shrink-0">{h.ms} ms</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      {/* ------------------------------------------------------------- request + response */}
      <section className="flex-1 min-w-0 flex flex-col min-h-0">
        <div className="px-3 py-2 border-b border-border space-y-2">
          <div className="flex items-center gap-2 rounded border border-warn/50 bg-warn/10 px-2 py-1">
            <span className="text-warn font-semibold shrink-0">Custom node</span>
            <span className="font-mono text-[12px] text-fg-muted truncate" title={choice.image}>
              {choice.label}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="px-1.5 py-1 rounded bg-bg-elev border border-border font-mono text-[11px] text-accent shrink-0">wRPC</span>
            <input
              className={clsx("input font-mono flex-1 min-w-[9rem]",!methodOk && method !== "" && "!border-error")}
              list="rpc-console-methods"
              value={method}
              onChange={(e) => setMethod(e.target.value.trim())}
              onKeyDown={(e) => e.key === "Enter" && void send()}
              placeholder="methodName"
              aria-label="RPC method"
              spellCheck={false}
            />
            <datalist id="rpc-console-methods">
              {KNOWN_METHODS.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            <button type="button" className="btn-ghost" onClick={saveCurrent} title="Save this request" aria-label="Save this request">
              <Star size={13} />
            </button>
            <button type="button" className="btn-primary" disabled={busy || !methodOk || paramsError !== null} onClick={() => void send()} title="Send (Ctrl+Enter)">
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Send
            </button>
          </div>
          <div>
            <label htmlFor="rpc-console-params" className="label">
              Params (JSON object)
            </label>
            <textarea
              id="rpc-console-params"
              className={clsx("input font-mono h-28 resize-y", paramsError && "!border-error")}
              value={params}
              onChange={(e) => setParams(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  void send();
                }
              }}
              spellCheck={false}
            />
            {paramsError && <div className="text-error mt-0.5">{paramsError}</div>}
          </div>
          <div className="flex items-center gap-1.5 text-fg-muted min-w-0">
            <span className="shrink-0">Same from a terminal:</span>
            <code className="truncate" title={cli}>
              {cli}
            </code>
            <button type="button" className="shrink-0 hover:text-fg cursor-pointer" onClick={() => void copyText(cli)} aria-label="Copy the command">
              <Copy size={12} />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col">
          <div className="px-3 py-1.5 border-b border-border flex items-center gap-2">
            <span className="label mb-0">Response</span>
            {response && (
              <>
                <span className={clsx("font-semibold", response.ok ? "text-ok" : "text-error")}>{response.ok ? "OK" : response.code}</span>
                <span className="text-fg-muted tabular-nums">{response.ms} ms</span>
                {response.ok && (
                  <button type="button" className="ml-auto text-fg-muted hover:text-fg cursor-pointer" onClick={() => void copyText(JSON.stringify(response.result, null, 2))} aria-label="Copy the response">
                    <Copy size={12} />
                  </button>
                )}
              </>
            )}
          </div>
          <pre className="flex-1 overflow-auto p-3 font-mono text-[12px] whitespace-pre-wrap break-all select-text">
            {busy ? "Waiting for the node…" : response ? (response.ok ? JSON.stringify(response.result, null, 2) : response.message) : "Send a request to see the node's answer here."}
          </pre>
        </div>
      </section>
    </div>
  );
}

function prettyParams(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
