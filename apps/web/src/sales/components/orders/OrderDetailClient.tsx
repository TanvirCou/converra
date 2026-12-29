import { useCustomerWords } from "@/sales/business-type";
import { useState, useTransition } from "react";
import { OpenStreetMapLogo } from "@/sales/components/ui/MapLogos";
import { PhoneLink } from "@/sales/components/ui/PhoneLink";
import Link from "@/sales/compat/link";
import { useRouter } from "@/sales/compat/navigation";
import { cancelOrder, deleteOrder } from "@/sales/api";
import { hasPermission, type SalesPermissions } from "@/sales/compat/permissions";
import EditOrderModal, { ProductOption } from "./EditOrderModal";
import {
  Building2,
  Calendar,
  Phone,
  MapPin,
  Trash2,
  AlertTriangle,
  ExternalLink,
  FileEdit,
  FileText,
} from "lucide-react";

import { OrderStatus } from "@/sales/api";
import { type Fulfilment, invoiceLabel, type ItemChoice, neededText, type OrderBalance, type OrderCourier, type OrderPayment, type OrderRider, type OrderStage } from "@converra/shared";
import { OrderPayments } from "../payments/OrderPayments";
import { OrderCourierPanel } from "./OrderCourierPanel";
import { OrderRiderPanel } from "./OrderRiderPanel";
import { NeededAt } from "./NeededAt";
import { OrderStageSelect } from "./OrderStage";

interface OrderItemData {
  id: string;
  productId: string | null;
  sourceProductName: string | null;
  productName?: string;
  productSku?: string | null;
  quantity: number;
  unitPriceBdt: number;
  lineTotal: number;
  choices?: ItemChoice[];
  note: string | null;
}

interface OrderDetailData {
  id: string;
  externalOrderId: string | null;
  businessId: string;
  business: {
    id: string;
    name: string;
    category?: string | null;
    area: string | null;
    district: string | null;
    address: string | null;
    phoneRaw: string | null;
    contactName?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    osmLatitude?: number | null;
    osmLongitude?: number | null;
    osmFormattedAddress?: string | null;
  };
  orderedAt: string | null;
  status: OrderStatus;
  stage: OrderStage | null;
  fulfilment: Fulfilment | null;
  tableName: string | null;
  deliveryPhone: string | null;
  deliveryAddress: string | null;
  deliveryFeeBdt: number;
  note: string | null;
  neededAt: string | null;
  rider: OrderRider | null;
  courier: OrderCourier | null;
  source: string | null;
  balance: OrderBalance;
  payments: OrderPayment[];
  invoiceNumber: number | null;
  invoicedAt: string | null;
  items: OrderItemData[];
  totalBdt: number | null;
}

export default function OrderDetailClient({
  order,
  products = [],
  userPermissions,
}: {
  order: OrderDetailData;
  products?: ProductOption[];
  userPermissions: SalesPermissions;
}) {
  const say = useCustomerWords();
  const router = useRouter();
  const canUpdateOrder = hasPermission(userPermissions, "canUpdateOrder");
  const canCancelOrder = hasPermission(userPermissions, "canCancelOrder");
  const canDeliverOrder = hasPermission(userPermissions, "canDeliverOrder");
  const canDeleteOrder = hasPermission(userPermissions, "canDeleteOrder");
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{ text: string; type: "success" | "error" } | null>(null);

  // Address logic matching dedicated business page
  const businessAddressText =
    order.business.area && order.business.area.length > 15
      ? order.business.area
      : order.business.address || order.business.area || "Not Specified";

  // An order taken in a chat carries its own address.
  const physicalAddressText =
    order.fulfilment === "pickup"
      ? "The customer picks it up"
      : order.tableName
      ? `Table ${order.tableName}`
      : order.deliveryAddress || businessAddressText;

  // The Open Street Map pin, or the main location when the business has none (same as its own page)
  const mapPinLatitude = order.business.osmLatitude ?? order.business.latitude;
  const mapPinLongitude =
    order.business.osmLongitude ?? order.business.longitude;
  const mapPinAddressText =
    order.business.osmFormattedAddress ||
    order.business.address ||
    order.business.district ||
    "Not specified";

  // Confirmation Modals
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);

  const confirmCancel = () => {
    startTransition(async () => {
      const res = await cancelOrder(order.id);
      setIsCancelModalOpen(false);
      if (res?.error) {
        setFeedback({ text: res.error, type: "error" });
      } else {
        setFeedback({ text: "Order marked as CANCELLED successfully.", type: "success" });
        router.refresh();
      }
    });
  };

  const confirmDelete = () => {
    startTransition(async () => {
      const res = await deleteOrder(order.id);
      setIsDeleteModalOpen(false);
      if (res?.error) {
        setFeedback({ text: res.error, type: "error" });
      } else {
        router.push("/dashboard/orders");
      }
    });
  };

  const displayOrderId = order.externalOrderId || order.id.slice(0, 8);
  const isDelivered = order.status === "COMPLETED";
  const isPendingOrder = order.status === "PENDING";
  const isCancelled = order.status === "CANCELLED";

  return (
    <div className="space-y-6">
      {/* Breadcrumb Navigation */}
      <div className="flex items-center justify-between">
        <Link
          href="/dashboard/orders"
          className="text-xs md:text-sm font-medium text-brand-700 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300 transition-colors inline-flex items-center gap-1"
        >
          ← Back to Orders
        </Link>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`flex items-center justify-between p-4 rounded-xl text-sm font-medium border transition-all ${
            feedback.type === "error"
              ? "bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/20"
              : "bg-brand-50 dark:bg-brand-500/10 text-brand-700 dark:text-brand-300 border-brand-200 dark:border-brand-500/20"
          }`}
        >
          <span>{feedback.text}</span>
          <button
            onClick={() => setFeedback(null)}
            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 transition-colors p-1"
          >
            ✕
          </button>
        </div>
      )}

      {/* Main Header Card (styled like BusinessDetailClient) */}
      <div className="glass-card border rounded-2xl p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <span
                className={`w-3 h-3 rounded-full ${
                  isDelivered
                    ? "bg-brand-500 shadow-[0_0_12px_rgba(70,157,137,0.6)]"
                    : isCancelled
                    ? "bg-rose-500 shadow-[0_0_12px_rgba(239,68,68,0.6)]"
                    : "bg-amber-500 shadow-[0_0_12px_rgba(245,158,11,0.6)]"
                }`}
              />
              <h1 className="text-2xl md:text-3xl font-bold text-slate-900 dark:text-slate-100 font-mono tracking-tight">
                Order #{displayOrderId}
              </h1>

              {/* Status Badge */}
              <OrderStageSelect order={order} canUpdate={canUpdateOrder} canCancel={canCancelOrder} />
            </div>

            {/* Clean Subtitle with Category and District */}
            <p className="text-slate-500 dark:text-slate-400 mt-2 text-sm flex flex-wrap items-center gap-1.5">
              <span>{say("Client")}:</span>
              <Link
                href={`/dashboard/businesses/${order.business.id}`}
                className="font-semibold text-brand-700 dark:text-brand-400 hover:underline inline-flex items-center gap-1"
              >
                <span>{order.business.name}</span>
                <ExternalLink className="w-3 h-3 inline" />
              </Link>
              <span>•</span>
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                {order.business.category || "General Category"}
              </span>
              <span>•</span>
              <span className="font-medium text-brand-700 dark:text-brand-400">
                District: {order.business.district || "Not set"}
              </span>
            </p>
          </div>

          {/* Action Buttons & Order Total */}
          <div className="flex flex-col sm:items-end gap-3">
            <div className="text-left sm:text-right">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
                Calculated Total Amount
              </span>
              <div className="text-2xl md:text-3xl font-extrabold text-brand-700 dark:text-brand-400 font-mono mt-0.5 tabular-nums">
                {order.totalBdt != null && order.totalBdt > 0
                  ? `BDT ${order.totalBdt.toLocaleString("en-US", { minimumFractionDigits: 2 })}`
                  : "—"}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(order.invoiceNumber !== null ||
                (hasPermission(userPermissions, "canInvoice") && !!order.totalBdt && !isCancelled && order.status !== "RETURNED")) && (
                <Link
                  href={`/dashboard/orders/${order.id}/invoice`}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-brand-50 dark:bg-brand-500/10 hover:bg-brand-100 dark:hover:bg-brand-500/20 text-brand-700 dark:text-brand-400 border border-brand-200 dark:border-brand-500/30 rounded-xl text-xs font-semibold shadow-sm transition-all"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>{order.invoiceNumber !== null ? invoiceLabel(order.invoiceNumber) : "Invoice"}</span>
                </Link>
              )}

              {/* Edit Button: Shown if user has canUpdateOrder */}
              {canUpdateOrder && (
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-brand-50 dark:bg-brand-500/10 hover:bg-brand-100 dark:hover:bg-brand-500/20 text-brand-700 dark:text-brand-400 border border-brand-200 dark:border-brand-500/30 rounded-xl text-xs font-semibold shadow-sm transition-all cursor-pointer"
                >
                  <FileEdit className="w-3.5 h-3.5" />
                  <span>Edit Order</span>
                </button>
              )}

              {/* Cancel Button: ONLY shown when order is PENDING and user has canCancelOrder */}
              {canCancelOrder && isPendingOrder && (
                <button
                  type="button"
                  onClick={() => setIsCancelModalOpen(true)}
                  className="px-3.5 py-1.5 bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-500/30 rounded-xl text-xs font-semibold shadow-sm transition-all cursor-pointer"
                >
                  Cancel Order
                </button>
              )}

              {canDeleteOrder && (
                <button
                  type="button"
                  onClick={() => setIsDeleteModalOpen(true)}
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-500/30 rounded-xl text-xs font-semibold shadow-sm transition-all cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 4-Column Key Info Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 pt-5 border-t border-slate-100 dark:border-slate-800">
          <div>
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-brand-600 dark:text-brand-300" />
              <span>Order Date & Time</span>
            </span>
            <p className="font-semibold text-slate-800 dark:text-slate-200 mt-1 text-sm">
              {order.orderedAt
                ? new Date(order.orderedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
                : "—"}
            </p>
            {order.neededAt && (isPendingOrder ? (
              <div className="mt-1 flex items-center gap-1.5 text-sm">
                Needed <NeededAt neededAt={order.neededAt} />
              </div>
            ) : (
              <p className="mt-1 text-sm">Needed {neededText(order.neededAt)}</p>
            ))}
          </div>

          <div>
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
              Order Source
            </span>
            <p className="font-semibold text-slate-800 dark:text-slate-200 mt-1 text-sm">
              {order.source === "chat" ? "Chat" : order.source || "Manual Entry"}
            </p>
          </div>

          <div>
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1">
              <Phone className="w-3.5 h-3.5 text-brand-600 dark:text-brand-300" />
              <span>{say("Client Phone")}</span>
            </span>
            <p className="font-semibold text-slate-800 dark:text-slate-200 mt-1 text-sm font-mono">
              {order.deliveryPhone || order.business.phoneRaw ? (
                <PhoneLink phone={order.deliveryPhone || order.business.phoneRaw || ""} />
              ) : (
                "—"
              )}
            </p>
          </div>

          <div>
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-rose-500" />
              <span>GPS Coordinates</span>
            </span>
            <p className="font-semibold text-slate-800 dark:text-slate-200 mt-1 text-sm font-mono">
              {order.business.latitude != null && order.business.longitude != null ? (
                `${order.business.latitude.toFixed(6)}, ${order.business.longitude.toFixed(6)}`
              ) : (
                <span className="text-amber-600 dark:text-amber-400 font-sans text-xs font-medium">
                  ⚠️ Location Needed
                </span>
              )}
            </p>
          </div>
        </div>

        {/* ── 2-Part Clean Address Display (Matching Dedicated Business Page) ── */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800/80 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs md:text-sm">
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 space-y-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-brand-600 dark:text-brand-300" />
              <span>Physical / Delivery Address</span>
            </span>
            <p className="text-slate-800 dark:text-slate-200 font-medium leading-relaxed">
              {physicalAddressText}
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 space-y-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <OpenStreetMapLogo className="w-4 h-4" />
              <span>Open Street Map</span>
            </span>
            <p className="text-slate-800 dark:text-slate-200 font-medium leading-relaxed">
              {mapPinAddressText}
              {mapPinLatitude != null && mapPinLongitude != null && (
                <span className="font-mono text-xs text-slate-500 block mt-0.5">
                  [{mapPinLatitude.toFixed(6)}, {mapPinLongitude.toFixed(6)}]
                </span>
              )}
            </p>
          </div>
        </div>
      </div>

      {order.note && (
        <div className="glass-card border rounded-2xl p-5 text-sm">
          <h2 className="font-semibold text-slate-900 dark:text-slate-100">Note</h2>
          <p className="mt-1 whitespace-pre-wrap text-slate-700 dark:text-slate-300">{order.note}</p>
        </div>
      )}

      <OrderCourierPanel order={order} canSend={canDeliverOrder} />

      <OrderRiderPanel order={order} canAssign={canDeliverOrder} />

      <OrderPayments
        order={order}
        canRecord={hasPermission(userPermissions, "canTakePayment")}
        canUndo={hasPermission(userPermissions, "canVoidPayment")}
      />

      {/* Line Items & Invoice Breakdown */}
      <div className="space-y-4">
        <h2 className="text-lg md:text-xl font-bold text-slate-900 dark:text-slate-100">
          Order Items & Invoice Breakdown {order.items.length > 0 ? `(${order.items.length})` : ""}
        </h2>

        {order.items.length > 0 ? (
          <>
            {/* Desktop Table View (md:) */}
            <div className="hidden md:block overflow-x-auto rounded-2xl border glass-card">
              <table className="w-full min-w-[650px] text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    <th className="px-5 py-4">Product Description</th>
                    <th className="px-5 py-4 whitespace-nowrap">SKU Code</th>
                    <th className="px-5 py-4 text-right whitespace-nowrap">Quantity</th>
                    <th className="px-5 py-4 text-right whitespace-nowrap">Unit Price (BDT)</th>
                    <th className="px-5 py-4 text-right whitespace-nowrap">Subtotal (BDT)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/40">
                  {order.items.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors">
                      <td className="px-5 py-4 font-semibold text-slate-900 dark:text-slate-100">
                        {item.sourceProductName || item.productName || "Item"}
                        {item.note && (
                          <span className="block text-sm font-medium text-amber-800 dark:text-amber-300">
                            {item.note}
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-4 whitespace-nowrap">
                        <code className="text-xs font-mono text-brand-700 dark:text-brand-400 bg-brand-50 dark:bg-brand-500/10 px-2.5 py-1 rounded-md border border-brand-100 dark:border-brand-500/20">
                          {item.productSku || "—"}
                        </code>
                      </td>
                      <td className="px-5 py-4 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {item.quantity}
                      </td>
                      <td className="px-5 py-4 text-right font-mono text-slate-600 dark:text-slate-400 tabular-nums text-xs whitespace-nowrap">
                        BDT {item.unitPriceBdt.toFixed(2)}
                      </td>
                      <td className="px-5 py-4 text-right font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums text-sm whitespace-nowrap">
                        BDT {item.lineTotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  {order.deliveryFeeBdt > 0 && (
                    <tr className="bg-slate-50/90 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-800">
                      <td colSpan={4} className="px-5 py-3 text-right text-slate-600 dark:text-slate-300">
                        Delivery charge:
                      </td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                        BDT {order.deliveryFeeBdt.toLocaleString("en-US", { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  )}
                  <tr className="bg-slate-50/90 dark:bg-slate-800/80 border-t-2 border-slate-200 dark:border-slate-800">
                    <td colSpan={4} className="px-5 py-4 text-right font-bold text-slate-700 dark:text-slate-200">
                      Grand Total:
                    </td>
                    <td className="px-5 py-4 text-right font-extrabold text-xl text-brand-700 dark:text-brand-400 font-mono tabular-nums whitespace-nowrap">
                      BDT {(order.totalBdt ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Mobile Cards View (< md) */}
            <div className="block md:hidden space-y-3">
              {order.items.map((item) => (
                <div
                  key={item.id}
                  className="p-4 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/80 shadow-xs space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                      {item.sourceProductName || item.productName || "Item"}
                        {item.note && (
                          <span className="block text-sm font-medium text-amber-800 dark:text-amber-300">
                            {item.note}
                          </span>
                        )}
                    </div>
                    {item.productSku && (
                      <code className="shrink-0 text-[11px] font-mono text-brand-700 dark:text-brand-400 bg-brand-50 dark:bg-brand-500/10 px-2 py-0.5 rounded-md border border-brand-100 dark:border-brand-500/20">
                        {item.productSku}
                      </code>
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                    <div>
                      Qty: <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{item.quantity}</span>
                      {" × "}
                      <span className="font-mono">BDT {item.unitPriceBdt.toFixed(2)}</span>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Subtotal</div>
                      <div className="font-bold font-mono text-sm text-slate-900 dark:text-slate-100">
                        BDT {item.lineTotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}
                      </div>
                    </div>
                  </div>
                </div>
              ))}

              {order.deliveryFeeBdt > 0 && (
                <div className="flex items-center justify-between px-4 text-sm text-slate-600 dark:text-slate-300">
                  <span>Delivery charge</span>
                  <span className="font-mono">
                    BDT {order.deliveryFeeBdt.toLocaleString("en-US", { minimumFractionDigits: 2 })}
                  </span>
                </div>
              )}
              {/* Mobile Grand Total Card */}
              <div className="p-4 rounded-xl border border-brand-200 dark:border-brand-900/50 bg-brand-50/50 dark:bg-brand-950/20 flex items-center justify-between">
                <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                  Grand Total
                </span>
                <span className="text-lg font-black font-mono text-brand-700 dark:text-brand-400">
                  BDT {(order.totalBdt ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </>
        ) : (
          <div className="rounded-2xl border glass-card p-6 sm:p-8 text-center space-y-2">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-brand-50 dark:bg-brand-500/10 text-brand-700 dark:text-brand-400 flex items-center justify-center font-bold text-lg">
              ৳
            </div>
            <h4 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Total Amount Only
            </h4>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
              {order.totalBdt != null && order.totalBdt > 0 ? (
                <>
                  The total for this order is{" "}
                  <strong className="text-slate-900 dark:text-white font-mono">
                    BDT {order.totalBdt.toLocaleString("en-US", { minimumFractionDigits: 2 })}
                  </strong>
                  . No product list was added.
                </>
              ) : (
                "No product list or price was added to this order."
              )}
            </p>
          </div>
        )}
      </div>

      {/* ── Cancel Order Confirmation Modal ────────────────────────────────────── */}
      {isCancelModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md glass-card border rounded-2xl p-6 space-y-5 text-slate-900 dark:text-slate-100">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Cancel Order #{displayOrderId}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Are you sure you want to cancel this order for <strong className="text-slate-900 dark:text-white font-semibold">"{order.business.name}"</strong>?
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 text-xs text-amber-800 dark:text-amber-300 space-y-1.5 leading-relaxed">
              This will update the order status to <strong>CANCELLED</strong>. Historical records will be retained, and the {say("client")} will remain on the sales map.
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setIsCancelModalOpen(false)}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-all"
              >
                Keep Order
              </button>

              <button
                type="button"
                disabled={isPending}
                onClick={confirmCancel}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-amber-500 hover:bg-amber-600 text-white shadow-md shadow-amber-500/25 transition-all disabled:opacity-50"
              >
                {isPending ? "Cancelling…" : "Confirm Cancellation"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete Order Confirmation Modal ────────────────────────────────────── */}
      {isDeleteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md glass-card border rounded-2xl p-6 space-y-5 text-slate-900 dark:text-slate-100">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Permanently Delete Order #{displayOrderId}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Are you sure you want to permanently delete this order for <strong className="text-slate-900 dark:text-white font-semibold">"{order.business.name}"</strong>?
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-xs text-rose-700 dark:text-rose-300 space-y-1.5 leading-relaxed">
              <div className="font-bold flex items-center gap-1 text-rose-800 dark:text-rose-200">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Action Cannot Be Undone</span>
              </div>
              <p>
                This will permanently delete this order and all associated line items from the database. {say("If this was the client's only recorded order, the client's pin on the sales map will return to")} <strong>RED</strong>.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setIsDeleteModalOpen(false)}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-all"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={isPending}
                onClick={confirmDelete}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-rose-600 hover:bg-rose-700 text-white shadow-md shadow-rose-600/25 transition-all disabled:opacity-50"
              >
                {isPending ? "Deleting…" : "Delete Permanently"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Edit Order Modal ────────────────────────────────────── */}
      <EditOrderModal
        canCancel={canCancelOrder}
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        order={{
          id: order.id,
          externalOrderId: order.externalOrderId,
          businessName: order.business.name,
          businessId: order.businessId,
          orderedAt: order.orderedAt,
          status: order.status,
          source: order.source,
          totalBdt: order.totalBdt,
          neededAt: order.neededAt,
          items: order.items,
        }}
        products={products}
        onSuccess={() => {
          setFeedback({ text: "Order updated successfully.", type: "success" });
          router.refresh();
        }}
      />
    </div>
  );
}
