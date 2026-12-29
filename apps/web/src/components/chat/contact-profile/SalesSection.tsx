import type {
  BusinessListItem,
  ContactSalesSummary,
  SalesSettings,
} from "@converra/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { RightPanelSection } from "@/components/layout/right-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspace } from "@/contexts/workspace-context";
import { formatBdt, formatDay, useSubscription } from "@/lib/api/billing";
import {
  createBusinessFromContact,
  linkBusinessToContact,
  salesQuery,
  unlinkContact,
} from "@/sales/api";
import { salesPath } from "@/sales/compat/paths";
import { BalanceLabel } from "@/sales/components/payments/BalanceLabel";
import { customerWords, type Say } from "@/sales/customer-words";
import { NewOrderButton } from "../order/NewOrderButton";

/** The customer's sales record next to their chat. */
export function SalesSection({
  contactId,
  chatId,
}: {
  contactId: string;
  chatId?: string | null;
}) {
  const { activeWorkspace, can } = useWorkspace();
  const queryClient = useQueryClient();
  const { data: subscription } = useSubscription(activeWorkspace?.id);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another contact starts closed
  useEffect(() => setPicking(false), [contactId]);

  const available =
    (can("can_view_customers") || can("can_view_orders")) &&
    Boolean(subscription?.features.includes("sales"));
  const { data, error } = useQuery({
    queryKey: ["sales", activeWorkspace?.id, "getContactSales", contactId],
    queryFn: () =>
      salesQuery<ContactSalesSummary>("getContactSales", contactId),
    enabled: available,
    staleTime: 0,
  });
  // The same answer the sales screens keep.
  const { data: settings } = useQuery({
    queryKey: ["sales", activeWorkspace?.id, "getSalesSettings"],
    queryFn: () => salesQuery<SalesSettings>("getSalesSettings"),
    enabled: available,
    staleTime: 60_000,
  });
  if (!available) return null;

  const say = customerWords(settings?.businessType);

  const canAdd = can("can_add_customers");
  const canEdit = can("can_edit_customers");
  const run = async (task: () => Promise<{ error?: string }>, done: string) => {
    setBusy(true);
    const { error: refused } = await task();
    setBusy(false);
    if (refused) {
      toast.error(refused);
      return;
    }
    toast.success(done);
    setPicking(false);
    void queryClient.invalidateQueries({ queryKey: ["sales"] });
  };
  const muted = "text-xs text-gray-500 dark:text-dark-text-tertiary";
  const business = data?.business;

  return (
    <RightPanelSection title="Sales">
      <div className="mb-3 empty:hidden">
        <NewOrderButton key={contactId} contactId={contactId} chatId={chatId} />
      </div>
      {error && !data && <p className={muted}>{error.message}</p>}
      {!data && !error && (
        <Loader2 className="h-4 w-4 animate-spin" aria-label="Loading" />
      )}
      {business && (
        <div className="space-y-3 text-sm">
          <div>
            <Link
              to={salesPath(`/dashboard/businesses/${business.id}`)}
              className="font-medium text-brand-700 hover:underline dark:text-brand-400"
            >
              {business.name}
            </Link>
            <p className={muted}>
              {[business.area, business.district].filter(Boolean).join(", ")}
              {!business.isActive && " (archived)"}
            </p>
          </div>
          {data.orderCount !== null && (
            <p>
              {data.orderCount} {data.orderCount === 1 ? "order" : "orders"}
              {data.completedRevenueBdt !== null &&
                `, ${formatBdt(data.completedRevenueBdt)} completed`}
              {data.dueBdt > 0 && (
                <span className="block font-medium text-amber-700 dark:text-amber-400">
                  {formatBdt(data.dueBdt)} due
                </span>
              )}
            </p>
          )}
          {data.recentOrders.length > 0 && (
            <ul className="space-y-1.5">
              {data.recentOrders.map((order) => (
                <li key={order.id}>
                  <Link
                    to={salesPath(`/dashboard/orders/${order.id}`)}
                    className="flex justify-between gap-3 rounded-md hover:underline"
                  >
                    <span className="truncate">
                      {order.externalOrderId
                        ? `#${order.externalOrderId}`
                        : order.orderedAt
                          ? formatDay(order.orderedAt)
                          : "Order"}
                    </span>
                    <span className={`shrink-0 ${muted}`}>
                      {order.stage?.name ?? order.status.toLowerCase()}
                      {order.totalBdt !== null &&
                        `, ${formatBdt(order.totalBdt)}`}
                      <BalanceLabel
                        balance={order.balance}
                        className="text-right"
                      />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {canEdit &&
            (business.linked ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  run(() => unlinkContact(contactId), say("Business unlinked."))
                }
              >
                {say("Unlink business")}
              </Button>
            ) : (
              <div className="space-y-2">
                <p className={muted}>Found by the same phone number.</p>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    run(
                      () => linkBusinessToContact(business.id, contactId),
                      say("Business linked."),
                    )
                  }
                >
                  Link to this contact
                </Button>
              </div>
            ))}
        </div>
      )}
      {data && !business && (
        <div className="space-y-3">
          <p className={muted}>
            {say("No business is linked to this contact.")}
          </p>
          {(canAdd || canEdit) && (
            <div className="flex flex-wrap gap-2">
              {canAdd && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    run(
                      () => createBusinessFromContact(contactId),
                      say("Business created."),
                    )
                  }
                >
                  {say("Create business")}
                </Button>
              )}
              {canEdit && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-expanded={picking}
                  onClick={() => setPicking(!picking)}
                >
                  Link existing
                </Button>
              )}
            </div>
          )}
          {picking && (
            <BusinessPicker
              say={say}
              disabled={busy}
              onPick={(id) =>
                run(
                  () => linkBusinessToContact(id, contactId),
                  say("Business linked."),
                )
              }
            />
          )}
        </div>
      )}
    </RightPanelSection>
  );
}

function BusinessPicker({
  say,
  disabled,
  onPick,
}: {
  say: Say;
  disabled: boolean;
  onPick: (businessId: string) => void;
}) {
  const { activeWorkspace } = useWorkspace();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  const { data } = useQuery({
    queryKey: ["sales", activeWorkspace?.id, "getBusinesses", { q }],
    queryFn: () =>
      salesQuery<BusinessListItem[]>("getBusinesses", { q, isActive: true }),
    enabled: q.length >= 2,
  });
  return (
    <div className="space-y-2">
      <Input
        type="search"
        placeholder="Search name, phone or area"
        aria-label={say("Search businesses")}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {data?.length === 0 && (
        <p className="text-xs text-gray-500">{say("No business matches.")}</p>
      )}
      <ul>
        {data?.slice(0, 8).map((business) => (
          <li key={business.id}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onPick(business.id)}
              className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-gray-100 dark:hover:bg-dark-tertiary"
            >
              {business.name}
              <span className="block text-xs text-gray-500 dark:text-dark-text-tertiary">
                {[business.area, business.phoneRaw].filter(Boolean).join(", ")}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
