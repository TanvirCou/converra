import { CheckCircle2, RotateCcw, X } from "lucide-react";
import { useCustomerWords } from "@/sales/business-type";
import { PhoneLink } from "@/sales/components/ui/PhoneLink";
import { UnifiedMapPoint } from "./BusinessMapFilters";

interface RestoreBusinessFromMapModalProps {
  business: UnifiedMapPoint | null;
  isOpen: boolean;
  isPending: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export default function RestoreBusinessFromMapModal({
  business,
  isOpen,
  isPending,
  onClose,
  onConfirm,
}: RestoreBusinessFromMapModalProps) {
  const say = useCustomerWords();
  if (!isOpen || !business) return null;

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
      <div className="w-full max-w-md glass-card border rounded-2xl p-6 space-y-5 text-slate-900 dark:text-slate-100">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-brand-50 dark:bg-brand-500/10 border border-brand-200 dark:border-brand-500/20 text-brand-700 dark:text-brand-400 flex items-center justify-center shrink-0">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {say("Re-activate / Restore Client")}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Re-activate and return this account to the active directory
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isPending}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Business summary card */}
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
              {business.name}
            </span>
            <span className="px-2 py-0.5 rounded-full font-semibold text-[11px] bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
              📁 Archived
            </span>
          </div>
          <p className="text-slate-500 dark:text-slate-400">
            {business.category} • {business.address}
          </p>
          {business.phoneRaw && (
            <p className="text-slate-500 dark:text-slate-400">
              Phone:{" "}
              <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                <PhoneLink phone={business.phoneRaw} />
              </span>
            </p>
          )}
        </div>

        {/* Helpful Info Callout */}
        <div className="p-3.5 rounded-xl bg-brand-50 dark:bg-brand-500/10 border border-brand-200 dark:border-brand-500/20 text-xs text-brand-800 dark:text-brand-300 leading-relaxed flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-brand-700 dark:text-brand-400 mt-0.5" />
          <div>
            {say("Re-activating this business")} will immediately turn its map
            marker <strong>Green (🟢 {say("Client")})</strong>. All{" "}
            <strong>{business.orderCount || 0} historical order(s)</strong>{" "}
            remain completely intact.
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            disabled={isPending}
            onClick={onClose}
            className="px-4 py-2.5 text-xs font-semibold rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-all cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={isPending}
            onClick={onConfirm}
            className="px-4 py-2.5 text-xs font-bold rounded-xl brand-fill text-white shadow-md shadow-brand-600/30 transition-all flex items-center gap-2 cursor-pointer active:scale-95 disabled:opacity-50"
          >
            {isPending ? (
              <>
                <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                <span>Restoring…</span>
              </>
            ) : (
              <>
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Confirm & Restore</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
