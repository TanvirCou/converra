import type { BoardOrder } from "@converra/shared";
import { Bell, BellOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { playOrderBell } from "@/lib/notifications";

const KEY = "converra-order-bell";

/** Whether this device rings, remembered on it. On until someone stops it. */
export function useOrderBell() {
  const [isOn, setIsOn] = useState(() => localStorage.getItem(KEY) !== "off");
  const turn = (on: boolean) => {
    localStorage.setItem(KEY, on ? "on" : "off");
    setIsOn(on);
  };
  return [isOn, turn] as const;
}

/** When the newest order was taken; empty without any. */
export const newestOrder = (orders: Pick<BoardOrder, "createdAt">[]) =>
  orders.reduce(
    (latest, { createdAt }) => (createdAt > latest ? createdAt : latest),
    "",
  );

/** Rings when an order comes in while the screen is open. */
export function OrderBell({
  orders,
  isOn,
  onTurn,
}: {
  orders: BoardOrder[];
  isOn: boolean;
  onTurn: (on: boolean) => void;
}) {
  const newest = newestOrder(orders);
  // Compared by time, so an order that is reopened does not ring again.
  const heard = useRef(newest);
  useEffect(() => {
    if (newest <= heard.current) return;
    heard.current = newest;
    if (isOn) playOrderBell();
  }, [newest, isOn]);

  // Browsers keep a page silent until someone has touched it once.
  const [isSilenced, setIsSilenced] = useState(
    () => navigator.userActivation?.hasBeenActive === false,
  );
  useEffect(() => {
    if (!isSilenced) return;
    const wake = () => setIsSilenced(false);
    window.addEventListener("pointerdown", wake);
    window.addEventListener("keydown", wake);
    return () => {
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("keydown", wake);
    };
  }, [isSilenced]);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-pressed={isOn}
        onClick={() => {
          onTurn(!isOn);
          // So they hear what to listen for.
          if (!isOn) playOrderBell();
        }}
      >
        {isOn ? <Bell /> : <BellOff />}
        {isOn ? "Sound on" : "Sound off"}
      </Button>
      <p className="text-sm text-slate-600 dark:text-slate-300">
        {!isOn
          ? "New orders come in silently."
          : isSilenced
            ? "Tap anywhere once, or the browser keeps the sound off."
            : "Rings when a new order comes in."}
      </p>
    </div>
  );
}
