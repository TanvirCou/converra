import { create } from "zustand";

/**
 * Text another part of the screen wants in a chat's message box. It waits here
 * until that chat's composer is on screen, and nothing is sent by itself.
 */
interface ComposerInsert {
  pending: { chatId: string; text: string } | null;
  insert: (chatId: string, text: string) => void;
  clear: () => void;
}

export const useComposerInsert = create<ComposerInsert>((set) => ({
  pending: null,
  insert: (chatId, text) => set({ pending: { chatId, text } }),
  clear: () => set({ pending: null }),
}));
