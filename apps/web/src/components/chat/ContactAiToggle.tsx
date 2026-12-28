import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, BotOff, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useWorkspace } from "@/contexts/workspace-context";
import {
  getContactAiStatus,
  pauseContactAi,
  resumeContactAi,
} from "@/lib/api/ai-agent";
import { useSubscription } from "@/lib/api/billing";
import { cn } from "@/lib/utils";

export const contactAiStatusKey = (contactId: string) =>
  ["contact-ai-status", contactId] as const;

/**
 * Shows whether the AI may reply in this chat and lets an agent pause or
 * resume it. The AI also pauses itself when an agent replies.
 */
export function ContactAiToggle({ contactId }: { contactId: string }) {
  const queryClient = useQueryClient();
  const { activeWorkspace, can } = useWorkspace();
  const subscription = useSubscription(activeWorkspace?.id).data;
  const included =
    can("can_send_messages") &&
    (subscription?.features.includes("ai_agent") ?? false);
  const { data } = useQuery({
    queryKey: contactAiStatusKey(contactId),
    queryFn: () => getContactAiStatus(contactId),
    enabled: included,
    staleTime: 15_000,
  });
  const isPaused = data?.isPaused ?? false;

  const mutation = useMutation({
    mutationFn: () =>
      isPaused ? resumeContactAi(contactId) : pauseContactAi(contactId),
    onSuccess: (result) => {
      queryClient.setQueryData(
        contactAiStatusKey(contactId),
        (old: unknown) => ({
          ...(old as object),
          isPaused: result.isPaused,
          tags: result.tags,
        }),
      );
      toast.success(
        result.isPaused
          ? "AI paused for this chat"
          : "AI resumed for this chat",
      );
    },
    onError: () => toast.error("Could not change the AI for this chat"),
  });

  if (!included || !data) return null;
  const label = isPaused ? "AI paused" : "AI on";

  return (
    <button
      type="button"
      onClick={() => mutation.mutate()}
      disabled={mutation.isPending}
      aria-pressed={!isPaused}
      aria-label={
        isPaused
          ? "Resume AI replies in this chat"
          : "Pause AI replies in this chat"
      }
      title={
        isPaused
          ? "Resume AI replies in this chat"
          : "Pause AI replies in this chat"
      }
      className={cn(
        "flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold transition-colors disabled:opacity-60 md:px-3",
        isPaused
          ? "bg-amber-100 text-amber-800 hover:bg-amber-200 dark:bg-amber-500/15 dark:text-amber-300"
          : "bg-brand-100 text-brand-800 hover:bg-brand-200 dark:bg-brand-500/15 dark:text-brand-300",
      )}
    >
      {mutation.isPending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      ) : isPaused ? (
        <BotOff className="size-4" aria-hidden="true" />
      ) : (
        <Bot className="size-4" aria-hidden="true" />
      )}
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}
