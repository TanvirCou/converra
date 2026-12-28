import type { OrderStage } from "@converra/shared";
import { useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { setOrderStage } from "@/sales/api";
import { useRouter } from "@/sales/compat/navigation";
import { useToast } from "@/sales/compat/toast";
import { useSales } from "@/sales/pages/SalesLayout";

export interface StagedOrder {
  id: string;
  status: string;
  stage?: OrderStage | null;
}

// Set by a courier or an import; they have no step of the workspace's own.
const OTHER_STATUS: Record<string, string> = {
  PENDING: "Pending",
  COMPLETED: "Delivered",
  CANCELLED: "Cancelled",
  RETURNED: "Returned",
  PARTIAL: "Partly delivered",
};

export const stageLabel = (order: Omit<StagedOrder, "id">) =>
  order.stage?.name ?? OTHER_STATUS[order.status] ?? "Unknown";

export const useOrderStages = () =>
  useSales<OrderStage[]>("getOrderStages", [], { staleTime: 60_000 });

const tone = (status: string) =>
  status === "COMPLETED"
    ? {
        dot: "bg-brand-500",
        badge:
          "bg-brand-50 dark:bg-brand-500/10 text-brand-700 dark:text-brand-400 border-brand-200 dark:border-brand-500/20",
      }
    : status === "CANCELLED"
      ? {
          dot: "bg-rose-500",
          badge:
            "bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-500/20",
        }
      : {
          dot: "bg-amber-500",
          badge:
            "bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/20",
        };

const Dot = ({ status }: { status: string }) => (
  <span
    aria-hidden="true"
    className={cn("h-2 w-2 shrink-0 rounded-full", tone(status).dot)}
  />
);

/** The step an order is at. */
export function OrderStageBadge({ order }: { order: Omit<StagedOrder, "id"> }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium",
        tone(order.status).badge,
      )}
    >
      <Dot status={order.status} />
      {stageLabel(order)}
    </span>
  );
}

/** The same step as a menu that moves the order, for members who may. */
export function OrderStageSelect({
  order,
  canUpdate,
  canCancel,
}: {
  order: StagedOrder;
  canUpdate: boolean;
  canCancel: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const { data: stages } = useOrderStages();
  const [saving, setSaving] = useState<string | null>(null);
  if (!canUpdate || !stages) return <OrderStageBadge order={order} />;

  const move = async (stageId: string) => {
    setSaving(stageId);
    const result = await setOrderStage(order.id, stageId);
    setSaving(null);
    if (result.error) toast.error(result.error);
    else {
      toast.success(`Order moved to ${result.stageName}.`);
      router.refresh();
    }
  };

  return (
    <Select
      value={saving ?? order.stage?.id ?? ""}
      onValueChange={(stageId) => void move(stageId)}
      disabled={saving !== null}
    >
      <SelectTrigger
        className="h-8 w-36 text-xs"
        aria-label={`Order step, now ${stageLabel(order)}`}
      >
        <SelectValue placeholder={stageLabel(order)} />
      </SelectTrigger>
      <SelectContent>
        {stages.map((stage) => (
          <SelectItem
            key={stage.id}
            value={stage.id}
            disabled={stage.status === "CANCELLED" && !canCancel}
          >
            <span className="flex items-center gap-2">
              <Dot status={stage.status} />
              {stage.name}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
