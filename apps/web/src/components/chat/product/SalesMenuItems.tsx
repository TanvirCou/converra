import { Package, ReceiptText } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspace } from "@/contexts/workspace-context";
import { useSubscription } from "@/lib/api/billing";

const ITEM =
  "mt-0.5 flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-[#3b544e] transition-colors hover:bg-[#eef7f5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600/35 dark:text-dark-text-primary dark:hover:bg-white/[0.06]";
const ICON = "grid size-9 shrink-0 place-items-center rounded-full text-white";

interface Props {
  onProduct: () => void;
  /** Left out where the chat has no customer, such as a group. */
  onInvoice?: () => void;
}

/** Send a product or an invoice. Each is hidden from who may not see it. */
export function SalesMenuItems({ onProduct, onInvoice }: Props) {
  const { t } = useTranslation();
  const { activeWorkspace, can } = useWorkspace();
  const { data: subscription } = useSubscription(activeWorkspace?.id);
  if (!subscription?.features.includes("sales")) return null;
  return (
    <>
      {can("can_view_products") && (
        <button type="button" className={ITEM} onClick={onProduct}>
          <span className={`${ICON} bg-brand-600`}>
            <Package className="size-4.5" aria-hidden="true" />
          </span>
          <span>{t("chat.product", "Product")}</span>
        </button>
      )}
      {onInvoice && can("can_view_orders") && (
        <button type="button" className={ITEM} onClick={onInvoice}>
          <span className={`${ICON} bg-[#b26a1f]`}>
            <ReceiptText className="size-4.5" aria-hidden="true" />
          </span>
          <span>{t("chat.invoice", "Invoice")}</span>
        </button>
      )}
    </>
  );
}
