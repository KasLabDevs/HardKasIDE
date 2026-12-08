import { create } from "zustand";
import { openDeployRun, type RunTabId } from "./runTab";

interface RunActionState {
  /** An action asked for from outside the panel (the command palette); the action bar that has it opens it. */
  request: { specId: string; nonce: number } | null;
  take(specId: string): boolean;
}

export const useRunAction = create<RunActionState>((set, get) => ({
  request: null,
  take: (specId) => {
    if (get().request?.specId !== specId) return false;
    set({ request: null });
    return true;
  }
}));

/** Opens Deploy & Run on `tab` with the action `specId` open, as if its button had been pressed. */
export function openRunAction(tab: RunTabId, specId: string): void {
  openDeployRun(tab);
  useRunAction.setState({ request: { specId, nonce: Date.now() } });
}
