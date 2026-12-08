import { create } from "zustand";
import { api, type NodeChoice } from "@/api/client";

/**
 * Which Kaspa node the Local node runs (official or a custom build), shared by everything that changes with it:
 * the node card, the Preferences page and the RPC console, which exists only for a custom build.
 */
interface NodeChoiceState {
  choice: NodeChoice | null;
  set(choice: NodeChoice): void;
  load(): Promise<NodeChoice | null>;
}

export const useNodeChoice = create<NodeChoiceState>((set) => ({
  choice: null,
  set: (choice) => set({ choice }),
  load: async () => {
    try {
      const choice = await api.node.choice();
      set({ choice });
      return choice;
    } catch {
      return null;
    }
  }
}));

export const isCustomNode = (c: NodeChoice | null): c is Extract<NodeChoice, { kind: "custom" }> => c?.kind === "custom";
