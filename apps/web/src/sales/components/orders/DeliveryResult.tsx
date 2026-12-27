import type { DeliveryStop } from "@converra/shared";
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
import { updateDelivery } from "@/sales/api";
import { useRouter } from "@/sales/compat/navigation";

/** For a rider without a phone: a member records what they said. */
export function DeliveryResult({
  stop,
  onClose,
}: {
  stop: DeliveryStop;
  onClose: () => void;
}) {
  const router = useRouter();
  const [cash, setCash] = useState(String(stop.collectBdt ?? 0));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const save = async (input: Parameters<typeof updateDelivery>[1]) => {
    setBusy(true);
    const result = await updateDelivery(stop.id, input);
    setBusy(false);
    if (result.error) {
      setProblem(result.error);
      return;
    }
    toast.success(
      input.step === "deliver" ? "Order delivered." : "Saved as not delivered.",
    );
    router.refresh();
    onClose();
  };
  const deliver = (event: FormEvent) => {
    event.preventDefault();
    const cashBdt = Number(cash || 0);
    if (!(cashBdt >= 0)) setProblem("Enter an amount.");
    else void save({ step: "deliver", cashBdt });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>How did it go?</DialogTitle>
          <DialogDescription>
            {stop.orderNumber} for {stop.customerName}, with {stop.rider?.name}.
            {stop.collectBdt !== null &&
              ` ${formatBdt(stop.collectBdt)} is due.`}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={deliver}
          onChange={() => setProblem(null)}
          noValidate
          className="space-y-2"
        >
          <label className="block text-sm font-medium">
            Cash the rider collected (৳)
            <Input
              className="mt-1"
              inputMode="decimal"
              value={cash}
              onChange={(event) => setCash(event.target.value)}
            />
          </label>
          <Button type="submit" disabled={busy}>
            Delivered
          </Button>
        </form>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save({ step: "fail", reason: reason.trim() || undefined });
          }}
          className="space-y-2 border-t border-slate-200 pt-4 dark:border-slate-800"
        >
          <label className="block text-sm font-medium">
            Or why it was not delivered
            <Input
              className="mt-1"
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <Button type="submit" variant="outline" disabled={busy}>
            Not delivered
          </Button>
        </form>
        {problem && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {problem}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
