import type { OrderBalance } from "@converra/shared";
import { Loader2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatBdt } from "@/lib/api/billing";
import { receiveCustomerPayment, recordPayment } from "@/sales/api";
import { useRouter } from "@/sales/compat/navigation";
import { type PaymentDraft, PaymentFields } from "./PaymentFields";

export type PaymentTarget =
  | { orderId: string; kind: "payment" | "refund"; balance: OrderBalance }
  /** Spread over everything this customer owes. */
  | { businessId: string; dueBdt: number };

/** Mount it to open it, so every payment starts from an empty form. */
export function PaymentDialog({
  target,
  name,
  onClose,
}: {
  target: PaymentTarget;
  /** The order or the customer it is for. */
  name: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const refund = "kind" in target && target.kind === "refund";
  const most =
    "businessId" in target
      ? target.dueBdt
      : refund
        ? target.balance.paidBdt
        : target.balance.dueBdt;
  const suggested =
    refund && "balance" in target ? target.balance.refundBdt || most : most;
  // Sent with every try, so a lost answer cannot record the money twice.
  const [id] = useState(() => crypto.randomUUID());
  const [draft, setDraft] = useState<PaymentDraft>({
    amount: String(suggested),
    method: "cash",
    reference: "",
  });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const amountBdt = Number(draft.amount);
    if (!(amountBdt > 0)) {
      setProblem("Enter an amount.");
      return;
    }
    const payment = {
      id,
      amountBdt,
      method: draft.method,
      reference:
        draft.method === "cash"
          ? undefined
          : draft.reference.trim() || undefined,
      note: note.trim() || undefined,
    };
    setBusy(true);
    const result =
      "businessId" in target
        ? await receiveCustomerPayment(target.businessId, payment)
        : await recordPayment({
            ...payment,
            orderId: target.orderId,
            kind: target.kind,
          });
    setBusy(false);
    if (result.error) {
      setProblem(result.error);
      return;
    }
    toast.success(
      `${formatBdt(amountBdt)} ${refund ? "refunded" : "received"}.`,
    );
    router.refresh();
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {refund ? "Refund money" : "Receive payment"}
          </DialogTitle>
          <DialogDescription>
            {refund
              ? `${name}. ${formatBdt(most)} was paid.`
              : `${name}. ${formatBdt(most)} is due.`}
            {"businessId" in target && " The oldest orders are paid first."}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={submit}
          onChange={() => setProblem(null)}
          noValidate
          className="space-y-4"
        >
          <PaymentFields
            value={draft}
            onChange={setDraft}
            amountLabel="Amount (৳)"
            fullAmount={most}
            courier={!refund}
          />
          <label className="block text-sm font-medium">
            Note (optional)
            <Input
              className="mt-1"
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          {problem && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {problem}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              {refund ? "Record refund" : "Record payment"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
