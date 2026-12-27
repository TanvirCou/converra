import {
  type BoardOrder,
  FULFILMENT_LABELS,
  type Fulfilment,
  type OrderBoard as OrderBoardData,
  type OrderStage,
} from "@converra/shared";
import { ArrowRight, Loader2, MessageCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/contexts/workspace-context";
import { workspacePath } from "@/lib/workspace-routes";
import { setOrderStage } from "@/sales/api";
import { useRouter } from "@/sales/compat/navigation";
import { salesPath } from "@/sales/compat/paths";
import { BalanceLabel, balanceText } from "../payments/BalanceLabel";
import { PaymentDialog } from "../payments/PaymentDialog";
import { riderText } from "./RiderSelect";

/** The step after this one, skipping any that do not apply to this order. */
export function nextStage(
  stages: OrderStage[],
  current: OrderStage | null,
  fulfilment: Fulfilment | null,
): OrderStage | undefined {
  const index = stages.findIndex((stage) => stage.id === current?.id);
  const delivered = fulfilment === null || fulfilment === "delivery";
  return stages
    .slice(index + 1)
    .find(
      (stage) =>
        stage.status !== "CANCELLED" && (delivered || !stage.deliveryOnly),
    );
}

/** "now", "12 min", "3 h", "2 days": how long an order has been waiting. */
export function waiting(since: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(since)) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}

export function OrderBoard({
  board,
  stages,
  canMove,
}: {
  board: OrderBoardData;
  stages: OrderStage[];
  canMove: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const open = stages.filter((stage) => stage.status === "PENDING");
  // The one waiting longest comes first.
  const orders = [...board.orders].reverse();

  return (
    <div className="space-y-3">
      {board.total > orders.length && (
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Showing the newest {orders.length} of{" "}
          {board.total.toLocaleString("en-US")} open orders. The rest are in the
          order list.
        </p>
      )}
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:overflow-x-auto md:pb-3">
        {open.map((stage) => {
          const here = orders.filter((order) => order.stage?.id === stage.id);
          return (
            <section
              key={stage.id}
              aria-label={stage.name}
              className="rounded-xl border glass-card p-3 md:min-w-64 md:flex-1"
            >
              <h2 className="flex items-center justify-between px-1 pb-3 text-sm font-semibold">
                {stage.name}
                <span className="tabular-nums text-slate-500 dark:text-slate-400">
                  {here.length}
                </span>
              </h2>
              {here.length === 0 ? (
                <p className="px-1 pb-1 text-sm text-slate-500 dark:text-slate-400">
                  No orders here.
                </p>
              ) : (
                <ul className="space-y-3">
                  {here.map((order) => (
                    <Ticket
                      key={order.id}
                      order={order}
                      next={
                        canMove
                          ? nextStage(stages, stage, order.fulfilment)
                          : undefined
                      }
                      canPay={canMove}
                      now={now}
                    />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Ticket({
  order,
  next,
  canPay,
  now,
}: {
  order: BoardOrder;
  next?: OrderStage;
  canPay: boolean;
  now: number;
}) {
  const { activeWorkspace } = useWorkspace();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);

  const move = async () => {
    if (!next) return;
    setBusy(true);
    const result = await setOrderStage(order.id, next.id);
    setBusy(false);
    if (result.error) toast.error(result.error);
    router.refresh();
  };

  return (
    <li className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link
            to={salesPath(`/dashboard/orders/${order.id}`)}
            className="block truncate text-sm font-semibold hover:underline"
          >
            {order.tableName ? `Table ${order.tableName}` : order.customerName}
          </Link>
          <p className="truncate text-xs text-slate-500 dark:text-slate-400">
            {order.tableName
              ? order.customerName
              : order.fulfilment && FULFILMENT_LABELS[order.fulfilment]}
          </p>
        </div>
        <time
          dateTime={order.createdAt}
          className="shrink-0 text-xs font-medium tabular-nums text-slate-600 dark:text-slate-300"
        >
          {waiting(order.createdAt, now)}
        </time>
      </div>
      <ul className="space-y-1 text-sm">
        {order.items.map((item) => (
          <li key={item.id} className="flex gap-2">
            <span className="font-semibold tabular-nums">{item.quantity}x</span>
            <span className="min-w-0 break-words">{item.name}</span>
          </li>
        ))}
      </ul>
      {order.note && (
        <p className="break-words rounded-md bg-amber-50 px-2 py-1.5 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          {order.note}
        </p>
      )}
      {order.rider && (
        <p
          className={`break-words text-xs font-medium ${
            order.rider.status === "failed"
              ? "text-amber-700 dark:text-amber-400"
              : "text-slate-600 dark:text-slate-300"
          }`}
        >
          {riderText(order.rider)}
        </p>
      )}
      {canPay && order.balance.dueBdt > 0 ? (
        <button
          type="button"
          onClick={() => setPaying(true)}
          className="flex w-full items-center justify-between gap-2 rounded-md text-xs font-medium text-amber-700 hover:underline dark:text-amber-400"
        >
          <span className="tabular-nums">{balanceText(order.balance)}</span>
          <span>Receive payment</span>
        </button>
      ) : (
        <BalanceLabel balance={order.balance} />
      )}
      {paying && (
        <PaymentDialog
          target={{
            orderId: order.id,
            kind: "payment",
            balance: order.balance,
          }}
          name={
            order.tableName ? `Table ${order.tableName}` : order.customerName
          }
          onClose={() => setPaying(false)}
        />
      )}
      <div className="flex gap-2">
        {next && (
          <Button
            size="sm"
            className="min-w-0 flex-1"
            onClick={move}
            disabled={busy}
          >
            {busy ? <Loader2 className="animate-spin" /> : <ArrowRight />}
            <span className="truncate">{next.name}</span>
          </Button>
        )}
        {order.contactId && activeWorkspace && (
          <Button size="sm" variant="outline" asChild>
            <Link
              to={workspacePath(activeWorkspace.id, "chat", order.contactId)}
              aria-label={`Open chat with ${order.customerName}`}
            >
              <MessageCircle />
            </Link>
          </Button>
        )}
      </div>
    </li>
  );
}
