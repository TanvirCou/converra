import type { DeliveryStop, Fulfilment, OrderCourier, OrderRider } from "@converra/shared";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useDeliveries } from "../../pages/SalesLayout";
import { DeliveryResult } from "./DeliveryResult";
import { RiderSelect, riderText } from "./RiderSelect";

/** Who delivers this order. Hidden while there is nothing to say or choose. */
export function OrderRiderPanel({
  order,
  canAssign,
}: {
  order: {
    id: string;
    status: string;
    fulfilment: Fulfilment | null;
    courier: OrderCourier | null;
    rider: OrderRider | null;
  };
  canAssign: boolean;
}) {
  const [finishing, setFinishing] = useState<DeliveryStop | null>(null);
  const open =
    canAssign &&
    order.status === "PENDING" &&
    (order.fulfilment === null || order.fulfilment === "delivery") &&
    !order.courier;
  const { data } = useDeliveries(open);
  const riders = data?.riders ?? [];
  const choose = open && (riders.some((r) => r.isActive) || order.rider);
  if (!order.rider && !choose) return null;
  const stop = data?.orders.find(({ id }) => id === order.id);
  return (
    <section className="glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-5">
      <div className="min-w-0">
        <h2 className="text-lg font-bold">Rider</h2>
        <p className="break-words text-sm text-slate-500 dark:text-slate-400">
          {order.rider ? riderText(order.rider) : "Nobody has this order yet."}
        </p>
      </div>
      {choose && (
        <div className="flex flex-wrap items-center gap-2">
          <RiderSelect
            orderId={order.id}
            rider={order.rider}
            riders={riders}
            label="Rider for this order"
          />
          {stop?.rider && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setFinishing(stop)}
            >
              Record result
            </Button>
          )}
        </div>
      )}
      {finishing && (
        <DeliveryResult stop={finishing} onClose={() => setFinishing(null)} />
      )}
    </section>
  );
}
