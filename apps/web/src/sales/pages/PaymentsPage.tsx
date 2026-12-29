import {
  type CustomerDues,
  PAYMENT_METHODS,
  PAYMENTS_PAGE_SIZE,
  type PaymentPeriod,
  type PaymentsReceived,
} from "@converra/shared";
import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspace } from "@/contexts/workspace-context";
import { formatBdt, formatDay } from "@/lib/api/billing";
import { cn } from "@/lib/utils";
import { salesPath } from "../compat/paths";
import { PaymentDialog } from "../components/payments/PaymentDialog";
import { Pagination } from "../components/ui/Pagination";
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
  return (
    <div className="space-y-6">
      <PageHeader title="Payments">
        Money received, and who still owes. Older and imported orders count only
        once a payment is recorded on them.
      </PageHeader>
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Received />
        <Dues />
      </div>
    </div>
  );
}

function Pages({
  page,
  count,
  onPage,
}: {
  page: number;
  count: number;
  onPage: (page: number) => void;
}) {
  if (count <= PAYMENTS_PAGE_SIZE) return null;
  return (
    <Pagination
      currentPage={page}
      totalPages={Math.ceil(count / PAYMENTS_PAGE_SIZE)}
      totalItems={count}
      pageSize={PAYMENTS_PAGE_SIZE}
      onPageChange={onPage}
      frame="border-t border-slate-200 pt-4 dark:border-slate-800"
    />
  );
}

function Received() {
  const [period, setPeriod] = useState<PaymentPeriod>("today");
  const [page, setPage] = useState(1);
  const received = useSales<PaymentsReceived>(
    "getPaymentsReceived",
    [period, page],
    { keepPrevious: true },
  );
  return (
    <WhenLoaded queries={{ received }}>
      {(data) => (
        <ReceivedCard
          {...data.received}
          loading={received.isPlaceholderData}
          period={period}
          onPeriod={(next) => {
            setPeriod(next);
            setPage(1);
          }}
          onPage={setPage}
        />
      )}
    </WhenLoaded>
  );
}

function Dues() {
  const [text, setText] = useState("");
  const [asked, setAsked] = useState({ search: "", page: 1 });
  useEffect(() => {
    const search = text.trim();
    const timer = setTimeout(
      () =>
        setAsked((last) =>
          last.search === search ? last : { search, page: 1 },
        ),
      300,
    );
    return () => clearTimeout(timer);
  }, [text]);
  const dues = useSales<CustomerDues>(
    "getCustomerDues",
    [asked.search, asked.page],
    { keepPrevious: true },
  );
  return (
    <WhenLoaded queries={{ dues }}>
      {(data) => (
        <DuesCard
          {...data.dues}
          loading={dues.isPlaceholderData}
          text={text}
          searched={asked.search !== ""}
          onText={setText}
          onPage={(page) => setAsked((last) => ({ ...last, page }))}
        />
      )}
    </WhenLoaded>
  );
}

function ReceivedCard({
  methods,
  payments,
  page,
  paymentCount,
  withRidersBdt,
  loading,
  period,
  onPeriod,
  onPage,
}: PaymentsReceived & {
  loading: boolean;
  period: PaymentPeriod;
  onPeriod: (period: PaymentPeriod) => void;
  onPage: (page: number) => void;
}) {
  const net = methods.reduce(
    (sum, method) => sum + method.receivedBdt - method.refundedBdt,
    0,
  );
  return (
    <section
      aria-busy={loading}
      className={cn(card, "space-y-4", loading && "opacity-70")}
    >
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
      <Pages page={page} count={paymentCount} onPage={onPage} />
    </section>
  );
}

function DuesCard({
  customers,
  page,
  customerCount,
  totalDueBdt,
  totalRefundBdt,
  loading,
  text,
  searched,
  onText,
  onPage,
}: CustomerDues & {
  loading: boolean;
  text: string;
  /** Whether the list holds only what was searched for. */
  searched: boolean;
  onText: (text: string) => void;
  onPage: (page: number) => void;
}) {
  const { can } = useWorkspace();
  const [paying, setPaying] = useState<(typeof customers)[number] | null>(null);
  return (
    <section
      aria-busy={loading}
      className={cn(card, "space-y-4", loading && "opacity-70")}
    >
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
      {(totalDueBdt > 0 || totalRefundBdt > 0 || text) && (
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400"
          />
          <Input
            type="search"
            value={text}
            maxLength={100}
            onChange={(event) => onText(event.target.value)}
            placeholder="Search name or phone"
            aria-label="Search customers who owe"
            className="pl-9"
          />
        </div>
      )}
      {customers.length === 0 ? (
        <p className={cn("text-sm", muted)}>
          {searched
            ? "No one with a due matches this search."
            : "Nobody owes anything."}
        </p>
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
              {can("can_take_payments") && customer.dueBdt > 0 && (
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
      <Pages page={page} count={customerCount} onPage={onPage} />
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
