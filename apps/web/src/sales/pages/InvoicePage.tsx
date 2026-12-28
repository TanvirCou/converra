import {
  invoiceLabel,
  PAYMENT_METHODS,
  type SalesSettings,
} from "@converra/shared";
import { Loader2, Printer } from "lucide-react";
import { type ComponentProps, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/contexts/workspace-context";
import { formatBdt, formatDay } from "@/lib/api/billing";
import { issueInvoice } from "../api";
import { useRouter } from "../compat/navigation";
import { salesPath } from "../compat/paths";
import { toSalesPermissions } from "../compat/permissions";
import type OrderDetailClient from "../components/orders/OrderDetailClient";
import { useSales, WhenLoaded } from "./SalesLayout";

type Order = ComponentProps<typeof OrderDetailClient>["order"];

export function InvoicePage() {
  const { id = "" } = useParams();
  const { activeWorkspace, can } = useWorkspace();
  const order = useSales<Order>("getOrder", [id]);
  const settings = useSales<SalesSettings>("getSalesSettings");
  return (
    <WhenLoaded queries={{ order, settings }}>
      {(data) => (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link
              to={salesPath(`/dashboard/orders/${id}`)}
              className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-400"
            >
              Back to the order
            </Link>
            {data.order.invoiceNumber !== null && (
              <div className="flex flex-wrap gap-2">
                {can("can_manage_connections") && (
                  <Button asChild variant="ghost">
                    <Link to={salesPath("/dashboard/settings")}>
                      Edit business details
                    </Link>
                  </Button>
                )}
                <Button onClick={() => window.print()}>
                  <Printer /> Print or save as PDF
                </Button>
              </div>
            )}
          </div>
          {data.order.invoiceNumber === null ? (
            <NoInvoice orderId={id} canCreate={toSalesPermissions(can).canInvoice} />
          ) : (
            <Printable
              title={invoiceLabel(data.order.invoiceNumber)}
              sheet={
                <Sheet
                  order={data.order}
                  number={data.order.invoiceNumber}
                  settings={data.settings}
                  workspaceName={activeWorkspace?.name ?? ""}
                />
              }
            />
          )}
        </div>
      )}
    </WhenLoaded>
  );
}

function NoInvoice({
  orderId,
  canCreate,
}: {
  orderId: string;
  canCreate: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    const result = await issueInvoice(orderId);
    setBusy(false);
    if (result.error) toast.error(result.error);
    else router.refresh();
  };
  return (
    <div className="glass-card space-y-4 rounded-xl border p-8 text-center text-sm">
      <p>This order has no invoice yet. Creating it gives it a number.</p>
      {canCreate && (
        <Button onClick={create} disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} Create invoice
        </Button>
      )}
    </div>
  );
}

/**
 * The sheet on screen, and the same sheet directly in the body for the
 * printer: inside the app's frame, only the first screenful would print.
 */
function Printable({
  title,
  sheet,
}: {
  title: string;
  sheet: React.ReactNode;
}) {
  // Browsers offer the page's title as the name of the PDF.
  useEffect(() => {
    const before = document.title;
    document.title = title;
    document.body.classList.add("prints-sheet");
    return () => {
      document.title = before;
      document.body.classList.remove("prints-sheet");
    };
  }, [title]);
  return (
    <>
      <div className="mx-auto max-w-3xl rounded-lg border border-slate-200 bg-white p-6 shadow-sm sm:p-10 dark:border-slate-700">
        {sheet}
      </div>
      {createPortal(
        <div className="print-sheet" aria-hidden="true">
          {sheet}
        </div>,
        document.body,
      )}
    </>
  );
}

const right = "py-2 pl-3 text-right tabular-nums whitespace-nowrap";

/** Always dark on white, like the paper it becomes. */
function Sheet({
  order,
  number,
  settings: { invoice, bkashNumber },
  workspaceName,
}: {
  order: Order;
  number: number;
  settings: SalesSettings;
  workspaceName: string;
}) {
  const { balance } = order;
  const address =
    order.deliveryAddress || order.business.address || order.business.area;
  const phone = order.deliveryPhone || order.business.phoneRaw;
  const payments = order.payments.filter((payment) => !payment.voided);
  const stopped = order.status === "CANCELLED" || order.status === "RETURNED";
  return (
    <article className="space-y-8 text-sm text-black">
      <header className="flex flex-wrap items-start justify-between gap-6">
        <div className="max-w-sm">
          <p className="text-xl font-bold">{invoice.name || workspaceName}</p>
          {invoice.address && (
            <p className="whitespace-pre-line">{invoice.address}</p>
          )}
          {invoice.phone && <p>{invoice.phone}</p>}
        </div>
        <div className="sm:text-right">
          <h1 className="text-xl font-bold">Invoice {invoiceLabel(number)}</h1>
          {order.invoicedAt && <p>Date: {formatDay(order.invoicedAt)}</p>}
          <p>Order: {order.externalOrderId ?? order.id.slice(0, 8)}</p>
          {stopped && (
            <p className="font-bold">
              {order.status === "CANCELLED" ? "Cancelled" : "Returned"}
            </p>
          )}
        </div>
      </header>

      <section>
        <h2 className="font-semibold">Bill to</h2>
        <p>{order.business.name}</p>
        {order.tableName ? (
          <p>Table {order.tableName}</p>
        ) : (
          address && <p>{address}</p>
        )}
        {phone && <p>{phone}</p>}
      </section>

      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b-2 border-black text-left">
            <th className="py-2 font-semibold">Item</th>
            <th className="py-2 pl-3 text-right font-semibold">Qty</th>
            <th className="py-2 pl-3 text-right font-semibold">Price</th>
            <th className="py-2 pl-3 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((item) => (
            <tr
              key={item.id}
              className="break-inside-avoid border-b border-neutral-300 align-top"
            >
              <td className="break-words py-2">
                {item.sourceProductName || item.productName || "Item"}
              </td>
              <td className={right}>{item.quantity}</td>
              <td className={right}>{formatBdt(item.unitPriceBdt)}</td>
              <td className={right}>{formatBdt(item.lineTotal)}</td>
            </tr>
          ))}
          {order.items.length === 0 && (
            <tr className="border-b border-neutral-300">
              <td className="py-2" colSpan={3}>
                Goods as ordered
              </td>
              <td className={right}>{formatBdt(order.totalBdt ?? 0)}</td>
            </tr>
          )}
        </tbody>
      </table>

      <dl className="ml-auto w-full max-w-xs break-inside-avoid space-y-1">
        {order.deliveryFeeBdt > 0 && (
          <Line label="Delivery charge" value={order.deliveryFeeBdt} />
        )}
        <Line label="Total" value={order.totalBdt ?? 0} strong />
        {payments.map((payment) => (
          <Line
            key={payment.id}
            label={`${payment.kind === "refund" ? "Refund" : "Paid"}, ${PAYMENT_METHODS[payment.method]}${payment.reference ? ` ${payment.reference}` : ""}, ${formatDay(payment.createdAt)}`}
            value={
              payment.kind === "refund" ? payment.amountBdt : -payment.amountBdt
            }
          />
        ))}
        {balance.refundBdt > 0 ? (
          <Line label="To refund" value={balance.refundBdt} strong />
        ) : (
          balance.state !== "none" && (
            <Line label="Due" value={balance.dueBdt} strong />
          )
        )}
      </dl>

      {(invoice.note || (balance.dueBdt > 0 && bkashNumber)) && (
        <footer className="break-inside-avoid space-y-2 border-t border-neutral-300 pt-4">
          {balance.dueBdt > 0 && bkashNumber && (
            <p>
              Pay by bKash: <strong>{bkashNumber}</strong>
            </p>
          )}
          {invoice.note && (
            <p className="whitespace-pre-line">{invoice.note}</p>
          )}
        </footer>
      )}
    </article>
  );
}

function Line({
  label,
  value,
  strong,
}: {
  label: string;
  value: number;
  strong?: boolean;
}) {
  return (
    <div
      className={`flex justify-between gap-4 ${strong ? "border-t border-black pt-1 text-base font-bold" : ""}`}
    >
      <dt className="min-w-0 break-words">{label}</dt>
      <dd className="shrink-0 tabular-nums">
        {value < 0 ? `−${formatBdt(-value)}` : formatBdt(value)}
      </dd>
    </div>
  );
}
