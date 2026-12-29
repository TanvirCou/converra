import { create } from "zustand";

/**
 * Something another part of the app wants in a chat's message box: text, or
 * the invoice of an order. It waits here until that chat's composer is on
 * screen, and nothing is sent by itself.
 */
type Pending = { chatId: string } & ({ text: string } | { invoiceOf: string });

interface ComposerInsert {
  pending: Pending | null;
  insert: (chatId: string, text: string) => void;
  insertInvoice: (chatId: string, orderId: string) => void;
  clear: () => void;
}

export const useComposerInsert = create<ComposerInsert>((set) => ({
  pending: null,
  insert: (chatId, text) => set({ pending: { chatId, text } }),
  insertInvoice: (chatId, invoiceOf) => set({ pending: { chatId, invoiceOf } }),
  clear: () => set({ pending: null }),
}));
