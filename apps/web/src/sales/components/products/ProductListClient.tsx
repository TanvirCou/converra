import { useState, useTransition, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "@/sales/compat/navigation";
import { hasPermission, type SalesPermissions } from "@/sales/compat/permissions";
import {
  deleteProduct,
  bulkDeleteProducts,
  archiveProduct,
  restoreProduct,
  setProductAvailable,
} from "@/sales/api";
import { isSoldOut } from "@converra/shared";
import { Pagination } from "@/sales/components/ui/Pagination";
import { formatBdt } from "@/lib/api/billing";
import { type EditableProduct, ProductForm } from "@/sales/components/products/ProductForm";
import { ProductThumb } from "@/sales/components/products/ProductThumb";
import { useToast } from "@/sales/compat/toast";
import { Trash2, Loader2, AlertTriangle, Archive as ArchiveIcon, MoreVertical, Edit, RotateCcw, CircleCheck, CircleOff } from "lucide-react";

interface ProductItem extends EditableProduct {
  isActive: boolean;
  isAvailable: boolean;
  stockQty: number | null;
  orderItemCount: number;
  createdAt: string;
}

function productStatus(p: ProductItem) {
  if (!p.isActive) return "Archived";
  if (isSoldOut(p)) return "Sold out";
  return p.stockQty === null ? "Active" : `${p.stockQty.toLocaleString("en-US")} left`;
}

export default function ProductListClient({
  initialProducts,
  userPermissions,
}: {
  initialProducts: ProductItem[];
  userPermissions: SalesPermissions;
}) {
  const router = useRouter();
  const toast = useToast();
  const canAddProduct = hasPermission(userPermissions, "canAddProduct");
  const canEditProduct = hasPermission(userPermissions, "canEditProduct");
  const canSetAvailable = hasPermission(userPermissions, "canSetAvailable");
  const canDeleteProduct = hasPermission(userPermissions, "canDeleteProduct");
  const hasActions = (product: { isActive: boolean }) =>
    canEditProduct || canDeleteProduct || (canSetAvailable && product.isActive);
  const [products, setProducts] = useState<ProductItem[]>(initialProducts);
  // Without any picture the list stays as plain as it was.
  const hasPictures = products.some((p) => p.imageUrl);

  useEffect(() => {
    setProducts(initialProducts);
  }, [initialProducts]);
  const [q, setQ] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const PAGE_SIZE = 10;

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(null);
  // Confirmation Modals State
  const [deletingProduct, setDeletingProduct] = useState<ProductItem | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [archivingProduct, setArchivingProduct] = useState<ProductItem | null>(null);
  const [restoringProduct, setRestoringProduct] = useState<ProductItem | null>(null);
  const [openActionProduct, setOpenActionProduct] = useState<ProductItem | null>(null);
  const [menuCoords, setMenuCoords] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const [mounted, setMounted] = useState(false);
  const actionMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const handleToggleActionMenu = (e: React.MouseEvent<HTMLButtonElement>, p: ProductItem) => {
    e.stopPropagation();
    if (openActionProduct?.id === p.id) {
      setOpenActionProduct(null);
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
    setOpenActionProduct(p);
  };

  // Close 3-dot action menu when clicking outside, scrolling, or resizing
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (actionMenuRef.current && !actionMenuRef.current.contains(e.target as Node)) {
        setOpenActionProduct(null);
        setMenuCoords(null);
      }
    };
    const handleScrollOrResize = () => {
      if (openActionProduct) {
        setOpenActionProduct(null);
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
  }, [openActionProduct]);

  // Transitions
  const [isPending, startTransition] = useTransition();

  const openAddModal = () => {
    setEditingProduct(null);
    setIsModalOpen(true);
  };

  const openEditModal = (p: ProductItem) => {
    setEditingProduct(p);
    setIsModalOpen(true);
  };

  const handleSaved = (name: string) => {
    setIsModalOpen(false);
    toast.success(`"${name}" saved.`);
    router.refresh();
  };

  const toggleAvailable = async (p: ProductItem) => {
    const res = await setProductAvailable(p.id, !p.isAvailable);
    if (res.error) toast.error(res.error);
    else {
      toast.success(p.isAvailable ? `"${p.name}" is sold out for now.` : `"${p.name}" is available again.`);
      router.refresh();
    }
  };

  const categories = [...new Set(products.flatMap((p) => p.category ?? []))].sort();

  const handleToggleSelectAllPage = () => {
    const pageIds = paginatedProducts.map((p) => p.id);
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
    const allIds = filtered.map((p) => p.id);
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
      const res = await bulkDeleteProducts(Array.from(selectedIds));
      if (res.error) {
        toast.error(res.error);
      } else {
        toast.success(`Successfully deleted ${res.count} product(s).`);
        setSelectedIds(new Set());
        setIsBulkDeleteModalOpen(false);
        router.refresh();
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to delete selected products.");
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const confirmDeleteAction = () => {
    if (!deletingProduct) return;
    const target = deletingProduct;
    startTransition(async () => {
      const res = await deleteProduct(target.id);
      setDeletingProduct(null);
      if (res?.error) {
        toast.error(res.error);
      } else {
        toast.success(`"${target.name}" deleted permanently.`);
        router.refresh();
      }
    });
  };

  const confirmArchiveAction = () => {
    if (!archivingProduct) return;
    const target = archivingProduct;
    startTransition(async () => {
      const res = await archiveProduct(target.id);
      setArchivingProduct(null);
      if (res?.error) {
        toast.error(res.error);
      } else {
        toast.warning(`"${target.name}" archived. Historical order prices preserved.`);
        router.refresh();
      }
    });
  };

  const handleRestore = (product: ProductItem) => {
    setRestoringProduct(product);
  };

  const confirmRestoreAction = () => {
    if (!restoringProduct) return;
    const { id, name } = restoringProduct;
    startTransition(async () => {
      const res = await restoreProduct(id);
      setRestoringProduct(null);
      if (res.error) {
        toast.error(res.error);
      } else {
        toast.success(`"${name}" restored to active catalog.`);
        router.refresh();
      }
    });
  };

  const filtered = products.filter((p) => {
    if (showArchived ? p.isActive : !p.isActive) return false;
    if (q) {
      const query = q.toLowerCase();
      const matchName = p.name.toLowerCase().includes(query);
      const matchSku = p.sku?.toLowerCase().includes(query) || false;
      if (!matchName && !matchSku) return false;
    }
    return true;
  });

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE) || 1;
  const paginatedProducts = filtered.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE
  );

  return (
    <div className="space-y-6">
      {/* Action / Search Bar */}
      <div className="glass-card border rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex-1 min-w-60">
            <input
              type="text"
              placeholder="Search products by name or SKU…"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500 transition-all shadow-sm"
            />
          </div>

          <button
            onClick={() => {
              setShowArchived(!showArchived);
              setCurrentPage(1);
            }}
            className={`px-3.5 py-2.5 rounded-lg text-sm font-medium border transition-all shadow-sm ${
              showArchived
                ? "brand-fill text-white border-brand-500"
                : "bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700"
            }`}
          >
            {showArchived ? "Showing Archived" : "Show Archived"}
          </button>

          {canAddProduct && (
            <button
              onClick={openAddModal}
              className="px-4 py-2.5 brand-fill text-white rounded-lg text-sm font-semibold shadow-sm transition-all flex items-center gap-1.5 active:scale-95 cursor-pointer"
            >
              <span>+</span> Add Product
            </button>
          )}
        </div>

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
          Showing <strong className="text-slate-900 dark:text-slate-100 font-semibold">{filtered.length}</strong> {showArchived ? "archived" : "active"} products in catalog
        </div>
      </div>


      {/* Bulk Action Bar */}
      {canDeleteProduct && selectedIds.size > 0 && (
        <div className="p-2.5 sm:p-3 rounded-xl glass-card border text-slate-800 dark:text-slate-200 flex flex-wrap items-center justify-between gap-3 animate-fade-in">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-medium">
            <span className="min-w-6 h-6 px-2 rounded-full brand-fill text-white flex items-center justify-center text-xs font-bold shrink-0">
              {selectedIds.size}
            </span>
            <span className="font-semibold text-slate-800 dark:text-slate-200">product(s) selected</span>
            {selectedIds.size < filtered.length && (
              <button
                type="button"
                onClick={handleSelectAllFiltered}
                className="text-xs text-brand-700 hover:text-brand-700 dark:text-brand-400 dark:hover:text-brand-300 font-semibold underline underline-offset-2 ml-1 cursor-pointer"
              >
                Select all {filtered.length} matching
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

      {/* Table — Desktop View (md:) */}
      <div className="hidden md:block overflow-x-auto rounded-xl border glass-card">
        <table className="w-full min-w-[700px] text-left border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              {canDeleteProduct && (
                <th className="px-3 py-3.5 w-10 text-center">
                  <input
                    type="checkbox"
                    checked={paginatedProducts.length > 0 && paginatedProducts.every((p) => selectedIds.has(p.id))}
                    onChange={handleToggleSelectAllPage}
                    className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-brand-700 focus:ring-brand-500 cursor-pointer"
                    aria-label="Select all products on this page"
                  />
                </th>
              )}
              <th className="px-5 py-3.5 min-w-50">Product Name</th>
              <th className="px-3 py-3.5 w-28 whitespace-nowrap">SKU</th>
              <th className="px-5 py-3.5 w-25 whitespace-nowrap">Price</th>
              <th className="px-5 py-3.5 w-30 whitespace-nowrap">Status</th>
              <th className="px-5 py-3.5 w-20 whitespace-nowrap">Orders</th>
              <th className="px-5 py-3.5 w-16 text-right whitespace-nowrap">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
            {paginatedProducts.length === 0 ? (
              <tr>
                <td colSpan={canDeleteProduct ? 7 : 6} className="text-center py-12 text-slate-400 dark:text-slate-500 font-medium">
                  No products found.
                </td>
              </tr>
            ) : (
              paginatedProducts.map((p) => (
                <tr key={p.id} className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors ${selectedIds.has(p.id) ? "bg-brand-50/50 dark:bg-brand-900/10" : ""}`}>
                  {canDeleteProduct && (
                    <td className="px-3 py-3.5 w-10 text-center" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedIds.has(p.id)}
                        onChange={() => handleToggleRow(p.id)}
                        className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-brand-700 focus:ring-brand-500 cursor-pointer"
                        aria-label={`Select product ${p.name}`}
                      />
                    </td>
                  )}
                  <td className="px-5 py-3.5 font-semibold text-slate-900 dark:text-white min-w-50">
                    <div className="flex items-center gap-3">
                      {hasPictures && <ProductThumb url={p.imageUrl} onExpired={router.refresh} />}
                      <div className="min-w-0">
                        {p.name}
                        <ProductDetails product={p} />
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3.5 whitespace-nowrap">
                    <code className="text-xs font-mono text-brand-700 dark:text-brand-400 bg-brand-50 dark:bg-brand-500/10 px-2 py-0.5 rounded border border-brand-200 dark:border-brand-500/20">
                      {p.sku || "—"}
                    </code>
                  </td>
                  <td className="px-5 py-3.5 text-slate-600 dark:text-slate-300 whitespace-nowrap tabular-nums"><ProductPrice product={p} /></td>
                  <td className="px-5 py-3.5 whitespace-nowrap">
                    <span
                      className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium border ${
                        p.isActive && !isSoldOut(p)
                          ? "bg-brand-50 dark:bg-brand-500/10 text-brand-700 dark:text-brand-400 border-brand-200 dark:border-brand-500/20"
                          : "bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/20"
                      }`}
                    >
                      {productStatus(p)}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 whitespace-nowrap">
                    <span className={p.orderItemCount > 0 ? "text-brand-700 dark:text-brand-400 font-medium" : "text-slate-400 dark:text-slate-500"}>
                      {p.orderItemCount.toLocaleString("en-US")}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 w-16 text-right whitespace-nowrap">
                    {hasActions(p) ? (
                      <button
                        type="button"
                        onClick={(e) => handleToggleActionMenu(e, p)}
                        className={`p-1.5 rounded-lg border transition-all cursor-pointer ${
                          openActionProduct?.id === p.id
                            ? "bg-slate-100 dark:bg-slate-800 text-brand-700 dark:text-brand-400 border-slate-300 dark:border-slate-700 shadow-sm"
                            : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 border-transparent hover:border-slate-200 dark:hover:border-slate-700"
                        }`}
                        title="Actions"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Products Mobile Cards View (< md) */}
      <div className="block md:hidden space-y-3">
        {paginatedProducts.length === 0 ? (
          <div className="p-8 text-center text-slate-400 dark:text-slate-500 font-medium glass-card rounded-xl border text-sm">
            No products found.
          </div>
        ) : (
          paginatedProducts.map((p) => (
            <div
              key={p.id}
              className="p-4 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/80 shadow-xs space-y-3"
            >
              {/* Header: SKU & Status */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {canDeleteProduct && (
                    <input
                      type="checkbox"
                      checked={selectedIds.has(p.id)}
                      onChange={() => handleToggleRow(p.id)}
                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-brand-700 focus:ring-brand-500 cursor-pointer shrink-0"
                      aria-label={`Select product ${p.name}`}
                    />
                  )}
                  <code className="text-xs font-mono text-brand-700 dark:text-brand-400 bg-brand-50 dark:bg-brand-500/10 px-2.5 py-0.5 rounded-md border border-brand-200/60 dark:border-brand-500/20">
                  {p.sku || "NO-SKU"}
                </code>
                </div>

                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${
                    p.isActive && !isSoldOut(p)
                      ? "bg-brand-50 dark:bg-brand-500/10 text-brand-700 dark:text-brand-400 border-brand-200 dark:border-brand-500/20"
                      : "bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/20"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      p.isActive && !isSoldOut(p) ? "bg-brand-500" : "bg-amber-500"
                    }`}
                  />
                  {productStatus(p)}
                </span>
              </div>

              {/* Product Name */}
              <div className="flex items-center gap-3">
                {hasPictures && <ProductThumb url={p.imageUrl} className="size-12" onExpired={router.refresh} />}
                <div className="min-w-0">
                  <div className="font-bold text-base text-slate-900 dark:text-white line-clamp-1">
                    {p.name}
                  </div>
                  <ProductDetails product={p} />
                </div>
              </div>

              {/* Unit & Order References */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                <div>
                  <span className="font-semibold text-slate-800 dark:text-slate-200"><ProductPrice product={p} /></span>
                </div>

                <div>
                  {p.orderItemCount > 0 ? (
                    <span className="text-brand-700 dark:text-brand-400 font-medium">
                      📦 {p.orderItemCount} order line{p.orderItemCount > 1 ? "s" : ""}
                    </span>
                  ) : (
                    <span className="text-slate-400">Not ordered yet</span>
                  )}
                </div>
              </div>

              {/* Actions */}
              {hasActions(p) && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
                  {canEditProduct && (
                  <button
                    type="button"
                    onClick={() => openEditModal(p)}
                    className="flex-1 justify-center inline-flex items-center gap-1 px-3 py-2 bg-brand-50 dark:bg-brand-500/10 hover:bg-brand-100 dark:hover:bg-brand-500/20 text-brand-700 dark:text-brand-300 font-semibold text-xs rounded-xl border border-brand-200/80 dark:border-brand-500/30 transition-all active:scale-95 shadow-2xs"
                  >
                    <Edit className="w-3.5 h-3.5" />
                    <span>Edit Product</span>
                  </button>
                  )}

                  <button
                    type="button"
                    onClick={(e) => handleToggleActionMenu(e, p)}
                    className={`p-2 rounded-xl border transition-all cursor-pointer ${
                      openActionProduct?.id === p.id
                        ? "bg-slate-100 dark:bg-slate-800 text-brand-700 dark:text-brand-400 border-slate-300 dark:border-slate-700 shadow-sm"
                        : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 border-slate-200 dark:border-slate-800"
                    }`}
                    title="Actions"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>
                </div>
              )}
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

      {isModalOpen && (
        <ProductForm
          product={editingProduct}
          categories={categories}
          onClose={() => setIsModalOpen(false)}
          onSaved={handleSaved}
        />
      )}

      {/* ── Archive Confirmation Modal ─────────────────────────────────────── */}
      {archivingProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md glass-card border rounded-2xl p-6 space-y-5 text-slate-900 dark:text-slate-100">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <ArchiveIcon className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Archive Product
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Are you sure you want to archive <strong className="text-slate-900 dark:text-white font-semibold">"{archivingProduct.name}"</strong>?
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 text-xs text-amber-800 dark:text-amber-300 space-y-1.5 leading-relaxed">
              Archiving hides this product from the active catalog and new order entry. Historical orders ({archivingProduct.orderItemCount} order line(s)) will preserve their recorded prices, and you can restore it anytime using <strong>"Show Archived"</strong>.
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setArchivingProduct(null)}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-all"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={isPending}
                onClick={confirmArchiveAction}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-amber-500 hover:bg-amber-600 text-white shadow-md shadow-amber-500/25 transition-all disabled:opacity-50"
              >
                {isPending ? "Archiving..." : "Archive Product"}
              </button>
            </div>
          </div>
        </div>
      )}


      {/* ── Bulk Delete Products Confirmation Modal ── */}
      {isBulkDeleteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-md glass-card border rounded-2xl p-6 space-y-5 text-slate-900 dark:text-slate-100">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Bulk Delete Products
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                  Are you sure you want to permanently delete <strong className="text-slate-900 dark:text-white font-semibold">{selectedIds.size}</strong> selected product(s)?
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-xs text-rose-700 dark:text-rose-300 space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-rose-800 dark:text-rose-200">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Permanent Deletion Notice</span>
              </div>
              <p className="leading-relaxed">
                Products not referenced in any past orders will be permanently deleted. Products linked to past orders cannot be hard deleted to preserve invoice integrity (they should be archived instead).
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
                    <span>Delete {selectedIds.size} Products</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete Confirmation Modal ─────────────────────────────────────── */}
      {deletingProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md glass-card border rounded-2xl p-6 space-y-5 text-slate-900 dark:text-slate-100">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Delete Product
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Are you sure you want to permanently delete <strong className="text-slate-900 dark:text-white font-semibold">"{deletingProduct.name}"</strong>?
                </p>
              </div>
            </div>

            {deletingProduct.orderItemCount > 0 ? (
              <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-xs text-rose-700 dark:text-rose-300 space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold text-rose-800 dark:text-rose-200">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>Referenced in {deletingProduct.orderItemCount} Historical Order Line(s)</span>
                </div>
                <p className="leading-relaxed">
                  Hard delete is restricted because historical orders reference this product. To preserve invoice records, please archive this product instead.
                </p>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-xs text-slate-600 dark:text-slate-300">
                This action cannot be undone. This product record will be permanently deleted from the database.
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setDeletingProduct(null)}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-all"
              >
                Cancel
              </button>

              {deletingProduct.orderItemCount > 0 ? (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => {
                    const p = deletingProduct;
                    setDeletingProduct(null);
                    setArchivingProduct(p);
                  }}
                  className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-amber-500 hover:bg-amber-600 text-white shadow-md shadow-amber-500/25 transition-all"
                >
                  Archive Instead
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={confirmDeleteAction}
                  className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-rose-600 hover:bg-rose-700 text-white shadow-md shadow-rose-600/25 transition-all disabled:opacity-50"
                >
                  {isPending ? "Deleting..." : "Delete Permanently"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Restore Confirmation Modal ──────────────────────────────────────── */}
      {restoringProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md glass-card border rounded-2xl p-6 space-y-5 text-slate-900 dark:text-slate-100">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-brand-50 dark:bg-brand-500/10 border border-brand-200 dark:border-brand-500/20 text-brand-700 dark:text-brand-400 flex items-center justify-center shrink-0">
                <ArchiveIcon className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Restore Product
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Restore <strong className="text-slate-900 dark:text-white font-semibold">"{restoringProduct.name}"</strong> to the active catalog?
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-brand-50 dark:bg-brand-500/10 border border-brand-200 dark:border-brand-500/20 text-xs text-brand-800 dark:text-brand-300 leading-relaxed">
              This product will become available again for new orders. All {restoringProduct.orderItemCount} existing order line(s) and their historical prices remain untouched.
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setRestoringProduct(null)}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-all"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={isPending}
                onClick={confirmRestoreAction}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl brand-fill text-white shadow-md shadow-brand-600/25 transition-all disabled:opacity-50"
              >
                {isPending ? "Restoring..." : "Restore Product"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating 3-Dot Action Menu Portal */}
      {mounted && openActionProduct && menuCoords && typeof document !== "undefined" && createPortal(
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
          {canEditProduct && (
          <div className="py-1">
            <button
              type="button"
              onClick={() => {
                const target = openActionProduct;
                setOpenActionProduct(null);
                setMenuCoords(null);
                openEditModal(target);
              }}
              className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Edit className="w-3.5 h-3.5 text-brand-600 dark:text-brand-300" />
              <span>Edit Product</span>
            </button>
          </div>
          )}

          <div className="py-1">
            {canSetAvailable && openActionProduct.isActive && (
              <button
                type="button"
                onClick={() => {
                  const target = openActionProduct;
                  setOpenActionProduct(null);
                  setMenuCoords(null);
                  void toggleAvailable(target);
                }}
                className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 transition-colors cursor-pointer"
              >
                {openActionProduct.isAvailable ? <CircleOff className="w-3.5 h-3.5" /> : <CircleCheck className="w-3.5 h-3.5" />}
                <span>{openActionProduct.isAvailable ? "Sold out for now" : "Available again"}</span>
              </button>
            )}

            {canEditProduct && (openActionProduct.isActive ? (
              <button
                type="button"
                onClick={() => {
                  const target = openActionProduct;
                  setOpenActionProduct(null);
                  setMenuCoords(null);
                  setArchivingProduct(target);
                }}
                className="w-full px-3 py-2 text-left text-xs font-semibold text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/10 flex items-center gap-2 transition-colors cursor-pointer"
              >
                <ArchiveIcon className="w-3.5 h-3.5 text-amber-500" />
                <span>Archive</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  const target = openActionProduct;
                  setOpenActionProduct(null);
                  setMenuCoords(null);
                  handleRestore(target);
                }}
                className="w-full px-3 py-2 text-left text-xs font-semibold text-brand-700 dark:text-brand-400 hover:bg-brand-50 dark:hover:bg-brand-500/10 flex items-center gap-2 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-brand-600 dark:text-brand-300" />
                <span>Restore</span>
              </button>
            ))}

            {canDeleteProduct && (
              <button
                type="button"
                onClick={() => {
                  const target = openActionProduct;
                  setOpenActionProduct(null);
                  setMenuCoords(null);
                  setDeletingProduct(target);
                }}
                className="w-full px-3 py-2 text-left text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                <span>Delete</span>
              </button>
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

function ProductPrice({ product }: { product: ProductItem }) {
  if (product.priceBdt === null) return <>—</>;
  return (
    <>
      {formatBdt(product.priceBdt)}
      {product.unit && ` / ${product.unit}`}
    </>
  );
}

/** Section, options and wholesale price, when the product has them. */
function ProductDetails({ product }: { product: ProductItem }) {
  const parts = [
    product.category,
    ...product.options.map((o) => `${o.name}: ${o.choices.map((c) => c.name).join(", ")}`),
    product.wholesalePriceBdt !== null &&
      `${formatBdt(product.wholesalePriceBdt)} from ${product.wholesaleMinQty}${product.unit ? ` ${product.unit}` : ""}`,
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return (
    <span className="mt-0.5 block text-xs font-normal text-slate-500 dark:text-slate-400">
      {parts.join("; ")}
    </span>
  );
}
