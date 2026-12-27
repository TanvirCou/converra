import type { Deliveries, OrderRider } from "@converra/shared";
import { RIDER_STATUS_LABELS } from "@converra/shared";
import { useState } from "react";
import { toast } from "sonner";
import { assignRider } from "@/sales/api";
import { useRouter } from "@/sales/compat/navigation";

/** Give an order to a rider, change the rider, or take it back. */
export function RiderSelect({
  orderId,
  rider,
  riders,
  label,
}: {
  orderId: string;
  rider: OrderRider | null;
  riders: Deliveries["riders"];
  label: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const failed = rider?.status === "failed";
  const change = async (riderId: string) => {
    setBusy(true);
    const result = await assignRider(orderId, riderId || undefined);
    setBusy(false);
    if (result.error) toast.error(result.error);
    router.refresh();
  };
  return (
    <select
      aria-label={label}
      // After a failed try the order needs a choice again, also the same rider.
      value={failed ? "" : (rider?.id ?? "")}
      disabled={busy}
      onChange={(event) => change(event.target.value)}
      className="h-9 min-w-36 max-w-full rounded-md border border-slate-300 bg-white px-2 text-sm dark:border-slate-700 dark:bg-slate-900"
    >
      <option value="">{failed ? "Send again with" : "No rider"}</option>
      {riders
        .filter((option) => option.isActive || option.id === rider?.id)
        .map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
    </select>
  );
}

export const riderText = (rider: OrderRider) =>
  `${rider.name}: ${RIDER_STATUS_LABELS[rider.status].toLowerCase()}${
    rider.note ? ` (${rider.note})` : ""
  }`;
