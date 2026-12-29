import { Package } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

/** The picture of a product, or a plain box when it has none. */
export function ProductThumb({
  url,
  className,
  onExpired,
}: {
  url: string | null | undefined;
  className?: string;
  /** Links to pictures last a few minutes. Asks for the data again. */
  onExpired?: () => void;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const frame = cn(
    "size-10 shrink-0 rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800",
    className,
  );
  if (url && url !== broken) {
    return (
      <img
        src={url}
        alt=""
        className={cn(frame, "object-cover")}
        onError={() => {
          setBroken(url);
          if (onExpired && mayAskAgain()) onExpired();
        }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        frame,
        "grid place-items-center text-slate-400 dark:text-slate-500",
      )}
    >
      <Package className="size-1/2" />
    </span>
  );
}

let askedAt = 0;
/** At most once a minute, so a picture that is gone does not ask forever. */
function mayAskAgain() {
  if (Date.now() - askedAt < 60_000) return false;
  askedAt = Date.now();
  return true;
}
