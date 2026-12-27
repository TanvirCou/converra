import { ShoppingBag } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/contexts/workspace-context";
import { useSubscription } from "@/lib/api/billing";

// Only opened by members who take orders.
const ChatOrderDialog = lazy(() =>
  import("./ChatOrderDialog").then((m) => ({ default: m.ChatOrderDialog })),
);

interface Props {
  contactId: string;
  /** The open chat, whose message box takes the summary. */
  chatId?: string | null;
  /** Style of the icon-only button; a labelled one is shown without it. */
  iconClassName?: string;
}

/** Take an order from this customer. Hidden when the member may not. */
export function NewOrderButton({ contactId, chatId, iconClassName }: Props) {
  const { activeWorkspace, can } = useWorkspace();
  const { data: subscription } = useSubscription(activeWorkspace?.id);
  const [open, setOpen] = useState(false);
  if (!can("can_manage_orders") || !subscription?.features.includes("sales")) {
    return null;
  }

  return (
    <>
      {iconClassName ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={iconClassName}
          aria-label="New order"
          title="New order"
        >
          <ShoppingBag
            className="size-5.5"
            strokeWidth={1.9}
            aria-hidden="true"
          />
        </button>
      ) : (
        <Button size="sm" className="w-full" onClick={() => setOpen(true)}>
          <ShoppingBag aria-hidden="true" /> New order
        </Button>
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
