import {
  courierStatusLabel,
  type Fulfilment,
  type OrderBalance,
  type OrderCourier,
  type OrderRider,
} from "@converra/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { formatBdt } from "@/lib/api/billing";
import { releaseCourier } from "@/sales/api";
import { useRouter } from "@/sales/compat/navigation";
import { useCourierReady } from "../../pages/SalesLayout";
import { CourierButton, CourierDialog, type Parcel } from "./CourierBooking";

interface CourierOrder {
  id: string;
  status: string;
  fulfilment: Fulfilment | null;
  business: { name: string; phoneRaw: string | null; address: string | null };
  deliveryPhone: string | null;
  deliveryAddress: string | null;
  note: string | null;
  neededAt: string | null;
  totalBdt: number | null;
  balance: OrderBalance;
  rider: OrderRider | null;
  courier: OrderCourier | null;
}

/** The order's parcel, or the way to send one. */
export function OrderCourierPanel({
  order,
  canSend,
}: {
  order: CourierOrder;
  canSend: boolean;
}) {
  const { courier } = order;
  const isWithRider =
    order.rider?.status === "assigned" || order.rider?.status === "on_way";
  const isOpen =
    canSend &&
    order.status === "PENDING" &&
    (order.fulfilment === null || order.fulfilment === "delivery") &&
    !isWithRider;
  const ready = useCourierReady(isOpen);
  const [editing, setEditing] = useState(false);
  if (!courier && !(isOpen && ready)) return null;

  const isTracked = order.balance.state !== "none" && order.totalBdt !== null;
  const parcel: Parcel = {
    id: order.id,
    customerName: order.business.name,
    phone: order.deliveryPhone ?? order.business.phoneRaw,
    address: order.deliveryAddress ?? order.business.address,
    note: order.note,
    neededAt: order.neededAt,
    collectBdt: isTracked ? order.balance.dueBdt : null,
  };
  return (
    <section className="glass-card flex flex-wrap items-start justify-between gap-4 rounded-2xl border p-5">
      <div className="min-w-0 flex-1 basis-64 space-y-1 text-sm">
        <h2 className="text-lg font-bold">Courier</h2>
        {courier ? (
          <Booked order={order} courier={courier} />
        ) : (
          <Preview {...parcel} />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {isOpen && ready && courier?.state !== "booked" && (
          <>
            {courier?.state !== "sending" && (
              <CourierButton order={parcel} isRetry={Boolean(courier)} />
            )}
            {!courier && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setEditing(true)}
              >
                Change details
              </Button>
            )}
          </>
        )}
        {courier &&
          courier.state !== "sending" &&
          canSend &&
          (order.status === "PENDING" || order.status === "CANCELLED") && (
            <TakeBack orderId={order.id} />
          )}
      </div>
      {editing && (
        <CourierDialog order={parcel} onClose={() => setEditing(false)} />
      )}
    </section>
  );
}

const muted = "text-slate-500 dark:text-slate-400";
const warning = "font-medium text-amber-700 dark:text-amber-400";

function Preview({ phone, address, collectBdt }: Parcel) {
  return (
    <>
      <p className={`break-words ${muted}`}>
        {[address ?? "No address", phone ?? "no phone number"].join(", ")}
      </p>
      <p className="font-medium">
        {collectBdt === null
          ? "Enter how much Steadfast should collect."
          : collectBdt > 0
            ? `Steadfast collects ${formatBdt(collectBdt)}.`
            : "Paid. Steadfast collects nothing."}
      </p>
    </>
  );
}

function Booked({
  order,
  courier,
}: {
  order: CourierOrder;
  courier: OrderCourier;
}) {
  if (courier.state === "sending") {
    return <p className={muted}>Being sent to Steadfast now.</p>;
  }
  if (courier.state === "unsure") {
    return (
      <p className={warning}>
        Steadfast did not answer. Check whether it has this parcel: it is never
        sent twice.
      </p>
    );
  }
  const facts = [
    ["Tracking code", courier.trackingCode],
    ["Parcel number", courier.consignmentId],
    [
      "Collects",
      courier.collectBdt === null ? null : formatBdt(courier.collectBdt),
    ],
  ].filter(([, value]) => value !== null);
  const isStopped = courier.status?.includes("cancel") ?? false;
  const { dueBdt } = order.balance;
  return (
    <>
      <p className="break-words">{courierStatusLabel(courier.status)}</p>
      {facts.length > 0 && (
        <dl className="flex flex-wrap gap-x-6 gap-y-1">
          {facts.map(([label, value]) => (
            <div key={label} className="flex gap-1.5">
              <dt className={muted}>{label}</dt>
              <dd className="break-all font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {order.status === "CANCELLED" && !isStopped && (
        <p className={warning}>
          Steadfast still has the parcel. Cancel it in the Steadfast portal too.
        </p>
      )}
      {order.status === "PENDING" &&
        order.balance.state !== "none" &&
        courier.collectBdt !== null &&
        courier.collectBdt !== dueBdt && (
          <p className={warning}>
            {formatBdt(dueBdt)} is due on this order now. Change the amount in
            the Steadfast portal if it should collect that.
          </p>
        )}
    </>
  );
}

function TakeBack({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
        Take back from courier
      </Button>
      <ConfirmationDialog
        open={asking}
        onOpenChange={setAsking}
        title="Is the parcel cancelled at Steadfast?"
        description="Cancel it in the Steadfast portal first: Converra cannot do that for you. The order can then go with a rider or be sent again."
        confirmText="Yes, take it back"
        isLoading={busy}
        onConfirm={async () => {
          setBusy(true);
          const result = await releaseCourier(orderId);
          setBusy(false);
          setAsking(false);
          if (result.error) toast.error(result.error);
          router.refresh();
        }}
      />
    </>
  );
}
