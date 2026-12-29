import {
  type InvoiceChoice,
  invoiceLabel,
  type SalesSettings,
} from "@converra/shared";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useWorkspace } from "@/contexts/workspace-context";
import { formatBdt, formatDay } from "@/lib/api/billing";
import { issueInvoice, salesQuery } from "@/sales/api";
import { toSalesPermissions } from "@/sales/compat/permissions";
import {
  type InvoiceOrder,
  invoiceCaption,
  invoiceContent,
} from "@/sales/invoice-content";
import { invoicePicture } from "@/sales/invoice-picture";

interface Props {
  /** The customer of the open chat. Only their orders can be sent here. */
  customerId: string;
  /** An order chosen elsewhere, which needs no picking. */
  orderId?: string;
  onClose: () => void;
  /** The invoice with its text, to look over before it is sent. */
  onPicture: (file: File, caption: string) => void;
}

export default function InvoicePickerDialog({
  customerId,
  orderId,
  onClose,
  onPicture,
}: Props) {
  const { activeWorkspace, can } = useWorkspace();
  const { canInvoice } = toSalesPermissions(can);
  const [loading, setLoading] = useState<string | null>(null);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const { data, error } = useQuery({
    queryKey: [
      "sales",
      activeWorkspace?.id,
      "getContactInvoices",
      customerId,
      orderId,
    ],
    queryFn: () =>
      salesQuery<InvoiceChoice[]>("getContactInvoices", customerId, orderId),
    staleTime: 0,
  });

  const workspaceName = activeWorkspace?.name ?? "";
  const choose = useCallback(
    async ({ id, invoiceNumber }: InvoiceChoice) => {
      setLoading(id);
      try {
        if (invoiceNumber === null) {
          const created = await issueInvoice(id);
          if (created.error) throw new Error(created.error);
        }
        // Read now, so the customer sees what is paid and due at this moment.
        const [order, settings, logo] = await Promise.all([
          salesQuery<InvoiceOrder>("getOrder", id),
          salesQuery<SalesSettings>("getSalesSettings"),
          salesQuery<{ dataUrl: string | null }>("getInvoiceLogo"),
        ]);
        if (order.invoiceNumber === null) {
          throw new Error("This order has no invoice yet.");
        }
        const content = invoiceContent(
          order,
          order.invoiceNumber,
          settings,
          workspaceName,
        );
        const file = await invoicePicture(content, logo.dataUrl);
        // Closed while it loaded: nothing may pop up in the chat after that.
        if (!open.current) return;
        onPicture(file, invoiceCaption(content));
        onClose();
      } catch (problem) {
        if (!open.current) return;
        toast.error(
          problem instanceof Error
            ? problem.message
            : "The invoice could not be made. Try again.",
        );
        setLoading(null);
      }
    },
    [onClose, onPicture, workspaceName],
  );

  const started = useRef(false);
  const chosen = orderId ? data?.[0] : undefined;
  useEffect(() => {
    if (!chosen || started.current) return;
    started.current = true;
    void choose(chosen);
  }, [chosen, choose]);

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Send an invoice</DialogTitle>
          <DialogDescription>
            You can look it over and change the text before it is sent.
          </DialogDescription>
        </DialogHeader>
        {!data && !error && (
          <Loader2
            className="mx-auto my-8 size-6 animate-spin text-brand-600"
            aria-label="Loading orders"
          />
        )}
        {error && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {error.message}
          </p>
        )}
        {data?.length === 0 && (
          <p className="py-6 text-center text-sm text-gray-500 dark:text-dark-text-tertiary">
            {orderId
              ? "This order is not of the customer in this chat, or it cannot have an invoice."
              : "This customer has no order to invoice. An order needs a total first."}
          </p>
        )}
        <ul className="-mx-2 min-h-0 flex-1 overflow-y-auto">
          {data?.map((order) => {
            const blocked = order.invoiceNumber === null && !canInvoice;
            return (
              <li key={order.id}>
                <button
                  type="button"
                  disabled={loading !== null || blocked}
                  onClick={() => void choose(order)}
                  className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-gray-100 disabled:opacity-60 dark:hover:bg-dark-tertiary"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      Order {order.orderNumber}
                      {order.orderedAt && `, ${formatDay(order.orderedAt)}`}
                    </span>
                    <span className="block text-xs text-gray-500 dark:text-dark-text-tertiary">
                      {order.invoiceNumber !== null
                        ? invoiceLabel(order.invoiceNumber)
                        : blocked
                          ? "No invoice yet, and you may not create one"
                          : "No invoice yet, choosing it creates one"}
                    </span>
                  </span>
                  <span className="shrink-0 text-right tabular-nums">
                    {formatBdt(order.totalBdt ?? 0)}
                    {order.balance.dueBdt > 0 && (
                      <span className="block text-xs text-amber-700 dark:text-amber-400">
                        {formatBdt(order.balance.dueBdt)} due
                      </span>
                    )}
                  </span>
                  {loading === order.id && (
                    <Loader2 className="size-4 shrink-0 animate-spin" />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
