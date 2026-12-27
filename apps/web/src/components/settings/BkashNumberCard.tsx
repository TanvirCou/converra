import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Save, Wallet } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useParams } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getBkashNumber, saveBkashNumber } from "@/lib/api/ai-agent";

export function BkashNumberCard() {
  const { workspaceId } = useParams();
  const queryClient = useQueryClient();
  const queryKey = ["ai-bkash-number", workspaceId];
  const { data, isPending, isError, refetch } = useQuery({
    queryKey,
    queryFn: getBkashNumber,
  });
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? data ?? "";

  const save = useMutation({
    mutationFn: saveBkashNumber,
    onSuccess: (saved) => {
      queryClient.setQueryData(queryKey, saved);
      // Invoices and order summaries show it too.
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      setDraft(null);
      toast.success(saved ? "bKash number saved." : "bKash number removed.");
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(value);
  };

  return (
    <form
      onSubmit={submit}
      className="space-y-4 rounded-2xl border glass-card p-5 sm:p-6"
    >
      <div className="flex items-start gap-3 sm:items-center">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e7f7f3] text-brand-700 dark:bg-brand-500/10 dark:text-brand-400">
          <Wallet className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <h4 className="text-base font-semibold text-slate-900 dark:text-dark-text-primary">
            Your bKash number
          </h4>
          <p className="text-xs text-[#637571] dark:text-dark-text-secondary">
            Customers see it on invoices and order summaries, and the AI gives
            it for the courier advance. It applies to the whole workspace.
          </p>
        </div>
      </div>

      {isError ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <p role="alert" className="text-red-700 dark:text-red-300">
            The saved number could not be loaded.
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => refetch()}
          >
            Try again
          </Button>
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor="bkash-number" className="text-xs font-semibold">
            bKash number
          </Label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Input
              id="bkash-number"
              inputMode="tel"
              autoComplete="off"
              maxLength={30}
              placeholder="01XXXXXXXXX"
              value={value}
              disabled={isPending || save.isPending}
              aria-invalid={save.isError}
              aria-describedby="bkash-number-help"
              onChange={(event) => {
                setDraft(event.target.value);
                save.reset();
              }}
              className="rounded-xl sm:max-w-xs"
            />
            <Button
              type="submit"
              disabled={isPending || save.isPending || value === (data ?? "")}
              className="gap-1.5 rounded-xl brand-fill text-white"
            >
              {save.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              Save number
            </Button>
          </div>
          {save.isError ? (
            <p
              id="bkash-number-help"
              role="alert"
              className="text-xs text-red-700 dark:text-red-300"
            >
              {save.error.message}
            </p>
          ) : (
            <p
              id="bkash-number-help"
              className="text-xs text-[#637571] dark:text-dark-text-secondary"
            >
              {data || isPending
                ? "Check it twice: customers send money here."
                : "No number saved yet. The AI tells customers that your team will send it."}
            </p>
          )}
        </div>
      )}
    </form>
  );
}
