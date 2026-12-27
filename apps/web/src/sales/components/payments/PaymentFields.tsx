import { PAYMENT_METHODS, type PaymentMethod } from "@converra/shared";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface PaymentDraft {
  amount: string;
  method: PaymentMethod;
  reference: string;
}

/** The amount, how it was paid, and the number that proves it. */
export function PaymentFields({
  value,
  onChange,
  amountLabel,
  fullAmount,
  courier = true,
}: {
  value: PaymentDraft;
  onChange: (value: PaymentDraft) => void;
  amountLabel: string;
  /** Offered as a button when the amount is something else. */
  fullAmount?: number;
  /** Whether a courier can have collected it already. */
  courier?: boolean;
}) {
  const set = (change: Partial<PaymentDraft>) =>
    onChange({ ...value, ...change });
  const methods = (Object.keys(PAYMENT_METHODS) as PaymentMethod[]).filter(
    (method) => courier || method !== "courier",
  );
  return (
    <div className="space-y-3">
      <label className="block text-sm font-medium">
        {amountLabel}
        <span className="mt-1 flex items-center gap-2">
          <Input
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            className="w-36 tabular-nums"
            value={value.amount}
            onChange={(event) => set({ amount: event.target.value })}
          />
          {fullAmount !== undefined &&
            fullAmount > 0 &&
            Number(value.amount) !== fullAmount && (
              <button
                type="button"
                className="text-sm text-brand-700 underline dark:text-brand-400"
                onClick={() => set({ amount: String(fullAmount) })}
              >
                All of it: ৳{fullAmount.toLocaleString("en-US")}
              </button>
            )}
        </span>
      </label>
      <div role="group" aria-label="Paid by" className="flex flex-wrap gap-2">
        {methods.map((method) => (
          <button
            key={method}
            type="button"
            aria-pressed={value.method === method}
            onClick={() => set({ method })}
            className={cn(
              "rounded-lg border px-3 py-1.5 text-sm font-medium",
              value.method === method
                ? "border-brand-600 bg-brand-50 text-brand-800 dark:border-brand-400 dark:bg-brand-500/20 dark:text-brand-200"
                : "border-gray-200 hover:border-brand-500 dark:border-dark-border",
            )}
          >
            {PAYMENT_METHODS[method]}
          </button>
        ))}
      </div>
      {value.method !== "cash" && (
        <label className="block text-sm font-medium">
          {value.method === "bkash" || value.method === "nagad"
            ? "Transaction ID (optional)"
            : "Reference (optional)"}
          <Input
            className="mt-1"
            autoComplete="off"
            maxLength={100}
            value={value.reference}
            onChange={(event) => set({ reference: event.target.value })}
          />
        </label>
      )}
    </div>
  );
}
