import { useCustomerWords } from "@/sales/business-type";
import { useState, useTransition, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import Link from "@/sales/compat/link";
import { hasPermission, type SalesPermissions } from "@/sales/compat/permissions";
import {
  cancelOrder,
  deleteOrder,
  bulkDeleteOrders,
} from "@/sales/api";
import { useRouter } from "@/sales/compat/navigation";
import { OrderStatus } from "@/sales/api";
import { Pagination } from "@/sales/components/ui/Pagination";
import { useToast } from "@/sales/compat/toast";
import type { ItemChoice, OrderBalance, OrderStage } from "@converra/shared";
import { BalanceLabel } from "@/sales/components/payments/BalanceLabel";
import { OrderStageSelect, useOrderStages } from "@/sales/components/orders/OrderStage";
import { ChatOrderDialog, type OrderCustomer } from "@/components/chat/order/ChatOrderDialog";
import { NeededAt } from "@/sales/components/orders/NeededAt";
import EditOrderModal, { EditableOrder } from "@/sales/components/orders/EditOrderModal";
import { Trash2, Loader2, AlertTriangle, MoreVertical, Eye, Ban, FileEdit } from "lucide-react";

interface OrderItemDisplay {
  id: string;
  productId?: string | null;
  name: string;
  quantity: number;
  unitPriceBdt: number;
  choices?: ItemChoice[];
  note: string | null;
}

interface OrderDisplay {
  id: string;
  externalOrderId: string | null;
  businessId: string;
  businessName: string;
  businessArea: string;
  orderedAt: string | null;
  status: OrderStatus;
  stage: OrderStage | null;
  deliveryFeeBdt: number;
  source: string | null;
  itemCount: number;
  totalBdt: number | null;
  balance: OrderBalance;
  neededAt: string | null;
  items: OrderItemDisplay[];
}

interface ProductOption {
  id: string;
  name: string;
  priceBdt: number | null;
  unit: string | null;
}

export default function OrderListClient({
  initialOrders,
  businesses,
  products,
  userPermissions,
}: {
  initialOrders: OrderDisplay[];
  businesses: OrderCustomer[];
  products: ProductOption[];
  userPermissions: SalesPermissions;
}) {
  const say = useCustomerWords();
  const router = useRouter();
  const toast = useToast();
  const canRecordOrder = hasPermission(userPermissions, "canRecordOrder");
  const canUpdateOrder = hasPermission(userPermissions, "canUpdateOrder");
  const canCancelOrder = hasPermission(userPermissions, "canCancelOrder");
  const canDeleteOrder = hasPermission(userPermissions, "canDeleteOrder");
  const canImport = hasPermission(userPermissions, "canImport");
  const [orders, setOrders] = useState<OrderDisplay[]>(initialOrders);

  useEffect(() => {
    setOrders(initialOrders);
  }, [initialOrders]);
  const [q, setQ] = useState("");
  // A status, or the id of one of the workspace's own steps.
  const [selectedStatus, setSelectedStatus] = useState<string>("ALL");
  const [payment, setPayment] = useState("ALL");
  const { data: stages = [] } = useOrderStages();
  const [currentPage, setCurrentPage] = useState(1);
  const PAGE_SIZE = 10;

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  const openAddModal = () => {
    setIsModalOpen(true);
  };


  // Edit Order Modal State
  const [editingOrder, setEditingOrder] = useState<EditableOrder | null>(null);

  // Confirmation Modals State
  const [cancellingOrder, setCancellingOrder] = useState<{
    id: string;
    extId: string | null;
    businessName: string;
  } | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [deletingOrder, setDeletingOrder] = useState<{
    id: string;
    extId: string | null;
    businessName: string;
  } | null>(null);

  const [openActionOrder, setOpenActionOrder] = useState<OrderDisplay | null>(null);
  const [menuCoords, setMenuCoords] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const [mounted, setMounted] = useState(false);
  const actionMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const handleToggleActionMenu = (e: React.MouseEvent<HTMLButtonElement>, o: OrderDisplay) => {
    e.stopPropagation();
    if (openActionOrder?.id === o.id) {
      setOpenActionOrder(null);
      setMenuCoords(null);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpwards = spaceBelow < 200 && rect.top > 200;

    if (openUpwards) {
      setMenuCoords({
        bottom: window.innerHeight - rect.top + 4,
        right: window.innerWidth - rect.right,
      });
    } else {
      setMenuCoords({
        top: rect.bottom + 4,
        right: window.innerWidth - rect.right,
      });
    }
    setOpenActionOrder(o);
  };

  // Close 3-dot action menu when clicking outside, scrolling, or resizing
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (actionMenuRef.current && !actionMenuRef.current.contains(e.target as Node)) {
        setOpenActionOrder(null);
        setMenuCoords(null);
      }
    };
    const handleScrollOrResize = () => {
      if (openActionOrder) {
        setOpenActionOrder(null);
        setMenuCoords(null);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, [openActionOrder]);

  const confirmCancelAction = () => {
    if (!cancellingOrder) return;
    const target = cancellingOrder;
    startTransition(async () => {
      const res = await cancelOrder(target.id);
      setCancellingOrder(null);
      if (res?.error) {
        toast.error(res.error);
      } else {
        toast.warning(`Order #${target.extId || target.id.slice(0, 8)} marked as CANCELLED.`);
        router.refresh();
      }
    });
  };


  const handleToggleSelectAllPage = () => {
    const pageIds = paginatedOrders.map((o) => o.id);
    const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
    const next = new Set(selectedIds);
    if (allPageSelected) {
      pageIds.forEach((id) => next.delete(id));
    } else {
      pageIds.forEach((id) => next.add(id));
    }
    setSelectedIds(next);
  };

  const handleSelectAllFiltered = () => {
    const allIds = sortedOrders.map((o) => o.id);
    setSelectedIds(new Set(allIds));
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set());
  };

  const handleToggleRow = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setSelectedIds(next);
  };

  const confirmBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setIsBulkDeleting(true);
    try {
      const res = await bulkDeleteOrders(Array.from(selectedIds));
      if (res.error) {
        toast.error(res.error);
      } else {
        toast.success(`Successfully deleted ${res.count} order(s).`);
        setSelectedIds(new Set());
        setIsBulkDeleteModalOpen(false);
        router.refresh();
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to delete selected orders.");
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const confirmDeleteAction = () => {
    if (!deletingOrder) return;
    const target = deletingOrder;
    startTransition(async () => {
      const res = await deleteOrder(target.id);
      setDeletingOrder(null);
      if (res?.error) {
        toast.error(res.error);
      } else {
        toast.success(`Order #${target.extId || target.id.slice(0, 8)} permanently deleted.`);
        router.refresh();
      }
    });
  };

  const filtered = orders.filter((o) => {
    if (payment === "due" && o.balance.dueBdt === 0) return false;
    if (payment === "paid" && o.balance.state !== "paid") return false;
    if (payment === "refund" && o.balance.refundBdt === 0) return false;
    if (
      selectedStatus !== "ALL" &&
      o.status !== selectedStatus &&
      o.stage?.id !== selectedStatus
    )
      return false;
    if (q) {
      const query = q.toLowerCase();
      const matchExt = o.externalOrderId?.toLowerCase().includes(query) || false;
      const matchBus = o.businessName.toLowerCase().includes(query);
      const matchArea = o.businessArea.toLowerCase().includes(query);
      if (!matchExt && !matchBus && !matchArea) return false;
    }
    return true;
  });

  // Sort orders: newest date first; orders with NO date (null) go to the very end
  const sortedOrders = [...filtered].sort((a, b) => {
    if (a.orderedAt && b.orderedAt) {
      return new Date(b.orderedAt).getTime() - new Date(a.orderedAt).getTime();
    }
    if (a.orderedAt && !b.orderedAt) return -1;
    if (!a.orderedAt && b.orderedAt) return 1;
    return 0;
  });

  const totalPages = Math.ceil(sortedOrders.length / PAGE_SIZE) || 1;
  const paginatedOrders = sortedOrders.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE
  );

  return (
    <div className="space-y-6">
      {/* Action / Search Bar */}
      <div className="glass-card border rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-3">
          <div className="w-full sm:flex-1 sm:min-w-60">
            <input
              type="text"
              placeholder="Search by order ID, customer or area…"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500 transition-all shadow-sm"
            />
          </div>

          <select
            value={selectedStatus}
            onChange={(e) => {
              setSelectedStatus(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full sm:w-auto px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500 transition-all cursor-pointer shadow-sm"
          >
            <option value="ALL">All orders</option>
            <option value="PENDING">All open orders</option>
            {stages.map((stage) => (
              <option key={stage.id} value={stage.id}>
                {stage.name}
              </option>
            ))}
            <option value="PARTIAL">Partly delivered</option>
            <option value="RETURNED">Returned</option>
          </select>

          <select
            aria-label="Payment"
            value={payment}
            onChange={(e) => {
              setPayment(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full sm:w-auto px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500 transition-all cursor-pointer shadow-sm"
          >
            <option value="ALL">Any payment</option>
            <option value="due">Due</option>
            <option value="paid">Paid</option>
            <option value="refund">To refund</option>
          </select>

          <div className="flex items-center gap-2.5 w-full sm:w-auto [&>*]:flex-1 sm:[&>*]:flex-none sm:[&>*]:w-auto">
            {canImport && (
              <Link
                href="/dashboard/imports"
                className="justify-center px-3.5 py-2.5 brand-fill text-white rounded-lg text-sm font-semibold shadow-sm transition-all flex items-center gap-1.5 active:scale-95 text-center"
              >
                <span>📥</span> Import Excel
              </Link>
            )}

            {canRecordOrder && (
              <button
                onClick={openAddModal}
                className="justify-center px-4 py-2.5 brand-fill text-white rounded-lg text-sm font-semibold shadow-sm transition-all flex items-center gap-1.5 active:scale-95 cursor-pointer text-center"
              >
                <span>+</span> New order
              </button>
            )}
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
          Showing <strong className="text-slate-900 dark:text-slate-100 font-semibold">{filtered.length}</strong> recorded orders
        </div>
      </div>


      {/* Bulk Action Bar */}
      {canDeleteOrder && selectedIds.size > 0 && (
        <div className="p-2.5 sm:p-3 rounded-xl glass-card border text-slate-800 dark:text-slate-200 flex flex-wrap items-center justify-between gap-3 animate-fade-in">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-medium">
            <span className="min-w-6 h-6 px-2 rounded-full brand-fill text-white flex items-center justify-center text-xs font-bold shrink-0">
              {selectedIds.size}
            </span>
            <span className="font-semibold text-slate-800 dark:text-slate-200">order(s) selected</span>
            {selectedIds.size < sortedOrders.length && (
              <button
                type="button"
                onClick={handleSelectAllFiltered}
                className="text-xs text-brand-700 hover:text-brand-700 dark:text-brand-400 dark:hover:text-brand-300 font-semibold underline underline-offset-2 ml-1 cursor-pointer"
              >
                Select all {sortedOrders.length} matching
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleClearSelection}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
            >
              Deselect
            </button>
            <button
              type="button"
              onClick={() => setIsBulkDeleteModalOpen(true)}
              className="px-3.5 py-1.5 text-xs font-bold rounded-lg bg-rose-600 hover:bg-rose-500 text-white flex items-center gap-1.5 shadow-sm shadow-rose-600/30 transition-all cursor-pointer active:scale-95"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Selected ({selectedIds.size})
            </button>
          </div>
        </div>
      )}

      {/* Orders Table — Desktop View (md:) */}
      <div className="hidden md:block overflow-x-auto rounded-xl border glass-card">
        <table className="w-full min-w-[850px] text-left border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              {canDeleteOrder && (
                <th className="px-3 py-3.5 w-10 text-center">
                  <input
                    type="checkbox"
                    checked={paginatedOrders.length > 0 && paginatedOrders.every((o) => selectedIds.has(o.id))}
                    onChange={handleToggleSelectAllPage}
                    className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-brand-700 focus:ring-brand-500 cursor-pointer"
                    aria-label="Select all orders on this page"
                  />
                </th>
              )}
              <th className="px-2 py-3.5 w-32.5 whitespace-nowrap">Order ID</th>
              <th className="px-2 py-3.5 min-w-28">Customer</th>
              <th className="px-2 py-3.5 min-w-24">Area / District</th>
              <th className="px-2 py-3.5 w-30 whitespace-nowrap">Step</th>
              <th className="px-2 py-3.5 w-28 whitespace-nowrap">Items</th>
              <th className="px-2 py-3.5 w-35 text-right whitespace-nowrap">Total (BDT)</th>
              <th className="px-2 py-3.5 w-30 whitespace-nowrap">Date</th>
              <th className="px-2 py-3.5 w-16 text-right whitespace-nowrap">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
            {paginatedOrders.length === 0 ? (
              <tr>
                <td colSpan={canDeleteOrder ? 9 : 8} className="text-center py-12 text-slate-400 dark:text-slate-500 font-medium">
                  No orders found.
                </td>
              </tr>
            ) : (
              paginatedOrders.map((o) => (
                <tr key={o.id} className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors ${selectedIds.has(o.id) ? "bg-brand-50/50 dark:bg-brand-900/10" : ""}`}>
                  {canDeleteOrder && (
                    <td className="px-3 py-3.5 w-10 text-center" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedIds.has(o.id)}
                        onChange={() => handleToggleRow(o.id)}
                        className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-brand-700 focus:ring-brand-500 cursor-pointer"
                        aria-label={`Select order ${o.externalOrderId || o.id}`}
                      />
                    </td>
                  )}
                  <td className="px-2 py-3.5 whitespace-nowrap">
                    <Link
                      href={`/dashboard/orders/${o.id}`}
                      className="font-semibold text-brand-700 dark:text-brand-400 hover:underline font-mono text-xs"
                    >
                      {o.externalOrderId || o.id.slice(0, 8)}
                    </Link>
                  </td>
                  <td className="px-2 py-3.5 min-w-36">
                    <Link
                      href={`/dashboard/businesses/${o.businessId}`}
                      className="font-medium text-slate-900 dark:text-slate-100 hover:text-brand-700 dark:hover:text-brand-400 transition-colors"
                    >
                      {o.businessName}
                    </Link>
                  </td>
                  <td className="px-2 py-3.5 text-slate-600 dark:text-slate-300 min-w-32">{o.businessArea}</td>
                  <td className="px-2 py-3.5 whitespace-nowrap">
                    <OrderStageSelect order={o} canUpdate={canUpdateOrder} canCancel={canCancelOrder} />
                  </td>
                  <td className="px-2 py-3.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {o.itemCount > 0 ? (
                      <span
                        title={o.items.map((i) => `${i.name} (${i.quantity})`).join(", ")}
                        className="inline-flex items-center gap-1 cursor-help"
                      >
                        {o.itemCount} line item(s)
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                        Total Only (Direct)
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-3.5 text-right font-semibold text-slate-900 dark:text-white font-mono text-xs tabular-nums whitespace-nowrap">
                    {o.totalBdt != null && o.totalBdt > 0
                      ? `BDT ${o.totalBdt.toLocaleString("en-US", { minimumFractionDigits: 2 })}`
                      : ""}
                    <BalanceLabel balance={o.balance} />
                  </td>
                  <td className="px-2 py-3.5 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {o.orderedAt ? new Date(o.orderedAt).toLocaleDateString() : <span className="text-slate-400">—</span>}
                    {o.status === "PENDING" && <NeededAt neededAt={o.neededAt} className="mt-1 w-24 whitespace-normal text-xs [&>svg]:hidden" />}
                  </td>
                  <td className="px-2 py-3.5 w-16 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={(e) => handleToggleActionMenu(e, o)}
                      className={`p-1.5 rounded-lg border transition-all ${
                        openActionOrder?.id === o.id
                          ? "bg-slate-100 dark:bg-slate-800 text-brand-700 dark:text-brand-400 border-slate-300 dark:border-slate-700 shadow-sm"
                          : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 border-transparent hover:border-slate-200 dark:hover:border-slate-700"
                      }`}
                      title="Actions"
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Orders Mobile Card View (< md) */}
      <div className="block md:hidden space-y-3">
        {paginatedOrders.length === 0 ? (
          <div className="p-8 text-center text-slate-400 dark:text-slate-500 font-medium glass-card rounded-xl border text-sm">
            No orders found.
          </div>
        ) : (
          paginatedOrders.map((o) => (
            <div
              key={o.id}
              className="p-4 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/80 shadow-xs space-y-3"
            >
              {/* Header: Order ID + Status */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {canDeleteOrder && (
                    <input
                      type="checkbox"
                      checked={selectedIds.has(o.id)}
                      onChange={() => handleToggleRow(o.id)}
                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-brand-700 focus:ring-brand-500 cursor-pointer shrink-0"
                      aria-label={`Select order ${o.externalOrderId || o.id}`}
                    />
                  )}
                  <Link
                    href={`/dashboard/orders/${o.id}`}
                    className="text-xs font-mono font-bold text-brand-700 dark:text-brand-400 hover:underline truncate"
                  >
                    #{o.externalOrderId || o.id.slice(0, 8)}
                  </Link>
                  <span className="text-slate-300 dark:text-slate-700">•</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {o.orderedAt ? new Date(o.orderedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "No date"}
                  </span>
                </div>

                <OrderStageSelect order={o} canUpdate={canUpdateOrder} canCancel={canCancelOrder} />
              </div>
              {o.status === "PENDING" && <NeededAt neededAt={o.neededAt} />}

              {/* Business Name & Area */}
              <div className="space-y-1">
                <Link
                  href={`/dashboard/businesses/${o.businessId}`}
                  className="font-bold text-sm text-slate-900 dark:text-slate-100 hover:text-brand-700 dark:hover:text-brand-400 transition-colors line-clamp-1"
                >
                  {o.businessName}
                </Link>
                <div className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                  {o.businessArea}
                </div>
              </div>

              {/* Items Summary */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between">
                <div>
                  {o.itemCount > 0 ? (
                    <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">
                      📦 {o.itemCount} line item{o.itemCount > 1 ? "s" : ""}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-400 border border-slate-200/80 dark:border-slate-700/80">
                      Total Only (Direct)
                    </span>
                  )}
                </div>

                <div className="text-right">
                  <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100">
                    {o.totalBdt != null && o.totalBdt > 0
                      ? `BDT ${o.totalBdt.toLocaleString("en-US", { minimumFractionDigits: 2 })}`
                      : "—"}
                  </div>
                  <BalanceLabel balance={o.balance} />
                </div>
              </div>

              {/* Action Buttons */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
                <Link
                  href={`/dashboard/orders/${o.id}`}
                  className="flex-1 justify-center inline-flex items-center gap-1 px-3 py-2 bg-brand-50 dark:bg-brand-500/10 hover:bg-brand-100 dark:hover:bg-brand-500/20 text-brand-700 dark:text-brand-300 font-semibold text-xs rounded-xl border border-brand-200/80 dark:border-brand-500/30 transition-all active:scale-95 shadow-2xs"
                >
                  <span>Details</span>
                  <span aria-hidden="true">→</span>
                </Link>

                <button
                  type="button"
                  onClick={(e) => handleToggleActionMenu(e, o)}
                  className={`p-2 rounded-xl border transition-all ${
                    openActionOrder?.id === o.id
                      ? "bg-slate-100 dark:bg-slate-800 text-brand-700 dark:text-brand-400 border-slate-300 dark:border-slate-700 shadow-sm"
                      : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 border-slate-200 dark:border-slate-800"
                  }`}
                  title="Actions"
                >
                  <MoreVertical className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Pagination Controls */}
      <Pagination
        currentPage={currentPage}
        totalPages={totalPages}
        totalItems={filtered.length}
        pageSize={PAGE_SIZE}
        onPageChange={setCurrentPage}
      />

      {/* Record New Order Modal */}
      {isModalOpen && (
        <ChatOrderDialog customers={businesses} onClose={() => setIsModalOpen(false)} />
      )}

      {/* Edit Order Modal */}
      <EditOrderModal
        canCancel={canCancelOrder}
        isOpen={!!editingOrder}
        onClose={() => setEditingOrder(null)}
        order={editingOrder}
        products={products}
        onSuccess={() => {
          toast.success("Order updated successfully.");
        }}
      />

      {/* ── Cancel Order Confirmation Modal ────────────────────────────────────── */}
      {cancellingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md glass-card border rounded-2xl p-6 space-y-5 text-slate-900 dark:text-slate-100">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Cancel Order #{cancellingOrder.extId || cancellingOrder.id.slice(0, 8)}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Are you sure you want to cancel this order for <strong className="text-slate-900 dark:text-white font-semibold">"{cancellingOrder.businessName}"</strong>?
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 text-xs text-amber-800 dark:text-amber-300 space-y-1.5 leading-relaxed">
              Order status will be set to <strong>CANCELLED</strong>. Historical records will be retained, and the {say("client")} will remain on the sales map.
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setCancellingOrder(null)}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-all"
              >
                Keep Order
              </button>

              <button
                type="button"
                disabled={isPending}
                onClick={confirmCancelAction}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-amber-500 hover:bg-amber-600 text-white shadow-md shadow-amber-500/25 transition-all disabled:opacity-50"
              >
                {isPending ? "Cancelling…" : "Confirm Cancellation"}
              </button>
            </div>
          </div>
        </div>
      )}


      {/* ── Bulk Delete Orders Confirmation Modal ── */}
      {isBulkDeleteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-md glass-card border rounded-2xl p-6 space-y-5 text-slate-900 dark:text-slate-100">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Bulk Delete Orders
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                  Are you sure you want to permanently delete <strong className="text-slate-900 dark:text-white font-semibold">{selectedIds.size}</strong> selected order(s)?
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-xs text-rose-700 dark:text-rose-300 space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-rose-800 dark:text-rose-200">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Permanent Deletion Warning</span>
              </div>
              <p className="leading-relaxed">
                Deleting these orders will permanently erase them and their item lines from the database. This action cannot be undone.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={isBulkDeleting}
                onClick={() => setIsBulkDeleteModalOpen(false)}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-all disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isBulkDeleting}
                onClick={confirmBulkDelete}
                className="px-4 py-2 text-xs sm:text-sm font-bold rounded-xl bg-rose-600 hover:bg-rose-500 text-white shadow-md shadow-rose-600/30 flex items-center gap-2 transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
              >
                {isBulkDeleting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    <span>Delete {selectedIds.size} Orders</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete Order Confirmation Modal ────────────────────────────────────── */}
      {deletingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md glass-card border rounded-2xl p-6 space-y-5 text-slate-900 dark:text-slate-100">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Permanently Delete Order #{deletingOrder.extId || deletingOrder.id.slice(0, 8)}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Are you sure you want to permanently delete this order for <strong className="text-slate-900 dark:text-white font-semibold">"{deletingOrder.businessName}"</strong>?
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-xs text-rose-700 dark:text-rose-300 space-y-1.5 leading-relaxed">
              <div className="font-bold flex items-center gap-1 text-rose-800 dark:text-rose-200">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Action Cannot Be Undone</span>
              </div>
              <p>
                All items in this order will be permanently removed. {say("If this is the client's only recorded order, the client's marker color on the sales map will return to")} <strong>RED</strong>.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setDeletingOrder(null)}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-all"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={isPending}
                onClick={confirmDeleteAction}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-rose-600 hover:bg-rose-700 text-white shadow-md shadow-rose-600/25 transition-all disabled:opacity-50"
              >
                {isPending ? "Deleting…" : "Delete Permanently"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating 3-Dot Action Menu Portal */}
      {mounted && openActionOrder && menuCoords && typeof document !== "undefined" && createPortal(
        <div
          ref={actionMenuRef}
          style={{
            position: "fixed",
            top: menuCoords.top !== undefined ? `${menuCoords.top}px` : undefined,
            bottom: menuCoords.bottom !== undefined ? `${menuCoords.bottom}px` : undefined,
            right: `${menuCoords.right}px`,
            zIndex: 9999,
          }}
          className="w-44 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl py-1 animate-fade-in divide-y divide-slate-100 dark:divide-slate-800/80"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="py-1">
            <Link
              href={`/dashboard/orders/${openActionOrder.id}`}
              onClick={() => {
                setOpenActionOrder(null);
                setMenuCoords(null);
              }}
              className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-center gap-2 transition-colors"
            >
              <Eye className="w-3.5 h-3.5 text-slate-400" />
              <span>View Order</span>
            </Link>

            <Link
              href={`/dashboard/businesses/${openActionOrder.businessId}`}
              onClick={() => {
                setOpenActionOrder(null);
                setMenuCoords(null);
              }}
              className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-center gap-2 transition-colors"
            >
              <Eye className="w-3.5 h-3.5 text-brand-400" />
              <span>{say("View Business")}</span>
            </Link>
          </div>

          {(canUpdateOrder || canCancelOrder || canDeleteOrder) && (
            <div className="py-1">
              {canUpdateOrder && (
                <button
                  type="button"
                  onClick={() => {
                    const target = openActionOrder;
                    setOpenActionOrder(null);
                    setMenuCoords(null);
                    setEditingOrder({
                      id: target.id,
                      externalOrderId: target.externalOrderId,
                      businessName: target.businessName,
                      businessId: target.businessId,
                      orderedAt: target.orderedAt,
                      status: target.status,
                      source: target.source,
                      totalBdt: target.totalBdt,
                      neededAt: target.neededAt,
                      items: target.items.map((i) => ({
                        id: i.id,
                        productId: i.productId || null,
                        name: i.name,
                        sourceProductName: i.name,
                        quantity: i.quantity,
                        unitPriceBdt: i.unitPriceBdt,
                        choices: i.choices,
                        note: i.note,
                      })),
                    });
                  }}
                  className="w-full px-3 py-2 text-left text-xs font-semibold text-brand-700 dark:text-brand-400 hover:bg-brand-50 dark:hover:bg-brand-500/10 flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <FileEdit className="w-3.5 h-3.5 text-brand-600 dark:text-brand-300" />
                  <span>Edit Order</span>
                </button>
              )}

              {canCancelOrder && openActionOrder.status === "PENDING" && (
                <button
                  type="button"
                  onClick={() => {
                    const target = openActionOrder;
                    setOpenActionOrder(null);
                    setMenuCoords(null);
                    setCancellingOrder({
                      id: target.id,
                      extId: target.externalOrderId,
                      businessName: target.businessName,
                    });
                  }}
                  className="w-full px-3 py-2 text-left text-xs font-semibold text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/10 flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Ban className="w-3.5 h-3.5 text-amber-500" />
                  <span>Cancel Order</span>
                </button>
              )}

              {canDeleteOrder && (
                <button
                  type="button"
                  onClick={() => {
                    const target = openActionOrder;
                    setOpenActionOrder(null);
                    setMenuCoords(null);
                    setDeletingOrder({
                      id: target.id,
                      extId: target.externalOrderId,
                      businessName: target.businessName,
                    });
                  }}
                  className="w-full px-3 py-2 text-left text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                  <span>Delete Order</span>
                </button>
              )}
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}
