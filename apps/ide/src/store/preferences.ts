import { create } from "zustand";

/** The Preferences window (Eclipse Window > Preferences): open or not, and which page it shows. */
export type PreferencePage = "general" | "appearance" | "environment" | "kaspaNode" | "rustyKaspa" | "localNode" | "compiler" | "debugger" | "assistant" | "extensions" | "updates" | "about";

/** A change a page holds until Save is pressed (most settings apply at once; switching the Kaspa node does not). */
export interface PendingSave {
  /** What Save will do, for the footer, e.g. "Build and use C:\rk". */
  label: string;
  save: () => Promise<void>;
}

interface PreferencesState {
  open: boolean;
  page: PreferencePage;
  pending: PendingSave | null;
  openPreferences: (page?: PreferencePage) => void;
  setPage: (page: PreferencePage) => void;
  setPending: (pending: PendingSave | null) => void;
  close: () => void;
}

export const usePreferences = create<PreferencesState>((set, get) => ({
  open: false,
  page: "general",
  pending: null,
  openPreferences: (page) => set({ open: true, page: page ?? get().page }),
  setPage: (page) => set({ page }),
  setPending: (pending) => set({ pending }),
  close: () => set({ open: false, pending: null })
}));
