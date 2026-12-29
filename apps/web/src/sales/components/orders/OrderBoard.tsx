import {
  type BoardOrder,
  byDue,
  FULFILMENT_LABELS,
  type Fulfilment,
  isForLater,
  type OrderBoard as OrderBoardData,
  type OrderStage,
} from "@converra/shared";
import {
  type Announcements,
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Loader2, MessageCircle } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/contexts/workspace-context";
import { cn } from "@/lib/utils";
import { workspacePath } from "@/lib/workspace-routes";
import { setOrderStage } from "@/sales/api";
import { salesPath } from "@/sales/compat/paths";
import { BalanceLabel, balanceText } from "../payments/BalanceLabel";
import { PaymentDialog } from "../payments/PaymentDialog";
import { NeededAt } from "./NeededAt";
import { riderText } from "./RiderSelect";

/** Steps for deliveries do not apply to an order eaten here or picked up. */
export const stageApplies = (
  stage: OrderStage,
  fulfilment: Fulfilment | null,
): boolean =>
  !stage.deliveryOnly || fulfilment === null || fulfilment === "delivery";

/** The step after this one, skipping any that do not apply to this order. */
export function nextStage(
  stages: OrderStage[],
  current: OrderStage | null,
  fulfilment: Fulfilment | null,
): OrderStage | undefined {
  const index = stages.findIndex((stage) => stage.id === current?.id);
  return stages
    .slice(index + 1)
    .find(
      (stage) =>
        stage.status !== "CANCELLED" && stageApplies(stage, fulfilment),
    );
}

const orderName = (order: BoardOrder) =>
  order.tableName ? `Table ${order.tableName}` : order.customerName;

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
  canTakePayment,
}: {
  board: OrderBoardData;
  stages: OrderStage[];
  canMove: boolean;
  canTakePayment: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const queryClient = useQueryClient();
  // Where orders were just put, shown at once while the server saves it.
  const [moves, setMoves] = useState<Record<string, string>>({});
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const sensors = useSensors(
    // A few pixels first, so the links and buttons on a ticket still work.
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    // Touch: hold, then drag. A quick swipe still scrolls the page.
    useSensor(TouchSensor, {
      activationConstraint: { delay: 220, tolerance: 8 },
    }),
  );

  const open = stages.filter((stage) => stage.status === "PENDING");
  const finished = stages.filter((stage) => stage.status === "COMPLETED");
  // The finish boxes float above the columns, so they win where both are hit.
  const underPointer: CollisionDetection = (args) => {
    const hits = pointerWithin(args);
    const finish = hits.filter((hit) =>
      finished.some((stage) => stage.id === hit.id),
    );
    return finish.length > 0 ? finish : hits;
  };
  const stageOf = (order: BoardOrder) =>
    stages.find((stage) => stage.id === moves[order.id]) ?? order.stage;
  const orders = [...board.orders].sort(byDue);
  // Nobody has started on these, and they are for another day.
  const later = orders.filter(
    (order) =>
      order.neededAt !== null &&
      isForLater(order.neededAt, now) &&
      stageOf(order)?.id === open[0]?.id,
  );
  const dragged = orders.find((order) => order.id === draggedId);
  const nameOf = (id: unknown) => {
    const order = orders.find((entry) => entry.id === id);
    return order ? orderName(order) : "Order";
  };
  const stageName = (id: unknown) =>
    stages.find((stage) => stage.id === id)?.name;

  const move = async (orderId: string, stage: OrderStage) => {
    setMoves((current) => ({ ...current, [orderId]: stage.id }));
    const result = await setOrderStage(orderId, stage.id);
    if (result.error) toast.error(result.error);
    // Wait for the fresh board: letting go sooner would show the old column.
    await queryClient.invalidateQueries({ queryKey: ["sales"] });
    setMoves(({ [orderId]: _, ...rest }) => rest);
    return !result.error;
  };

  const drop = async ({ active, over }: DragEndEvent) => {
    setDraggedId(null);
    const order = orders.find((entry) => entry.id === active.id);
    const target = stages.find((stage) => stage.id === over?.id);
    const from = order && stageOf(order);
    if (!order || !target || target.id === from?.id) return;
    if (!stageApplies(target, order.fulfilment)) return;
    if (!(await move(order.id, target))) return;
    toast.success(`${orderName(order)} moved to ${target.name}.`, {
      action: from && {
        label: "Undo",
        onClick: () => void move(order.id, from),
      },
    });
  };

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${nameOf(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over ? `${nameOf(active.id)} is over ${stageName(over.id)}.` : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? `${nameOf(active.id)} was dropped on ${stageName(over.id)}.`
        : `${nameOf(active.id)} was put back.`,
    onDragCancel: ({ active }) => `${nameOf(active.id)} was put back.`,
  };

  const ticket = (order: BoardOrder) => (
    <Ticket
      key={order.id}
      order={order}
      next={
        canMove
          ? nextStage(stages, stageOf(order), order.fulfilment)
          : undefined
      }
      onMove={(next) => void move(order.id, next)}
      busy={order.id in moves}
      canMove={canMove}
      canTakePayment={canTakePayment}
      now={now}
    />
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={underPointer}
      accessibility={{ announcements }}
      onDragStart={({ active }) => setDraggedId(String(active.id))}
      onDragCancel={() => setDraggedId(null)}
      onDragEnd={(event) => void drop(event)}
    >
      <div className="space-y-3">
        {board.total > orders.length && (
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Showing {orders.length} of {board.total.toLocaleString("en-US")}{" "}
            open orders, those due first. The rest are in the order list.
          </p>
        )}
        <div className="flex flex-col gap-4 md:flex-row md:items-stretch md:overflow-x-auto md:pb-3">
          {open.map((stage) => {
            const here = orders.filter(
              (order) =>
                stageOf(order)?.id === stage.id && !later.includes(order),
            );
            return (
              <Column
                key={stage.id}
                stage={stage}
                count={here.length}
                dragged={dragged}
              >
                {here.length === 0 ? (
                  <p className="px-1 pb-1 text-sm text-slate-500 dark:text-slate-400">
                    No orders here.
                  </p>
                ) : (
                  <ul className="space-y-3">{here.map(ticket)}</ul>
                )}
              </Column>
            );
          })}
        </div>
        {later.length > 0 && (
          <section
            aria-label="Later"
            className="space-y-3 rounded-xl border glass-card p-3"
          >
            <div className="px-1">
              <h2 className="flex items-center justify-between text-sm font-semibold">
                Later
                <span className="tabular-nums text-slate-500 dark:text-slate-400">
                  {later.length}
                </span>
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                For another day. They move up to {open[0]?.name} by themselves
                on that day.
              </p>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {later.map(ticket)}
            </ul>
          </section>
        )}
      </div>
      {createPortal(
        <>
          {dragged && finished.length > 0 && (
            <div className="fixed inset-x-0 bottom-0 z-40 flex justify-center gap-3 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
              {finished.map((stage) => (
                <FinishZone key={stage.id} stage={stage} />
              ))}
            </div>
          )}
          <DragOverlay dropAnimation={null}>
            {dragged && (
              <div
                className={cn(
                  TICKET,
                  "rotate-2 cursor-grabbing shadow-xl motion-reduce:rotate-0",
                )}
              >
                <TicketDetails order={dragged} now={now} />
              </div>
            )}
          </DragOverlay>
        </>,
        document.body,
      )}
    </DndContext>
  );
}

/** One open step: orders can be dropped anywhere on it. */
function Column({
  stage,
  count,
  dragged,
  children,
}: {
  stage: OrderStage;
  count: number;
  dragged?: BoardOrder;
  children: ReactNode;
}) {
  const refused = dragged && !stageApplies(stage, dragged.fulfilment);
  const { setNodeRef, isOver } = useDroppable({
    id: stage.id,
    disabled: refused,
  });
  return (
    <section
      ref={setNodeRef}
      aria-label={stage.name}
      className={cn(
        "rounded-xl border glass-card p-3 transition-shadow md:min-w-64 md:flex-1",
        isOver && "ring-2 ring-inset ring-brand-500",
        refused && "opacity-50",
      )}
    >
      <h2 className="flex items-center justify-between px-1 pb-3 text-sm font-semibold">
        {stage.name}
        <span className="tabular-nums text-slate-500 dark:text-slate-400">
          {count}
        </span>
      </h2>
      {refused && (
        <p className="px-1 pb-3 text-sm">For delivery orders only.</p>
      )}
      {children}
    </section>
  );
}

/** Finished steps have no column, so they appear while an order is dragged. */
function FinishZone({ stage }: { stage: OrderStage }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "flex min-h-16 w-full max-w-md items-center justify-center rounded-xl border-2 border-dashed border-brand-500 bg-white px-4 text-center text-sm font-semibold shadow-lg dark:bg-slate-900",
        isOver && "border-solid bg-brand-700 text-white dark:bg-brand-700",
      )}
    >
      Drop here: {stage.name}
    </div>
  );
}

const TICKET =
  "space-y-2 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900";

/** What a ticket says; the copy under the pointer shows only this. */
function TicketDetails({ order, now }: { order: BoardOrder; now: number }) {
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link
            to={salesPath(`/dashboard/orders/${order.id}`)}
            draggable={false}
            className="block truncate text-sm font-semibold hover:underline"
          >
            {orderName(order)}
          </Link>
          <p className="truncate text-xs text-slate-500 dark:text-slate-400">
            {order.tableName
              ? order.customerName
              : order.fulfilment && FULFILMENT_LABELS[order.fulfilment]}
          </p>
        </div>
        {!order.neededAt && (
          <time
            dateTime={order.createdAt}
            className="shrink-0 text-xs font-medium tabular-nums text-slate-600 dark:text-slate-300"
          >
            {waiting(order.createdAt, now)}
          </time>
        )}
      </div>
      <NeededAt neededAt={order.neededAt} now={now} />
      <ul className="space-y-1 text-sm">
        {order.items.map((item) => (
          <li key={item.id} className="flex gap-2">
            <span className="font-semibold tabular-nums">{item.quantity}x</span>
            <span className="min-w-0 break-words">
              {item.name}
              {item.note && (
                <span className="block font-medium text-amber-800 dark:text-amber-300">
                  {item.note}
                </span>
              )}
            </span>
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
    </>
  );
}

function Ticket({
  order,
  next,
  onMove,
  busy,
  canMove,
  canTakePayment,
  now,
}: {
  order: BoardOrder;
  next?: OrderStage;
  onMove: (stage: OrderStage) => void;
  busy: boolean;
  canMove: boolean;
  canTakePayment: boolean;
  now: number;
}) {
  const { activeWorkspace } = useWorkspace();
  const [paying, setPaying] = useState(false);
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: order.id,
    // The payment form's own clicks and swipes also reach the ticket.
    disabled: !canMove || busy || paying,
  });

  return (
    <li
      ref={setNodeRef}
      {...listeners}
      className={cn(
        TICKET,
        canMove && "cursor-grab select-none [-webkit-touch-callout:none]",
        isDragging && "opacity-40",
      )}
    >
      <TicketDetails order={order} now={now} />
      {canTakePayment && order.balance.dueBdt > 0 ? (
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
          name={orderName(order)}
          onClose={() => setPaying(false)}
        />
      )}
      <div className="flex gap-2">
        {next && (
          <Button
            size="sm"
            className="min-w-0 flex-1"
            onClick={() => onMove(next)}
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
              draggable={false}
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
