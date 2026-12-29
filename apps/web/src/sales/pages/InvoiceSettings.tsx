import type { InvoiceDetails, SalesSettings } from "@converra/shared";
import { Loader2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useWorkspace } from "@/contexts/workspace-context";
import { saveSalesSettings } from "../api";
import { useRouter } from "../compat/navigation";
import { useSales, WhenLoaded } from "./SalesLayout";

export function InvoiceSettings() {
  const settings = useSales<SalesSettings>("getSalesSettings", [], {
    // A reload while typing would throw the typed text away.
    refetchOnWindowFocus: false,
  });
  return (
    <WhenLoaded queries={{ settings }}>
      {(data) => (
        <DetailsForm
          key={JSON.stringify(data.settings.invoice)}
          saved={data.settings.invoice}
        />
      )}
    </WhenLoaded>
  );
}

function DetailsForm({ saved }: { saved: InvoiceDetails }) {
  const router = useRouter();
  const { activeWorkspace } = useWorkspace();
  const [form, setForm] = useState({
    name: saved.name ?? "",
    address: saved.address ?? "",
    phone: saved.phone ?? "",
    note: saved.note ?? "",
  });
  const [busy, setBusy] = useState(false);
  const bind = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (event: { target: { value: string } }) =>
      setForm({ ...form, [key]: event.target.value }),
  });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const result = await saveSalesSettings({ invoice: form });
    setBusy(false);
    if (result.error) toast.error(result.error);
    else {
      toast.success("Invoice details saved.");
      router.refresh();
    }
  };

  return (
    <form
      onSubmit={save}
      className="glass-card space-y-4 rounded-xl border p-5"
    >
      <p className="max-w-prose text-sm text-slate-500 dark:text-slate-400">
        On every invoice, including ones made earlier. Your workspace logo goes
        at the top. Change it under Settings, General.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-medium">
          Business name
          <Input
            className="mt-1 h-10"
            maxLength={200}
            placeholder={activeWorkspace?.name}
            {...bind("name")}
          />
        </label>
        <label className="block text-sm font-medium">
          Phone
          <Input className="mt-1 h-10" maxLength={100} {...bind("phone")} />
        </label>
        <label className="block text-sm font-medium">
          Address
          <Textarea
            className="mt-1"
            rows={3}
            maxLength={500}
            {...bind("address")}
          />
        </label>
        <label className="block text-sm font-medium">
          Note at the bottom
          <Textarea
            className="mt-1"
            rows={3}
            maxLength={500}
            placeholder="Thank you. Goods can be exchanged within 3 days."
            {...bind("note")}
          />
        </label>
      </div>
      <Button type="submit" disabled={busy}>
        {busy && <Loader2 className="animate-spin" />} Save invoice details
      </Button>
    </form>
  );
}
