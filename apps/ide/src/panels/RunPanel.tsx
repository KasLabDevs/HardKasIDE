import clsx from "clsx";
import { ArrowRightLeft, Coins, FileCode2, GitBranch, Handshake, Lock } from "lucide-react";
import { useMemo, type KeyboardEvent, type ReactNode } from "react";
import { useIde } from "@/store/ide";
import { useRunTab, type RunTabId } from "@/store/runTab";
import { useSilver } from "@/store/silver";
import { groupCovenantChains } from "@/utils/silverRecords";
import { NodeBusyCover } from "@/shell/NodeOpProgress";
import { ContractGUI } from "./ContractGUI";
import { CovenantChainSection } from "./CovenantGUI";
import { ItemActions } from "./run/ActionBar";
import { paletteQueryFor } from "./run/actionCatalog";
import { COVENANT_CARDS, KCC20_CARDS, KCC20_NODE_CARDS, SILVER_CARDS, ZK_CARDS } from "./run/cards";
import type { CommandSpec } from "./run/commandSpec";
import { EscrowTab } from "./run/EscrowTab";
import { COMPILE_RECORD_RE, useCovenantItems, useFileItems, useZkProofItems } from "./run/items";
import { PaymentsTab } from "./run/PaymentsTab";

const pick = (specs: ReadonlyArray<CommandSpec>, ids: ReadonlyArray<string>) => specs.filter((s) => ids.includes(s.id));
const rest = (specs: ReadonlyArray<CommandSpec>, ids: ReadonlyArray<string>) => specs.filter((s) => !ids.includes(s.id));

const SILVER_ON_RECORD = ["silver-inspect", "silver-verify", "silver-test"];
const RECORD_FIELDS = ["record"];
function SilverActions() {
  const compiled = useSilver((s) => s.compiled);
  const items = useFileItems(COMPILE_RECORD_RE, RECORD_FIELDS, [compiled?.recordPath]);
  return (
    <ItemActions
      title="Compile records"
      noun="compile record"
      empty="No compile record yet: compile a .sil file and it shows up here."
      items={items}
      itemSpecs={pick(SILVER_CARDS, SILVER_ON_RECORD)}
      otherSpecs={rest(SILVER_CARDS, SILVER_ON_RECORD)}
      otherTitle="Multisig transaction from a spec"
      paletteQuery={paletteQueryFor("silver")}
    />
  );
}

function CovenantActions() {
  const items = useCovenantItems("record");
  return (
    <ItemActions
      title="Covenant actions"
      noun="covenant"
      empty="No covenant recorded yet: deploy one above."
      items={items}
      itemSpecs={COVENANT_CARDS}
      paletteQuery={paletteQueryFor("covenants")}
    />
  );
}

const isToken = (contract: string) => /kcc/i.test(contract);
const KCC20_ON_TOKEN = ["kcc20-transfer", "kcc20-balance"];
function Kcc20Actions() {
  const items = useCovenantItems("id", isToken);
  return (
    <div className="space-y-4">
      <ItemActions
        title="Tokens"
        note="Deploy a token, transfer it and read balances on the local node through HardKAS's v1 engine (experimental). Signed by the development accounts; mainnet is refused."
        noun="token"
        empty="No token deployed in this workspace yet: use Deploy a token below."
        items={items}
        itemSpecs={pick(KCC20_NODE_CARDS, KCC20_ON_TOKEN)}
        otherSpecs={[...rest(KCC20_NODE_CARDS, KCC20_ON_TOKEN), ...KCC20_CARDS]}
        otherTitle="New token, and off-chain tools (read only)"
        initialOpen={items.length === 0 ? "kcc20-deploy" : undefined}
        paletteQuery={paletteQueryFor("kcc20")}
      />
    </div>
  );
}

const ZK_ON_PROOF = ["zk-proof-inspect", "zk-proof-verify", "zk-proof-verify-math"];
function ZkActions() {
  const items = useZkProofItems();
  return (
    <ItemActions
      title="Proofs"
      note="Inspect and verify Groth16 proofs and RISC Zero receipts, and build the Toccata scripts that lock funds to them. Testnet addresses only: mainnet is refused."
      noun="proof"
      empty="No proof file found in the workspace (a .json with proof, groth or zk in its name). The other actions still work."
      items={items}
      itemSpecs={pick(ZK_CARDS, ZK_ON_PROOF)}
      otherSpecs={rest(ZK_CARDS, ZK_ON_PROOF)}
      otherTitle="Receipts, scripts and rules"
      paletteQuery={paletteQueryFor("zk")}
    />
  );
}

const TABS: ReadonlyArray<{ id: RunTabId; label: string; icon: typeof Lock }> = [
  { id: "payments", label: "Payments", icon: ArrowRightLeft },
  { id: "silver", label: "SilverScript", icon: FileCode2 },
  { id: "covenants", label: "Covenants", icon: GitBranch },
  { id: "escrow", label: "Escrow", icon: Handshake },
  { id: "kcc20", label: "KCC20", icon: Coins },
  { id: "zk", label: "ZK", icon: Lock }
];

/**
 * Deploy & Run: one tab per kind of work, in the editor's tab style: payments, SilverScript, covenants, escrow, KCC20, ZK.
 * Where it runs (simulator, local node, testnet) is chosen in the Servers view, not here.
 */
export function RunPanel() {
  const target = useIde((s) => s.target);
  const covenants = useSilver((s) => s.covenants);
  const covenantCount = useMemo(() => groupCovenantChains(covenants).length, [covenants]);
  const tab = useRunTab((s) => s.tab);
  const select = useRunTab((s) => s.select);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = TABS.findIndex((t) => t.id === tab);
    const next = e.key === "ArrowRight" ? (i + 1) % TABS.length : e.key === "ArrowLeft" ? (i - 1 + TABS.length) % TABS.length : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    select(TABS[next].id);
    requestAnimationFrame(() => document.getElementById(`run-tab-${TABS[next].id}`)?.focus());
  };

  let body: ReactNode;
  switch (tab) {
    case "payments":
      body = <PaymentsTab />;
      break;
    case "silver":
      body = (
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="label">Your contracts</div>
            <ContractGUI includeCovenants={false} />
          </div>
          <div className="border-t border-border pt-3">
            <SilverActions />
          </div>
        </div>
      );
      break;
    case "covenants":
      body = (
        <div className="space-y-4">
          <CovenantChainSection alwaysShowHeader />
          <div className="border-t border-border pt-3">
            <CovenantActions />
          </div>
        </div>
      );
      break;
    case "escrow":
      body = <EscrowTab />;
      break;
    case "kcc20":
      body = <Kcc20Actions />;
      break;
    case "zk":
      body = <ZkActions />;
      break;
  }

  return (
    // `@container` lets the card groups go to two columns when this panel is wide (a tab in the editor area, its
    // default place) and stay one column in a side panel.
    <div className="@container relative h-full min-h-full overflow-auto flex flex-col text-xs">
      {target === "localnet" && <NodeBusyCover label="The local node is changing…" />}

      {/* One row where the panel is wide; in a side column the tabs wrap to a second row instead of running into each other. */}
      <div role="tablist" aria-label="Deploy and run" onKeyDown={onKeyDown} className="sticky top-0 z-20 min-h-[30px] shrink-0 flex flex-wrap items-end px-1 pt-0.5 gap-x-0.5 border-b border-border bg-bg-panel" data-testid="deploy-run-mode-bar">
        {TABS.map((t) => {
          const active = t.id === tab;
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              id={`run-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls="run-tabpanel"
              tabIndex={active ? 0 : -1}
              data-testid={`run-tab-${t.id}`}
              onClick={() => select(t.id)}
              // `shrink-0`: a tab keeps the width of its label. Every tab has a 24px floor (index.css), which replaces
              // the "never narrower than my content" a flex item starts with, so the row squeezed the tabs under their text.
              className={clsx(
                "h-[27px] shrink-0 flex items-center gap-1 px-2 text-[12px] leading-none rounded-t-[4px] border-t border-x cursor-pointer select-none whitespace-nowrap outline-none focus-visible:ring-1 focus-visible:ring-accent",
                active ? "bg-bg text-fg border-border border-t-accent relative z-10 -mb-px pb-px" : "text-fg-muted border-transparent hover:text-fg hover:bg-bg-hover/70"
              )}
            >
              {/* Below the width that holds six icons and six names in one row, the icons go: the names then fit in two rows of a side column. */}
              <Icon size={13} className={clsx("shrink-0 @max-lg:hidden", active && "text-accent")} />
              {t.label}
              {t.id === "covenants" && covenantCount > 0 && <span className="rounded-full bg-accent/20 px-1 font-mono text-[12px] tabular-nums text-accent">{covenantCount}</span>}
            </button>
          );
        })}
      </div>

      <div id="run-tabpanel" role="tabpanel" aria-labelledby={`run-tab-${tab}`} className="p-3 flex-1 w-full max-w-6xl mx-auto">
        {body}
      </div>
    </div>
  );
}
