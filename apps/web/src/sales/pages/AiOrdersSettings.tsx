import type { SalesSettings } from "@converra/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { saveSalesSettings } from "../api";
import { useRouter } from "../compat/navigation";
import { useSales, WhenLoaded } from "./SalesLayout";

export function AiOrdersSettings() {
  const settings = useSales<SalesSettings>("getSalesSettings");
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const save = async (aiOrders: boolean) => {
    setBusy(true);
    const result = await saveSalesSettings({ aiOrders });
    setBusy(false);
    if (result.error) toast.error(result.error);
    else {
      toast.success(
        aiOrders
          ? "The AI now takes orders in chats."
          : "The AI no longer takes orders.",
      );
      router.refresh();
    }
  };
  return (
    <WhenLoaded queries={{ settings }}>
      {(data) => (
        <label className="glass-card flex items-start gap-3 rounded-xl border p-5 text-sm">
          <Checkbox
            className="mt-0.5 border-slate-400 dark:border-slate-500"
            checked={data.settings.aiOrders}
            disabled={busy}
            onCheckedChange={(checked) => save(checked === true)}
          />
          <span>
            <span className="font-medium">
              Let the AI take orders from your product list
            </span>
            <span className="mt-1 block max-w-prose text-slate-500 dark:text-slate-400">
              It tells customers your prices and writes their order down. A
              member approves it under AI orders before it becomes an order. The
              AI answers only where AI replies are on.
            </span>
          </span>
        </label>
      )}
    </WhenLoaded>
  );
}
