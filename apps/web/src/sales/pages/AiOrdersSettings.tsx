import type { SalesSettings } from "@converra/shared";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { saveSalesSettings } from "../api";
import { useRouter } from "../compat/navigation";
import { useSales, WhenLoaded } from "./SalesLayout";

export function AiOrdersSettings() {
  const settings = useSales<SalesSettings>("getSalesSettings");
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const save = async (
    change: { aiOrders: boolean } | { aiPictures: boolean },
    message: string,
  ) => {
    setBusy(true);
    const result = await saveSalesSettings(change);
    setBusy(false);
    if (result.error) toast.error(result.error);
    else {
      toast.success(message);
      router.refresh();
    }
  };
  return (
    <WhenLoaded queries={{ settings }}>
      {({ settings: { aiOrders, aiPictures } }) => (
        <div className="glass-card space-y-5 rounded-xl border p-5 text-sm">
          <Choice
            title="Let the AI take orders from your product list"
            checked={aiOrders}
            disabled={busy}
            onChange={(on) =>
              save(
                { aiOrders: on },
                on
                  ? "The AI now takes orders in chats."
                  : "The AI no longer takes orders.",
              )
            }
          >
            It tells customers your prices and writes their order down. A member
            approves it under AI orders before it becomes an order. The AI
            answers only where AI replies are on.
          </Choice>
          <Choice
            title="Let the AI send product pictures"
            checked={aiOrders && aiPictures}
            disabled={busy || !aiOrders}
            onChange={(on) =>
              save(
                { aiPictures: on },
                on
                  ? "The AI now sends product pictures."
                  : "The AI no longer sends pictures.",
              )
            }
          >
            When a customer asks to see a product, the AI sends its picture with
            the name and price, up to 3 at a time. Nobody checks the picture
            before it goes out.
            {!aiOrders && " It needs the choice above to be on."}
          </Choice>
        </div>
      )}
    </WhenLoaded>
  );
}

function Choice({
  title,
  checked,
  disabled,
  onChange,
  children,
}: {
  title: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex items-start gap-3">
      <Checkbox
        className="mt-0.5 border-slate-400 dark:border-slate-500"
        checked={checked}
        disabled={disabled}
        onCheckedChange={(on) => onChange(on === true)}
      />
      <span>
        <span className="font-medium">{title}</span>
        <span className="mt-1 block max-w-prose text-slate-500 dark:text-slate-400">
          {children}
        </span>
      </span>
    </label>
  );
}
