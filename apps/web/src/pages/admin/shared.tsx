import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { platformApi } from "../../lib/api/billing";

export const card = "glass-card rounded-2xl border p-5";
export const muted = "text-slate-600 dark:text-dark-text-secondary";
export const PAGE_SIZE = 25;

export const usePlans = () =>
  useQuery({ queryKey: ["platform", "plans"], queryFn: platformApi.plans });

/** Run an operator's change, then reload everything it may have touched. */
export function usePlatformMutation<Input>(
  mutationFn: (input: Input) => Promise<unknown>,
  done: string,
  onDone?: () => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => {
      toast.success(done);
      onDone?.();
      for (const key of ["platform", "billing", "site"]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
    onError: (error) => toast.error(error.message),
  });
}

/** A search box value, and the trimmed term once typing has paused. */
export function useSearch(onChange: () => void) {
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: only typing counts
  useEffect(() => {
    if (text.trim() === term) return;
    const timer = setTimeout(() => {
      setTerm(text.trim());
      onChange();
    }, 300);
    return () => clearTimeout(timer);
  }, [text]);
  return { text, setText, term };
}

export function Loading() {
  return (
    <Loader2
      className="mx-auto my-16 h-7 w-7 animate-spin"
      aria-label="Loading"
    />
  );
}

export function Failed({ message }: { message: string }) {
  return (
    <p role="alert" className={`${card} text-sm`}>
      {message}
    </p>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className={`${card} py-10 text-center ${muted}`}>{children}</p>;
}

export function Table({
  head,
  children,
}: {
  head: string[];
  children: ReactNode;
}) {
  return (
    <div className="glass-card relative overflow-x-auto rounded-2xl border">
      <table className="w-full min-w-[760px] text-left text-sm">
        <thead className={muted}>
          <tr>
            {head.map((label) => (
              <th key={label} className="px-4 py-3 font-medium">
                {label || <span className="sr-only">Actions</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="[&_td]:px-4 [&_td]:py-3 [&_tr]:border-t [&_tr]:border-brand-700/10 [&_tr]:align-top dark:[&_tr]:border-white/10">
          {children}
        </tbody>
      </table>
    </div>
  );
}

export function Pager({
  page,
  total,
  onPage,
}: {
  page: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.ceil(total / PAGE_SIZE);
  if (pages <= 1) return null;
  return (
    <div className="flex items-center gap-3 text-sm">
      <Button
        size="sm"
        variant="outline"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        Previous
      </Button>
      Page {page} of {pages}
      <Button
        size="sm"
        variant="outline"
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
      >
        Next
      </Button>
    </div>
  );
}

export function Check({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-brand-600"
      />
      <span>
        <span className="font-medium">{label}</span>
        {hint && <span className={`block text-sm ${muted}`}>{hint}</span>}
      </span>
    </label>
  );
}

export function ReasonDialog({
  open,
  title,
  hint,
  action,
  pending,
  destructive = true,
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  hint: string;
  action: string;
  pending: boolean;
  destructive?: boolean;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (open) setReason("");
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit(reason.trim());
          }}
          className="space-y-4"
        >
          <label className="block text-sm font-medium">
            Reason
            <Input
              className="mt-1 h-10"
              required
              minLength={3}
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <span className={`mt-1 block text-xs font-normal ${muted}`}>
              {hint}
            </span>
          </label>
          <Button
            type="submit"
            variant={destructive ? "destructive" : "default"}
            disabled={pending}
          >
            {action}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
