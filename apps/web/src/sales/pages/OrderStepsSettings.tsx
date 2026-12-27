import type { OrderStage, OrderStageInput } from "@converra/shared";
import { ArrowDown, ArrowUp, Loader2, Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { saveOrderStages } from "../api";
import { useRouter } from "../compat/navigation";
import { useSales, WhenLoaded } from "./SalesLayout";

const MEANING = {
  PENDING: "Still open",
  COMPLETED: "Delivered",
  CANCELLED: "Cancelled",
};
const muted = "text-slate-500 dark:text-slate-400";

export function OrderStepsSettings() {
  // Not refetched while the list is being edited.
  const stages = useSales<OrderStage[]>("getOrderStages", [], {
    refetchOnWindowFocus: false,
  });
  return (
    <WhenLoaded queries={{ stages }}>
      {(data) => (
        <Steps key={JSON.stringify(data.stages)} stages={data.stages} />
      )}
    </WhenLoaded>
  );
}

type Row = OrderStageInput & { key: string };

function Steps({ stages }: { stages: OrderStage[] }) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>(() =>
    stages.map((stage) => ({ ...stage, key: stage.id })),
  );
  const [busy, setBusy] = useState(false);
  const edit = (key: string, change: Partial<Row>) =>
    setRows(rows.map((row) => (row.key === key ? { ...row, ...change } : row)));
  const move = (index: number, by: number) => {
    const next = [...rows];
    next.splice(index + by, 0, ...next.splice(index, 1));
    setRows(next);
  };

  const save = async () => {
    setBusy(true);
    const result = await saveOrderStages(
      rows.map(({ key: _, ...row }) => ({ ...row, name: row.name.trim() })),
    );
    setBusy(false);
    if (result.error) toast.error(result.error);
    else {
      toast.success("Order steps saved.");
      router.refresh();
    }
  };

  return (
    <div className="space-y-4 rounded-xl border glass-card p-5">
      <p className={`max-w-prose text-sm ${muted}`}>
        The steps an order goes through, in your own words. New orders start at
        the first step that is still open. Orders at a step you remove go to the
        first step with the same meaning. Pickup and table orders skip the steps
        marked “Deliveries only”.
      </p>
      <ul className="space-y-2">
        {rows.map((row, index) => (
          <li key={row.key} className="flex flex-wrap items-center gap-2">
            <Input
              className="h-10 min-w-40 flex-1"
              value={row.name}
              maxLength={40}
              placeholder="Step name"
              aria-label={`Name of step ${index + 1}`}
              onChange={(event) => edit(row.key, { name: event.target.value })}
            />
            <Select
              value={row.status}
              // Orders already at a saved step rely on what it means.
              disabled={row.id !== undefined}
              onValueChange={(status) =>
                edit(row.key, { status: status as Row["status"] })
              }
            >
              <SelectTrigger
                className="w-36"
                aria-label={`Meaning of step ${index + 1}`}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(MEANING).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <label className="flex h-10 w-36 items-center gap-2 text-sm">
              {row.status === "PENDING" && (
                <>
                  <Checkbox
                    className="border-slate-400 dark:border-slate-500"
                    checked={row.deliveryOnly ?? false}
                    onCheckedChange={(checked) =>
                      edit(row.key, { deliveryOnly: checked === true })
                    }
                  />
                  Deliveries only
                </>
              )}
            </label>
            <div className="flex">
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Move ${row.name || "step"} up`}
                disabled={index === 0}
                onClick={() => move(index, -1)}
              >
                <ArrowUp />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Move ${row.name || "step"} down`}
                disabled={index === rows.length - 1}
                onClick={() => move(index, 1)}
              >
                <ArrowDown />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Remove ${row.name || "step"}`}
                onClick={() => setRows(rows.filter((r) => r.key !== row.key))}
              >
                <X />
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          onClick={() =>
            setRows([
              ...rows,
              { key: crypto.randomUUID(), name: "", status: "PENDING" },
            ])
          }
        >
          <Plus /> Add step
        </Button>
        <Button onClick={save} disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} Save steps
        </Button>
      </div>
    </div>
  );
}
