import type { RunTabId } from "@/store/runTab";
import { COVENANT_CARDS, ESCROW_CARDS, KCC20_CARDS, KCC20_NODE_CARDS, PSKT_CARDS, SILVER_CARDS, TX_CARDS, ZK_CARDS } from "./cards";
import type { CommandSpec } from "./commandSpec";

/** The tab names as Deploy & Run shows them; the palette uses them as a prefix ("KCC20: Transfer tokens"). */
export const RUN_TAB_LABELS: Readonly<Record<RunTabId, string>> = {
  payments: "Payments",
  silver: "SilverScript",
  covenants: "Covenants",
  escrow: "Escrow",
  kcc20: "KCC20",
  zk: "ZK"
};

/** Every action of Deploy & Run, by the tab that shows it. `escrow status` is the tab's own button, not an action. */
export const RUN_ACTIONS: ReadonlyArray<{ tab: RunTabId; spec: CommandSpec }> = [
  ...TX_CARDS.map((spec) => ({ tab: "payments" as const, spec })),
  ...PSKT_CARDS.map((spec) => ({ tab: "payments" as const, spec })),
  ...SILVER_CARDS.map((spec) => ({ tab: "silver" as const, spec })),
  ...COVENANT_CARDS.map((spec) => ({ tab: "covenants" as const, spec })),
  ...ESCROW_CARDS.filter((s) => s.id !== "escrow-status").map((spec) => ({ tab: "escrow" as const, spec })),
  ...KCC20_NODE_CARDS.map((spec) => ({ tab: "kcc20" as const, spec })),
  ...KCC20_CARDS.map((spec) => ({ tab: "kcc20" as const, spec })),
  ...ZK_CARDS.map((spec) => ({ tab: "zk" as const, spec }))
];

/** What the palette types to list one tab's actions. */
export const paletteQueryFor = (tab: RunTabId) => `> ${RUN_TAB_LABELS[tab]}:`;
