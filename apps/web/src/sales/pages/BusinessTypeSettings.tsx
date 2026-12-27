import {
  BUSINESS_TYPES,
  type BusinessType,
  type OrderStage,
  type SalesSettings,
} from "@converra/shared";
import { Loader2, Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { saveSalesSettings } from "../api";
import { hasSuggestedSteps } from "../business-type";
import { useRouter } from "../compat/navigation";
import { useSales, WhenLoaded } from "./SalesLayout";

const muted = "text-slate-500 dark:text-slate-400";
const card = "space-y-4 rounded-xl border glass-card p-5";
// Not refetched while someone is editing.
const EDITING = { refetchOnWindowFocus: false };

export function BusinessTypeSettings() {
  const settings = useSales<SalesSettings>("getSalesSettings", [], EDITING);
  const stages = useSales<OrderStage[]>("getOrderStages", [], EDITING);
  return (
    <WhenLoaded queries={{ settings, stages }}>
      {(data) => (
        <TypeForm
          key={`${data.settings.businessType}`}
          saved={data.settings.businessType}
          stages={data.stages}
        />
      )}
    </WhenLoaded>
  );
}

function TypeForm({
  saved,
  stages,
}: {
  saved: BusinessType | null;
  stages: OrderStage[];
}) {
  const router = useRouter();
  const [type, setType] = useState(saved);
  // Steps someone wrote themselves are only replaced when they ask for it.
  const [chosen, setWithSteps] = useState<boolean | null>(null);
  const withSteps = chosen ?? hasSuggestedSteps(stages);
  const [busy, setBusy] = useState(false);
  const steps = type ? BUSINESS_TYPES[type].steps : [];

  const save = async () => {
    if (!type) return;
    setBusy(true);
    const result = await saveSalesSettings({
      businessType: type,
      useSuggestedSteps: withSteps,
    });
    setBusy(false);
    if (result.error) toast.error(result.error);
    else {
      setWithSteps(null);
      toast.success(`Set up as ${BUSINESS_TYPES[type].label}.`);
      router.refresh();
    }
  };

  return (
    <div className={card}>
      <fieldset className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <legend className="sr-only">Business type</legend>
        {(Object.keys(BUSINESS_TYPES) as BusinessType[]).map((option) => (
          <label
            key={option}
            className={cn(
              "cursor-pointer rounded-lg border p-4 focus-within:ring-2 focus-within:ring-brand-500",
              option === type
                ? "border-brand-600 bg-brand-50 dark:border-brand-400 dark:bg-brand-500/10"
                : "border-slate-200 hover:border-brand-400 dark:border-slate-700",
            )}
          >
            <input
              type="radio"
              name="business-type"
              className="sr-only"
              checked={option === type}
              onChange={() => setType(option)}
            />
            <span className="block text-sm font-semibold">
              {BUSINESS_TYPES[option].label}
            </span>
            <span className={cn("mt-1 block text-sm", muted)}>
              {BUSINESS_TYPES[option].description}
            </span>
          </label>
        ))}
      </fieldset>
      {type && (
        <label className="flex items-start gap-2 text-sm">
          <Checkbox
            className="mt-0.5 border-slate-400 dark:border-slate-500"
            checked={withSteps}
            onCheckedChange={(checked) => setWithSteps(checked === true)}
          />
          <span>
            Use these order steps: {steps.map((step) => step.name).join(", ")}
            <span className={cn("block", muted)}>
              Orders at a step that is not in this list go to the first step
              with the same meaning.
            </span>
          </span>
        </label>
      )}
      <Button onClick={save} disabled={!type || busy}>
        {busy && <Loader2 className="animate-spin" />} Save business type
      </Button>
    </div>
  );
}

export function DeliveryFeesSettings() {
  const settings = useSales<SalesSettings>("getSalesSettings", [], EDITING);
  return (
    <WhenLoaded queries={{ settings }}>
      {(data) => (
        <Fees
          key={JSON.stringify(data.settings.deliveryFees)}
          saved={data.settings.deliveryFees}
        />
      )}
    </WhenLoaded>
  );
}

function Fees({ saved }: { saved: SalesSettings["deliveryFees"] }) {
  const router = useRouter();
  const [rows, setRows] = useState(() =>
    saved.map((fee) => ({
      key: fee.name,
      name: fee.name,
      price: String(fee.priceBdt),
    })),
  );
  const [busy, setBusy] = useState(false);
  const edit = (key: string, change: { name?: string; price?: string }) =>
    setRows(rows.map((row) => (row.key === key ? { ...row, ...change } : row)));

  const save = async () => {
    const bad = rows.find(
      (row) => row.price.trim() === "" || !(Number(row.price) >= 0),
    );
    if (bad) {
      toast.error(`Enter a charge for ${bad.name || "every area"}.`);
      return;
    }
    setBusy(true);
    const result = await saveSalesSettings({
      deliveryFees: rows.map((row) => ({
        name: row.name.trim(),
        priceBdt: Number(row.price),
      })),
    });
    setBusy(false);
    if (result.error) toast.error(result.error);
    else {
      toast.success("Delivery charges saved.");
      router.refresh();
    }
  };

  return (
    <div className={card}>
      <p className={cn("max-w-prose text-sm", muted)}>
        Charges you use often, such as inside and outside Dhaka. They appear as
        buttons when an order is taken in a chat.
      </p>
      {rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map((row, index) => (
            <li key={row.key} className="flex items-center gap-2">
              <Input
                className="h-10 min-w-0 flex-1 sm:max-w-sm"
                value={row.name}
                maxLength={60}
                placeholder="Area, e.g. Inside Dhaka"
                aria-label={`Delivery area ${index + 1}`}
                onChange={(event) =>
                  edit(row.key, { name: event.target.value })
                }
              />
              <span className="text-sm">৳</span>
              <Input
                className="h-10 w-24 text-right tabular-nums"
                value={row.price}
                inputMode="decimal"
                placeholder="0"
                aria-label={`Charge for ${row.name || `area ${index + 1}`}`}
                onChange={(event) =>
                  edit(row.key, { price: event.target.value })
                }
              />
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Remove ${row.name || "area"}`}
                onClick={() => setRows(rows.filter((r) => r.key !== row.key))}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={rows.length >= 12}
          onClick={() =>
            setRows([
              ...rows,
              { key: crypto.randomUUID(), name: "", price: "" },
            ])
          }
        >
          <Plus /> Add area
        </Button>
        <Button onClick={save} disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} Save charges
        </Button>
      </div>
    </div>
  );
}
