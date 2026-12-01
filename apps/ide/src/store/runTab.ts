import { create } from "zustand";
import { useIde } from "./ide";

/** The tabs of Deploy & Run, in the order the panel shows them. */
export const RUN_TAB_IDS = ["payments", "silver", "covenants", "escrow", "kcc20", "zk"] as const;
export type RunTabId = (typeof RUN_TAB_IDS)[number];

const TAB_KEY = "hardkas-ide.run-tab";

function loadTab(): RunTabId {
  try {
    const saved = localStorage.getItem(TAB_KEY);
    if (RUN_TAB_IDS.some((id) => id === saved)) return saved as RunTabId;
  } catch {
    /* storage can be blocked: start on the first tab */
  }
  return "payments";
}

interface RunTabState {
  tab: RunTabId;
  select(tab: RunTabId): void;
}

/**
 * Which tab of Deploy & Run is showing, remembered across reloads. It lives outside the panel so that a command
 * elsewhere (Compile & Deploy…, the covenant graph, Getting started) can open the panel on the tab it means, whether
 * the panel is already open or not.
 */
export const useRunTab = create<RunTabState>((set) => ({
  tab: loadTab(),
  select: (tab) => {
    try {
      localStorage.setItem(TAB_KEY, tab);
    } catch {
      /* not remembered: fine */
    }
    set({ tab });
  }
}));

/** Shows Deploy & Run wherever it is docked (a tab in the editor area unless moved), on `tab` when one is given. */
export function openDeployRun(tab?: RunTabId): void {
  if (tab) useRunTab.getState().select(tab);
  useIde.getState().revealPlugin("deployRun", "Deploy & Run");
}
