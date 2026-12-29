import { isForLater, isPastNeed, neededLabel, shopDay } from "@converra/shared";
import { CalendarClock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** When an open order is needed. In amber once that time has passed. */
export function NeededAt({
  neededAt,
  now = Date.now(),
  className,
}: {
  neededAt: string | null;
  now?: number;
  className?: string;
}) {
  if (!neededAt) return null;
  const isLate = isPastNeed(neededAt, now);
  return (
    <p
      className={cn(
        "flex items-center gap-1.5 text-sm font-semibold",
        isLate
          ? "text-amber-700 dark:text-amber-400"
          : "text-brand-700 dark:text-brand-300",
        className,
      )}
    >
      <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
      {neededLabel(neededAt, now)}
      {isLate && ", late"}
    </p>
  );
}

/** A day and a time as typed. Both empty: as soon as possible. */
export interface NeededDraft {
  day: string;
  time: string;
}

export const toNeededDraft = (neededAt: string | null): NeededDraft => ({
  day: neededAt?.slice(0, 10) ?? "",
  time: neededAt?.slice(11) ?? "",
});

/** Null without a day: a time alone says nothing. */
export const fromNeededDraft = ({ day, time }: NeededDraft): string | null =>
  day ? [day, time].filter(Boolean).join("T") : null;

export function NeededFields({
  value,
  onChange,
}: {
  value: NeededDraft;
  onChange: (value: NeededDraft) => void;
}) {
  const neededAt = fromNeededDraft(value);
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="date"
          aria-label="Day it is needed"
          className="w-44"
          value={value.day}
          min={shopDay()}
          onChange={(event) => onChange({ ...value, day: event.target.value })}
        />
        <Input
          type="time"
          aria-label="Time it is needed (optional)"
          className="w-36"
          disabled={!value.day}
          value={value.time}
          onChange={(event) => onChange({ ...value, time: event.target.value })}
        />
      </div>
      {neededAt && (
        <p
          className={cn(
            "text-xs",
            isPastNeed(neededAt)
              ? "text-amber-700 dark:text-amber-400"
              : "text-slate-500 dark:text-slate-400",
          )}
        >
          {isPastNeed(neededAt)
            ? "This time has passed."
            : isForLater(neededAt)
              ? `${neededLabel(neededAt)}. It waits under “Later” until that day.`
              : neededLabel(neededAt)}
        </p>
      )}
    </div>
  );
}
