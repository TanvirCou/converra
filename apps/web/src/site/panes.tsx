import { Check, MapPin, Package, Truck, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { TerritoryMap } from "./TerritoryMap";

/** Small, working-looking pieces of the product, used on glass around the site. */

const muted = "text-slate-600 dark:text-dark-text-secondary";

export function ChatPane({ className = "" }: { className?: string }) {
  return (
    <div className={`text-[0.95rem] leading-snug ${className}`}>
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full brand-fill font-semibold text-white">
          N
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Nusrat Jahan</p>
          <p className={`text-sm ${muted}`}>WhatsApp, assigned to Nadia</p>
        </div>
      </div>
      <p
        data-step="in"
        className="mt-4 w-fit max-w-[85%] rounded-2xl rounded-tl-md bg-white px-3.5 py-2.5 shadow-sm dark:bg-dark-tertiary"
      >
        Two teal kurtis in M and the tan bag please. Can they come tomorrow?
      </p>
      <p
        data-step="out"
        className="ml-auto mt-2.5 w-fit max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-3.5 py-2.5 text-white"
      >
        Yes, all in stock. Booked for tomorrow morning.
      </p>
    </div>
  );
}

const LINES = [
  ["Block print kurti, M", "2", "৳2,580"],
  ["Shoulder bag, tan", "1", "৳1,650"],
];

export function OrderPane({ className = "" }: { className?: string }) {
  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 font-semibold">
          <UserRound className="h-4.5 w-4.5" aria-hidden="true" /> Nusrat Jahan
        </p>
        <span className="rounded-full bg-marigold-300/50 px-2.5 py-0.5 text-sm font-medium text-marigold-700 dark:bg-marigold-400/20 dark:text-marigold-300">
          New order
        </span>
      </div>
      <table className="mt-3 w-full text-left text-[0.95rem]">
        <thead className="sr-only">
          <tr>
            <th>Product</th>
            <th>Quantity</th>
            <th>Total</th>
          </tr>
        </thead>
        <tbody>
          {LINES.map(([name, quantity, total]) => (
            <tr
              key={name}
              data-step="line"
              className="border-b border-brand-700/10 dark:border-white/10"
            >
              <td className="py-2 pr-2">{name}</td>
              <td className={`py-2 pr-3 text-right tabular-nums ${muted}`}>
                {quantity}
              </td>
              <td className="py-2 text-right tabular-nums">{total}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 flex items-baseline justify-between">
        <span className={muted}>Total</span>
        <span className="text-xl font-semibold tabular-nums">
          ৳<span data-total>4,230</span>
        </span>
      </p>
    </div>
  );
}

export function MapPane({ className = "" }: { className?: string }) {
  return (
    <div className={className}>
      <div className="relative overflow-hidden rounded-xl bg-brand-100 dark:bg-brand-950">
        <TerritoryMap route className="h-56 w-full sm:h-64" />
        <span className="absolute left-[56%] top-[14%] flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-sm font-medium shadow-md dark:bg-dark-tertiary">
          <MapPin className="h-4 w-4 text-brand-600 dark:text-brand-300" />
          Nusrat Jahan
        </span>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3 text-[0.95rem]">
        <p className="font-semibold">4 stops on this route</p>
        <p className={muted}>9.2 km</p>
      </div>
    </div>
  );
}

export function DeliveryPane({ className = "" }: { className?: string }) {
  const steps: [string, ReactNode][] = [
    ["Order packed", <Package key="p" className="h-4 w-4" />],
    ["With Steadfast", <Truck key="t" className="h-4 w-4" />],
    ["Delivered and paid", <Check key="c" className="h-4 w-4" />],
  ];
  return (
    <div className={className}>
      <p className="font-semibold">Order for Nusrat Jahan</p>
      <ol className="mt-4">
        {steps.map(([label, icon], index) => (
          <li
            key={label}
            data-step="status"
            className="relative flex gap-3 pb-5 last:pb-0"
          >
            {index < steps.length - 1 && (
              <span
                aria-hidden="true"
                className="absolute left-[1.05rem] top-9 h-[calc(100%-2.25rem)] w-0.5 bg-brand-500/50"
              />
            )}
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full brand-fill text-white">
              {icon}
            </span>
            <span className="pt-1.5">{label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
