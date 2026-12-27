import {
  type OrderBalance,
  type OrderPayment,
  PAYMENT_METHODS,
} from "@converra/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { formatBdt } from "@/lib/api/billing";
import { cn } from "@/lib/utils";
import { voidPayment } from "@/sales/api";
import { useRouter } from "@/sales/compat/navigation";
import { PaymentDialog } from "./PaymentDialog";

const muted = "text-slate-500 dark:text-slate-400";

/** What was paid on an order, what is left, and the ways to change it. */
export function OrderPayments({
  order,
  canRecord,
  canUndo,
}: {
  order: {
    id: string;
    externalOrderId: string | null;
    status: string;
    totalBdt: number | null;
    balance: OrderBalance;
    payments: OrderPayment[];
  };
  canRecord: boolean;
  canUndo: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<"payment" | "refund" | null>(null);
  const [undoing, setUndoing] = useState<OrderPayment | null>(null);
  const [busy, setBusy] = useState(false);
  const total = order.totalBdt ?? 0;
  const stopped = order.status === "CANCELLED" || order.status === "RETURNED";
  // Nobody said whether this older order was paid.
  const unknown =
    order.balance.state === "none" &&
    order.payments.length === 0 &&
    total > 0 &&
    !stopped;
  // A first payment on such an order can be any part of its total.
  const balance = unknown ? { ...order.balance, dueBdt: total } : order.balance;

  const undo = async () => {
    if (!undoing) return;
    setBusy(true);
    const result = await voidPayment(undoing.id);
    setBusy(false);
    setUndoing(null);
    if (result.error) toast.error(result.error);
    else toast.success("Entry undone.");
    router.refresh();
  };

  return (
    <section className="glass-card space-y-4 rounded-2xl border p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">Payment</h2>
        {canRecord && (
          <div className="flex gap-2">
            {balance.paidBdt > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setOpen("refund")}
              >
                Refund
              </Button>
            )}
            {balance.dueBdt > 0 && (
              <Button size="sm" onClick={() => setOpen("payment")}>
                Receive payment
              </Button>
            )}
          </div>
        )}
      </div>
      {unknown ? (
        <p className={cn("text-sm", muted)}>
          Nobody recorded whether this order was paid, so it is not counted as
          due.
        </p>
      ) : (
        <dl className="flex flex-wrap gap-x-10 gap-y-3">
          <Sum label="Paid" value={balance.paidBdt} />
          {balance.refundBdt > 0 ? (
            <Sum
              label="To refund"
              value={balance.refundBdt}
              tone="text-rose-700 dark:text-rose-400"
            />
          ) : (
            <Sum
              label="Due"
              value={balance.dueBdt}
              tone={
                balance.dueBdt > 0
                  ? "text-amber-700 dark:text-amber-400"
                  : undefined
              }
            />
          )}
        </dl>
      )}
      {order.payments.length > 0 && (
        <ul className="divide-y divide-slate-200 border-t border-slate-200 text-sm dark:divide-slate-800 dark:border-slate-800">
          {order.payments.map((payment) => (
            <li
              key={payment.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5"
            >
              <span
                className={cn(
                  "w-28 font-semibold tabular-nums",
                  payment.voided && "font-normal line-through opacity-60",
                )}
              >
                {payment.kind === "refund" && "−"}
                {formatBdt(payment.amountBdt)}
              </span>
              <span className="min-w-48 flex-1">
                {payment.kind === "refund" && "Refund, "}
                {PAYMENT_METHODS[payment.method]}
                {payment.reference && ` ${payment.reference}`}
                {payment.voided && " (undone)"}
                {payment.note && (
                  <span className={cn("block break-words", muted)}>
                    {payment.note}
                  </span>
                )}
              </span>
              <span className={cn("text-xs", muted)}>
                {new Date(payment.createdAt).toLocaleString("en-GB", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
                {payment.recordedBy && `, ${payment.recordedBy}`}
              </span>
              {canUndo && !payment.voided && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setUndoing(payment)}
                >
                  Undo
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && (
        <PaymentDialog
          target={{ orderId: order.id, kind: open, balance }}
          name={`Order ${order.externalOrderId ?? order.id.slice(0, 8)}`}
          onClose={() => setOpen(null)}
        />
      )}
      <ConfirmationDialog
        open={undoing !== null}
        onOpenChange={(isOpen) => !isOpen && setUndoing(null)}
        title={undoing?.kind === "refund" ? "Undo refund?" : "Undo payment?"}
        description={`${formatBdt(undoing?.amountBdt ?? 0)} no longer counts. Use this for an entry made by mistake; it stays in the list, crossed out.`}
        confirmText="Undo entry"
        isDestructive
        isLoading={busy}
        onConfirm={undo}
      />
    </section>
  );
}

function Sum({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: string;
}) {
  return (
    <div>
      <dt className={cn("text-sm", muted)}>{label}</dt>
      <dd className={cn("text-xl font-bold tabular-nums", tone)}>
        {formatBdt(value)}
      </dd>
    </div>
  );
}
