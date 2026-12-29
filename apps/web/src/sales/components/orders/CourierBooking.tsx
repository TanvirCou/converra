import { type CourierBookingInput, deliveryNote } from "@converra/shared";
import { Loader2, Truck } from "lucide-react";
import { type ComponentProps, type FormEvent, useState } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import { formatBdt } from "@/lib/api/billing";
import { bookCourier } from "@/sales/api";
import { useRouter } from "@/sales/compat/navigation";

/** What the courier is told, as the order has it. */
export interface Parcel {
  id: string;
  customerName: string;
  phone: string | null;
  address: string | null;
  note: string | null;
  neededAt: string | null;
  /** Null when nobody recorded what is due. */
  collectBdt: number | null;
}

const MAX_ADDRESS = 250;

/** Whether the order alone says everything, in a form the courier accepts. */
export function isComplete({ phone, address, collectBdt }: Parcel) {
  const length = address?.trim().length ?? 0;
  return (
    /^(00)?(88)?0?1\d{9}$/.test((phone ?? "").replace(/\D/g, "")) &&
    length > 0 &&
    length <= MAX_ADDRESS &&
    collectBdt !== null
  );
}

function useBooking(parcel: Parcel) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  /** Sends it, and returns what went wrong. */
  const book = async (input?: CourierBookingInput) => {
    setBusy(true);
    const result = await bookCourier(parcel.id, input);
    setBusy(false);
    router.refresh();
    if (result.error) return result.error;
    toast.success(
      `Steadfast has the order for ${parcel.customerName}. ${
        result.collectBdt
          ? `It collects ${formatBdt(result.collectBdt)}.`
          : "It collects nothing."
      }`,
    );
    return null;
  };
  return { busy, book };
}

/**
 * Sends an order to the courier in one click. The form opens only when
 * something is missing.
 */
export function CourierButton({
  order,
  isRetry = false,
  variant = "default",
}: {
  order: Parcel;
  /** An earlier try got no answer. */
  isRetry?: boolean;
  variant?: ComponentProps<typeof Button>["variant"];
}) {
  const { busy, book } = useBooking(order);
  const [editing, setEditing] = useState(false);
  const label = isRetry ? "Check with Steadfast" : "Send with Steadfast";
  const press = async () => {
    if (!isComplete(order)) {
      setEditing(true);
      return;
    }
    const problem = await book();
    if (problem) toast.error(problem);
  };
  return (
    <>
      <Button
        size="sm"
        variant={variant}
        disabled={busy}
        aria-label={`${label}: ${order.customerName}`}
        onClick={press}
      >
        {busy ? <Loader2 className="animate-spin" /> : <Truck />}
        {label}
      </Button>
      {editing && (
        <CourierDialog order={order} onClose={() => setEditing(false)} />
      )}
    </>
  );
}

export function CourierDialog({
  order,
  onClose,
}: {
  order: Parcel;
  onClose: () => void;
}) {
  const { busy, book } = useBooking(order);
  const [name, setName] = useState(order.customerName);
  const [phone, setPhone] = useState(order.phone ?? "");
  const [address, setAddress] = useState(order.address ?? "");
  const [collect, setCollect] = useState(
    order.collectBdt === null ? "" : String(order.collectBdt),
  );
  const [note, setNote] = useState(() => deliveryNote(order));
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const collectBdt = Number(collect);
    if (!name.trim()) return setProblem("Enter the customer's name.");
    if (!phone.trim()) return setProblem("Enter the customer's phone number.");
    if (!address.trim()) return setProblem("Enter the address.");
    if (!collect.trim() || !(collectBdt >= 0)) {
      return setProblem("Enter how much to collect, or 0 for nothing.");
    }
    // Only what was changed: the rest stays the customer's own.
    const failed = await book({
      name: name.trim(),
      phone: phone.trim() === order.phone?.trim() ? undefined : phone.trim(),
      address:
        address.trim() === order.address?.trim() ? undefined : address.trim(),
      collectBdt,
      note: note.trim(),
    });
    if (failed) setProblem(failed);
    else onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Send with Steadfast</DialogTitle>
          <DialogDescription>
            A new phone number or address is saved on this order too.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={submit}
          onChange={() => setProblem(null)}
          noValidate
          className="space-y-4"
        >
          <label className="block text-sm font-medium">
            Customer
            <Input
              className="mt-1"
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="block text-sm font-medium">
            Phone
            <Input
              className="mt-1"
              type="tel"
              maxLength={60}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </label>
          <label className="block text-sm font-medium">
            Address
            <Textarea
              className="mt-1"
              rows={3}
              maxLength={MAX_ADDRESS}
              value={address}
              onChange={(event) => setAddress(event.target.value)}
            />
          </label>
          <label className="block text-sm font-medium">
            Collect from the customer (৳)
            <Input
              className="mt-1"
              inputMode="decimal"
              value={collect}
              onChange={(event) => setCollect(event.target.value)}
            />
          </label>
          <label className="block text-sm font-medium">
            Note for the courier (optional)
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
          <Button type="submit" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            Send with Steadfast
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
