import { draftTotal, gapLabel, type OrderDraft } from "@converra/shared";
import { useQuery } from "@tanstack/react-query";
import { Bot } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/contexts/workspace-context";
import { formatBdt, useSubscription } from "@/lib/api/billing";
import { salesQuery } from "@/sales/api";

const ChatOrderDialog = lazy(() =>
  import("./ChatOrderDialog").then((m) => ({ default: m.ChatOrderDialog })),
);

/** The order the AI took in this chat, for a member who may approve it. */
export function DraftBanner({
  contactId,
  chatId,
}: {
  contactId: string;
  chatId?: string | null;
}) {
  const { activeWorkspace, can } = useWorkspace();
  const { data: subscription } = useSubscription(activeWorkspace?.id);
  const [open, setOpen] = useState(false);
  const { data } = useQuery({
    queryKey: ["sales", activeWorkspace?.id, "getContactDraft", contactId],
    queryFn: () =>
      salesQuery<{ draft: OrderDraft | null }>("getContactDraft", contactId),
    enabled:
      can("can_add_orders") &&
      Boolean(subscription?.features.includes("sales")),
    staleTime: 0,
    // Realtime announces changes; this covers a lost connection.
    refetchInterval: 60_000,
  });
  const draft = data?.draft;
  // Stays while the dialog shows the saved order, whose draft is then gone.
  if (!draft && !open) return null;

  return (
    <>
      {draft && (
        <section
          aria-label="Order taken by the AI"
          className="flex shrink-0 items-center gap-3 border-b border-brand-200 bg-brand-50 px-4 py-2 text-sm text-slate-900 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-slate-100"
        >
          <Bot
            className="h-5 w-5 shrink-0 text-brand-700 dark:text-brand-300"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">
              AI order: {draftItemsText(draft)}
            </p>
            <p className="truncate text-xs text-slate-600 dark:text-slate-300">
              {formatBdt(draftTotal(draft))}
              {draft.gaps.length > 0
                ? `, still missing: ${draft.gaps.map(gapLabel).join(", ")}`
                : ", ready to approve"}
            </p>
          </div>
          <Button size="sm" onClick={() => setOpen(true)}>
            Review
          </Button>
        </section>
      )}
      {open && (
        <Suspense fallback={null}>
          <ChatOrderDialog
            contactId={contactId}
            chatId={chatId}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
}

export const draftItemsText = (draft: Pick<OrderDraft, "items">) =>
  draft.items
    .map(
      (item) =>
        `${item.quantity} x ${item.sourceProductName}${item.note ? ` (${item.note})` : ""}`,
    )
    .join(", ");
