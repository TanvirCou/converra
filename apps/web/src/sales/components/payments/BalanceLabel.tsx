import type { OrderBalance } from "@converra/shared";
import { formatBdt } from "@/lib/api/billing";
import { cn } from "@/lib/utils";

const TONES: Record<OrderBalance["state"], string> = {
  none: "",
  unpaid: "text-amber-700 dark:text-amber-400",
  partial: "text-amber-700 dark:text-amber-400",
  paid: "text-brand-700 dark:text-brand-400",
  refund: "text-rose-700 dark:text-rose-400",
};

export function balanceText(balance: OrderBalance): string | null {
  if (balance.state === "none") return null;
  if (balance.state === "paid") return "Paid";
  return balance.state === "refund"
    ? `Refund ${formatBdt(balance.refundBdt)}`
    : `Due ${formatBdt(balance.dueBdt)}`;
}

/** "Paid", "Due ৳300" or "Refund ৳50"; nothing when it is not known. */
export function BalanceLabel({
  balance,
  className,
}: {
  balance: OrderBalance;
  className?: string;
}) {
  const text = balanceText(balance);
  return text ? (
    <span
      className={cn(
        "block whitespace-nowrap font-sans text-xs font-medium tabular-nums",
        TONES[balance.state],
        className,
      )}
    >
      {text}
    </span>
  ) : null;
}
