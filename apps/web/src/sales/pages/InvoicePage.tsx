import { invoiceLabel, type SalesSettings } from "@converra/shared";
import { Loader2, MessageCircle, Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/contexts/workspace-context";
import { workspacePath } from "@/lib/workspace-routes";
import { useComposerInsert } from "@/stores/composer-insert";
import { issueInvoice } from "../api";
import { useRouter } from "../compat/navigation";
import { salesPath } from "../compat/paths";
import { toSalesPermissions } from "../compat/permissions";
import {
  type InvoiceContent,
  type InvoiceOrder,
  invoiceContent,
} from "../invoice-content";
import { useSales, WhenLoaded } from "./SalesLayout";

export function InvoicePage() {
  const { id = "" } = useParams();
  const { activeWorkspace, can } = useWorkspace();
  const order = useSales<InvoiceOrder>("getOrder", [id]);
  const settings = useSales<SalesSettings>("getSalesSettings");
  const logo = useSales<{ dataUrl: string | null }>("getInvoiceLogo");
  return (
    <WhenLoaded queries={{ order, settings }}>
      {(data) => (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link
              to={salesPath(`/dashboard/orders/${id}`)}
              className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-400"
            >
              Back to the order
            </Link>
            {data.order.invoiceNumber !== null && (
              <div className="flex flex-wrap gap-2">
                {can("can_manage_connections") && (
                  <Button asChild variant="ghost">
                    <Link to={salesPath("/dashboard/settings")}>
                      Edit business details
                    </Link>
                  </Button>
                )}
                <SendInChat orderId={id} />
                <Button onClick={() => window.print()}>
                  <Printer /> Print or save as PDF
                </Button>
              </div>
            )}
          </div>
          {data.order.invoiceNumber === null ? (
            <NoInvoice
              orderId={id}
              canCreate={toSalesPermissions(can).canInvoice}
            />
          ) : (
            <Printable
              title={invoiceLabel(data.order.invoiceNumber)}
              sheet={
                <Sheet
                  content={invoiceContent(
                    data.order,
                    data.order.invoiceNumber,
                    data.settings,
                    activeWorkspace?.name ?? "",
                  )}
                  logo={logo.data?.dataUrl ?? null}
                />
              }
            />
          )}
        </div>
      )}
    </WhenLoaded>
  );
}

/** How long the chat may take to open before the invoice stops waiting. */
const CHAT_OPENS_MS = 8000;

/** Opens the customer's chat with the invoice ready to look over. */
function SendInChat({ orderId }: { orderId: string }) {
  const { activeWorkspace } = useWorkspace();
  const navigate = useNavigate();
  const insertInvoice = useComposerInsert((state) => state.insertInvoice);
  const { data } = useSales<{ contactId: string | null }>("getOrderChat", [
    orderId,
  ]);
  const contactId = data?.contactId;
  if (!contactId || !activeWorkspace) return null;
  const send = () => {
    insertInvoice(contactId, orderId);
    const { pending } = useComposerInsert.getState();
    // Another member's chat shows no message box to take it.
    setTimeout(() => {
      const state = useComposerInsert.getState();
      if (state.pending !== pending) return;
      state.clear();
      toast.info("Take over this chat to send the invoice, then try again.");
    }, CHAT_OPENS_MS);
    navigate(workspacePath(activeWorkspace.id, "chat", contactId));
  };
  return (
    <Button variant="outline" onClick={send}>
      <MessageCircle /> Send in chat
    </Button>
  );
}

function NoInvoice({
  orderId,
  canCreate,
}: {
  orderId: string;
  canCreate: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    const result = await issueInvoice(orderId);
    setBusy(false);
    if (result.error) toast.error(result.error);
    else router.refresh();
  };
  return (
    <div className="glass-card space-y-4 rounded-xl border p-8 text-center text-sm">
      <p>This order has no invoice yet. Creating it gives it a number.</p>
      {canCreate && (
        <Button onClick={create} disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} Create invoice
        </Button>
      )}
    </div>
  );
}

/**
 * The sheet on screen, and the same sheet directly in the body for the
 * printer: inside the app's frame, only the first screenful would print.
 */
function Printable({
  title,
  sheet,
}: {
  title: string;
  sheet: React.ReactNode;
}) {
  // Browsers offer the page's title as the name of the PDF.
  useEffect(() => {
    const before = document.title;
    document.title = title;
    document.body.classList.add("prints-sheet");
    return () => {
      document.title = before;
      document.body.classList.remove("prints-sheet");
    };
  }, [title]);
  return (
    <>
      <div className="mx-auto max-w-3xl rounded-lg border border-slate-200 bg-white p-6 shadow-sm sm:p-10 dark:border-slate-700">
        {sheet}
      </div>
      {createPortal(
        <div className="print-sheet" aria-hidden="true">
          {sheet}
        </div>,
        document.body,
      )}
    </>
  );
}

const right = "py-2 pl-3 text-right tabular-nums whitespace-nowrap";

/** Always dark on white, like the paper it becomes. */
function Sheet({
  content,
  logo,
}: {
  content: InvoiceContent;
  logo: string | null;
}) {
  return (
    <article className="space-y-8 text-sm text-black">
      <header className="flex flex-wrap items-start justify-between gap-6">
        <div className="flex max-w-sm items-start gap-4">
          {logo && (
            <img
              src={logo}
              alt=""
              className="size-16 shrink-0 object-contain"
            />
          )}
          <div className="min-w-0">
            <p className="text-xl font-bold">{content.shopName}</p>
            {content.shopLines.map((line) => (
              <p key={line} className="whitespace-pre-line">
                {line}
              </p>
            ))}
          </div>
        </div>
        <div className="sm:text-right">
          <h1 className="text-xl font-bold">{content.title}</h1>
          {content.facts.map((fact) => (
            <p key={fact}>{fact}</p>
          ))}
          {content.stopped && <p className="font-bold">{content.stopped}</p>}
        </div>
      </header>

      <section>
        <h2 className="font-semibold">Bill to</h2>
        {content.billTo.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </section>

      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b-2 border-black text-left">
            <th className="py-2 font-semibold">Item</th>
            <th className="py-2 pl-3 text-right font-semibold">Qty</th>
            <th className="py-2 pl-3 text-right font-semibold">Price</th>
            <th className="py-2 pl-3 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody>
          {content.items.map((item) => (
            <tr
              key={item.id}
              className="break-inside-avoid border-b border-neutral-300 align-top"
            >
              <td className="break-words py-2">{item.name}</td>
              <td className={right}>{item.quantity}</td>
              <td className={right}>{item.price}</td>
              <td className={right}>{item.amount}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="ml-auto w-full max-w-xs break-inside-avoid space-y-1">
        {content.totals.map(({ key, label, value, strong }) => (
          <div
            key={key}
            className={`flex justify-between gap-4 ${strong ? "border-t border-black pt-1 text-base font-bold" : ""}`}
          >
            <dt className="min-w-0 break-words">{label}</dt>
            <dd className="shrink-0 tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      {(content.note || content.bkash) && (
        <footer className="break-inside-avoid space-y-2 border-t border-neutral-300 pt-4">
          {content.bkash && (
            <p>
              Pay by bKash: <strong>{content.bkash}</strong>
            </p>
          )}
          {content.note && (
            <p className="whitespace-pre-line">{content.note}</p>
          )}
        </footer>
      )}
    </article>
  );
}
