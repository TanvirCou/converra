import {
  PAYMENT_METHODS,
  type PaymentPeriod,
  type PaymentsOverview,
} from "@converra/shared";
import { useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/contexts/workspace-context";
import { formatBdt, formatDay } from "@/lib/api/billing";
import { cn } from "@/lib/utils";
import { salesPath } from "../compat/paths";
import { PaymentDialog } from "../components/payments/PaymentDialog";
import { PageHeader, useSales, WhenLoaded } from "./SalesLayout";

const muted = "text-slate-500 dark:text-slate-400";
const card = "rounded-xl border glass-card p-5";
const rows = "divide-y divide-slate-200 dark:divide-slate-800";
const PERIODS: Record<PaymentPeriod, string> = {
  today: "Today",
  week: "This week",
  month: "This month",
};

export function PaymentsPage() {
  const [period, setPeriod] = useState<PaymentPeriod>("today");
  const overview = useSales<PaymentsOverview>("getPaymentsOverview", [period]);
  return (
    <div className="space-y-6">
      <PageHeader title="Payments">
        Money received, and who still owes. Older and imported orders count only
        once a payment is recorded on them.
      </PageHeader>
      <WhenLoaded queries={{ overview }}>
        {(data) => (
          <div className="grid items-start gap-6 xl:grid-cols-2">
            <Received {...data.overview} period={period} onPeriod={setPeriod} />
            <Dues {...data.overview} />
          </div>
        )}
      </WhenLoaded>
    </div>
  );
}

function Received({
  methods,
  payments,
  withRidersBdt,
  period,
  onPeriod,
}: PaymentsOverview & {
  period: PaymentPeriod;
  onPeriod: (period: PaymentPeriod) => void;
}) {
  const net = methods.reduce(
    (sum, method) => sum + method.receivedBdt - method.refundedBdt,
    0,
  );
  return (
    <section className={cn(card, "space-y-4")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Received</h2>
          <p className="text-2xl font-bold tabular-nums">
            {formatBdt(Math.round(net * 100) / 100)}
          </p>
          {withRidersBdt > 0 && (
            <p className={cn("text-sm", muted)}>
              {formatBdt(withRidersBdt)} in cash is still with riders
            </p>
          )}
        </div>
        <div
          role="group"
          aria-label="Period"
          className="inline-flex rounded-lg border border-slate-200 p-1 dark:border-slate-700"
        >
          {(Object.keys(PERIODS) as PaymentPeriod[]).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={option === period}
              onClick={() => onPeriod(option)}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm font-medium",
                option === period ? "brand-fill text-white" : muted,
              )}
            >
              {PERIODS[option]}
            </button>
          ))}
        </div>
      </div>
      {methods.length > 0 && (
        <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
          {methods.map(({ method, receivedBdt, refundedBdt }) => (
            <div key={method}>
              <dt className={muted}>{PAYMENT_METHODS[method]}</dt>
              <dd className="font-semibold tabular-nums">
                {formatBdt(receivedBdt)}
                {refundedBdt > 0 && (
                  <span className={cn("block text-xs font-normal", muted)}>
                    {formatBdt(refundedBdt)} refunded
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {payments.length === 0 ? (
        <p className={cn("text-sm", muted)}>
          No payments in this period. Record one from an order.
        </p>
      ) : (
        <ul className={cn(rows, "text-sm")}>
          {payments.map((payment) => (
            <li key={payment.id} className="flex justify-between gap-4 py-2.5">
              <div className="min-w-0">
                <Link
                  to={salesPath(`/dashboard/orders/${payment.orderId}`)}
                  className="block truncate font-medium hover:underline"
                >
                  {payment.customerName}
                </Link>
                <span className={cn("block break-words text-xs", muted)}>
                  {payment.orderNumber}, {PAYMENT_METHODS[payment.method]}
                  {payment.reference && ` ${payment.reference}`}
                </span>
              </div>
              <div className="shrink-0 text-right">
                <span className="font-semibold tabular-nums">
                  {payment.kind === "refund" && "−"}
                  {formatBdt(payment.amountBdt)}
                </span>
                <span className={cn("block text-xs", muted)}>
                  {new Date(payment.createdAt).toLocaleString("en-GB", {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {payments.length === 200 && (
        <p className={cn("text-xs", muted)}>
          The list shows the newest 200. The totals count all of them.
        </p>
      )}
    </section>
  );
}

function Dues({
  customers,
  customerCount,
  totalDueBdt,
  totalRefundBdt,
}: PaymentsOverview) {
  const { can } = useWorkspace();
  const [paying, setPaying] = useState<(typeof customers)[number] | null>(null);
  return (
    <section className={cn(card, "space-y-4")}>
      <div>
        <h2 className="font-semibold">Due from customers</h2>
        <p className="text-2xl font-bold tabular-nums">
          {formatBdt(totalDueBdt)}
        </p>
        {totalRefundBdt > 0 && (
          <p className="text-sm text-rose-700 dark:text-rose-400">
            {formatBdt(totalRefundBdt)} to refund to customers
          </p>
        )}
      </div>
      {customers.length === 0 ? (
        <p className={cn("text-sm", muted)}>Nobody owes anything.</p>
      ) : (
        <ul className={cn(rows, "text-sm")}>
          {customers.map((customer) => (
            <li
              key={customer.businessId}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5"
            >
              <div className="min-w-0 flex-1 basis-40">
                <Link
                  to={salesPath(`/dashboard/businesses/${customer.businessId}`)}
                  className="block truncate font-medium hover:underline"
                >
                  {customer.name}
                </Link>
                <span className={cn("block text-xs", muted)}>
                  {[
                    customer.phone,
                    customer.orderCount > 0 &&
                      `${customer.orderCount} ${customer.orderCount === 1 ? "order" : "orders"}`,
                    customer.oldestDueAt &&
                      `since ${formatDay(customer.oldestDueAt)}`,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </div>
              <div className="text-right font-semibold tabular-nums">
                {customer.dueBdt > 0 && formatBdt(customer.dueBdt)}
                {customer.refundBdt > 0 && (
                  <span className="block text-xs font-medium text-rose-700 dark:text-rose-400">
                    Refund {formatBdt(customer.refundBdt)}
                  </span>
                )}
              </div>
              {can("can_manage_orders") && customer.dueBdt > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Receive payment from ${customer.name}`}
                  onClick={() => setPaying(customer)}
                >
                  Receive
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {customerCount > customers.length && (
        <p className={cn("text-xs", muted)}>
          Showing the largest {customers.length} of {customerCount} customers.
        </p>
      )}
      {paying && (
        <PaymentDialog
          target={{ businessId: paying.businessId, dueBdt: paying.dueBdt }}
          name={paying.name}
          onClose={() => setPaying(null)}
        />
      )}
    </section>
  );
}
