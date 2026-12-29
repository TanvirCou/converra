import {
  FULFILMENT_LABELS,
  gapLabel,
  type OrderDraftList,
} from "@converra/shared";
import { lazy, Suspense, useState } from "react";
import { Link } from "react-router";
import { draftItemsText } from "@/components/chat/order/DraftBanner";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/contexts/workspace-context";
import { formatBdt } from "@/lib/api/billing";
import { cn } from "@/lib/utils";
import { workspacePath } from "@/lib/workspace-routes";
import { useSalesSettings } from "../business-type";
import { salesPath } from "../compat/paths";
import { NeededAt } from "../components/orders/NeededAt";
import { PageHeader, useOrderDrafts, WhenLoaded } from "./SalesLayout";

const ChatOrderDialog = lazy(() =>
  import("@/components/chat/order/ChatOrderDialog").then((m) => ({
    default: m.ChatOrderDialog,
  })),
);

const muted = "text-slate-500 dark:text-slate-400";
const card = "rounded-xl border glass-card p-5";
const DECISIONS = {
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled by the customer",
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

export function AiOrdersPage() {
  const drafts = useOrderDrafts();
  const { data: settings } = useSalesSettings();
  const [reviewing, setReviewing] = useState<string | null>(null);
  return (
    <div className="space-y-6">
      <PageHeader title="AI orders">
        Orders the AI wrote down in chats. Nothing here counts as an order until
        someone approves it.
      </PageHeader>
      {settings?.aiOrders === false && (
        <p className={cn(card, "text-sm")}>
          The AI does not take orders now. It can be turned on under Sales
          settings.
        </p>
      )}
      <WhenLoaded queries={{ drafts }}>
        {({ drafts: { open, decided } }) => (
          <>
            <Open drafts={open} onReview={setReviewing} />
            {decided.length > 0 && <Decided drafts={decided} />}
          </>
        )}
      </WhenLoaded>
      {reviewing && (
        <Suspense fallback={null}>
          <ChatOrderDialog
            contactId={reviewing}
            onClose={() => setReviewing(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

function ChatLink({ contactId, name }: { contactId: string; name: string }) {
  const { activeWorkspace } = useWorkspace();
  return (
    <Link
      to={workspacePath(activeWorkspace?.id ?? "", "chat", contactId)}
      className="font-medium text-brand-700 hover:underline dark:text-brand-300"
    >
      {name}
    </Link>
  );
}

function Open({
  drafts,
  onReview,
}: {
  drafts: OrderDraftList["open"];
  onReview: (contactId: string) => void;
}) {
  if (drafts.length === 0) {
    return (
      <p className={cn(card, "text-sm", muted)}>
        No order is waiting. When a customer orders something from your product
        list in a chat, the AI writes it down here.
      </p>
    );
  }
  return (
    <ul className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
      {drafts.map((draft) => (
        <li key={draft.id} className={cn(card, "flex flex-col gap-3 text-sm")}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 break-words">
              <ChatLink
                contactId={draft.contactId}
                name={draft.customerName ?? draft.contactName}
              />
              <p className={cn("text-xs", muted)}>{when(draft.updatedAt)}</p>
            </div>
            <strong className="shrink-0 text-base tabular-nums">
              {formatBdt(draft.totalBdt)}
            </strong>
          </div>
          <NeededAt neededAt={draft.neededAt} />
          <p className="break-words">{draftItemsText(draft)}</p>
          <p className={cn("break-words", muted)}>
            {[
              draft.fulfilment && FULFILMENT_LABELS[draft.fulfilment],
              draft.tableName,
              draft.address,
            ]
              .filter(Boolean)
              .join(", ")}
          </p>
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
            <span
              className={
                draft.gaps.length > 0
                  ? "text-amber-700 dark:text-amber-400"
                  : "text-brand-700 dark:text-brand-300"
              }
            >
              {draft.gaps.length > 0
                ? `Still missing: ${draft.gaps.map(gapLabel).join(", ")}`
                : "Ready to approve"}
            </span>
            <Button
              size="sm"
              aria-label={`Review the order of ${draft.contactName}`}
              onClick={() => onReview(draft.contactId)}
            >
              Review
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Decided({ drafts }: { drafts: OrderDraftList["decided"] }) {
  return (
    <section className={cn(card, "space-y-2")}>
      <h2 className="font-semibold">Decided lately</h2>
      <ul className="divide-y divide-slate-200 text-sm dark:divide-slate-800">
        {drafts.map((draft) => (
          <li
            key={draft.id}
            className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2.5"
          >
            <ChatLink contactId={draft.contactId} name={draft.contactName} />
            <span className={cn("min-w-0 break-words", muted)}>
              {DECISIONS[draft.status]}
              {draft.status === "rejected" &&
                draft.reason &&
                `: ${draft.reason}`}
              {draft.orderId && (
                <>
                  {": "}
                  <Link
                    to={salesPath(`/dashboard/orders/${draft.orderId}`)}
                    className="underline"
                  >
                    {draft.orderNumber ?? "open order"}
                  </Link>
                </>
              )}
              , {when(draft.decidedAt)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
