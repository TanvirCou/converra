import { Check } from "lucide-react";
import { useRef } from "react";
import { gsap, MOTION_OK, MOTION_OK_DESKTOP, useGSAP } from "./motion";
import { ChatPane, OrderPane } from "./panes";
import { TerritoryMap } from "./TerritoryMap";

/**
 * One order's life, played once: a customer writes, the order fills in, the route
 * draws across the town and the delivery is confirmed.
 */
export function HeroScene() {
  const root = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        const total = root.current?.querySelector("[data-total]");
        const count = { value: 0 };
        gsap
          .timeline({ defaults: { ease: "power3.out", duration: 0.7 } })
          .from("[data-pane=chat]", { y: 60, autoAlpha: 0, rotate: -3 })
          .from(
            "[data-step=in]",
            {
              scale: 0.7,
              autoAlpha: 0,
              transformOrigin: "0% 0%",
              ease: "back.out(1.6)",
              duration: 0.5,
            },
            "-=0.2",
          )
          .from(
            "[data-step=out]",
            {
              scale: 0.7,
              autoAlpha: 0,
              transformOrigin: "100% 0%",
              ease: "back.out(1.6)",
              duration: 0.5,
            },
            "+=0.35",
          )
          .from(
            "[data-pane=order]",
            { x: 60, y: 30, autoAlpha: 0, rotate: 3 },
            "+=0.1",
          )
          .from(
            "[data-step=line]",
            { x: 18, autoAlpha: 0, stagger: 0.18, duration: 0.45 },
            "-=0.25",
          )
          .to(
            count,
            {
              value: 4230,
              duration: 0.9,
              ease: "power2.out",
              onUpdate: () => {
                if (total)
                  total.textContent = Math.round(count.value).toLocaleString(
                    "en-US",
                  );
              },
            },
            "<",
          )
          .fromTo(
            "[data-route]",
            { strokeDasharray: 1, strokeDashoffset: 1 },
            { strokeDashoffset: 0, duration: 1.8, ease: "power1.inOut" },
            "-=0.6",
          )
          .from(
            "[data-stop]",
            {
              scale: 0,
              transformOrigin: "50% 50%",
              ease: "back.out(2.4)",
              stagger: 0.3,
              duration: 0.5,
            },
            "<0.35",
          )
          .from(
            "[data-pane=done]",
            { scale: 0.6, autoAlpha: 0, ease: "back.out(1.8)", duration: 0.55 },
            "-=0.35",
          );
      });
      // The panes float at different depths as the pointer crosses the scene.
      mm.add(`${MOTION_OK_DESKTOP} and (hover: hover)`, () => {
        const movers = gsap.utils
          .toArray<HTMLElement>("[data-depth]", root.current)
          .map((element) => ({
            depth: Number(element.dataset.depth),
            x: gsap.quickTo(element, "x", { duration: 0.9, ease: "power3" }),
            y: gsap.quickTo(element, "y", { duration: 0.9, ease: "power3" }),
          }));
        const move = (event: PointerEvent) => {
          const x = event.clientX / window.innerWidth - 0.5;
          const y = event.clientY / window.innerHeight - 0.5;
          for (const mover of movers) {
            mover.x(x * mover.depth);
            mover.y(y * mover.depth);
          }
        };
        window.addEventListener("pointermove", move);
        return () => window.removeEventListener("pointermove", move);
      });
    },
    { scope: root },
  );

  return (
    <div
      ref={root}
      role="img"
      aria-label="A customer sends a message, the team saves the order, a route is drawn on the map and the order is delivered."
      className="relative mx-auto h-[31rem] w-full max-w-xl sm:h-[34rem]"
    >
      <div className="absolute -inset-x-6 inset-y-0 overflow-hidden rounded-[2.5rem] bg-brand-100/80 sm:inset-x-0 dark:bg-brand-950/70">
        <TerritoryMap route className="h-full w-full" />
      </div>
      <div
        data-depth="-26"
        className="absolute left-0 top-6 w-[17.5rem] sm:left-[-1.5rem] sm:w-80"
      >
        <div data-pane="chat" className="glass rounded-3xl p-5">
          <ChatPane />
        </div>
      </div>
      <div
        data-depth="34"
        className="absolute bottom-16 right-0 w-[17.5rem] sm:right-[-1rem] sm:w-[21rem]"
      >
        <div data-pane="order" className="glass rounded-3xl p-5">
          <OrderPane />
        </div>
      </div>
      <div data-depth="-48" className="absolute bottom-3 left-4 sm:left-6">
        <p
          data-pane="done"
          className="glass flex items-center gap-2 rounded-full py-2 pl-2 pr-4 font-medium"
        >
          <span className="grid h-7 w-7 place-items-center rounded-full brand-fill text-white">
            <Check className="h-4 w-4" />
          </span>
          Delivered this morning
        </p>
      </div>
    </div>
  );
}
