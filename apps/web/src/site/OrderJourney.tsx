import { type ReactNode, useRef } from "react";
import { gsap, MOTION_OK_DESKTOP, useGSAP } from "./motion";
import { ChatPane, DeliveryPane, MapPane, OrderPane } from "./panes";

const STEPS: { title: string; body: string; pane: ReactNode }[] = [
  {
    title: "A customer sends a message",
    body: "WhatsApp, Messenger, Instagram and Telegram arrive in one shared inbox. Give the chat to a person, and leave notes that only your team can see.",
    pane: <ChatPane />,
  },
  {
    title: "Your team saves the order",
    body: "Pick the product, size and colour without leaving the chat. The price, the address and past orders sit beside the conversation.",
    pane: <OrderPane />,
  },
  {
    title: "The map shows where to go",
    body: "Every customer is on a map you can filter by area. Give nearby parcels to your own rider, with a route from where you stand.",
    pane: <MapPane />,
  },
  {
    title: "The courier reports back",
    body: "Connect your Steadfast account and each delivery status returns to its order. Nobody has to check a second website.",
    pane: <DeliveryPane />,
  },
];

/**
 * The product explained in order. On large screens the panes stack like sheets
 * of glass while the text scrolls; on phones each step carries its own pane.
 */
export function OrderJourney() {
  const root = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK_DESKTOP, () => {
        const sheets = gsap.utils.toArray<HTMLElement>("[data-sheet]");
        const steps = gsap.utils.toArray<HTMLElement>("[data-journey-step]");
        gsap.set(sheets.slice(1), { yPercent: 130, rotate: 4, autoAlpha: 0 });
        steps.slice(1).forEach((step, index) => {
          const timeline = gsap.timeline({
            defaults: { ease: "none" },
            scrollTrigger: {
              trigger: step,
              start: "top 85%",
              end: "top 40%",
              scrub: 0.6,
            },
          });
          timeline.to(sheets[index + 1], {
            yPercent: 0,
            rotate: 0,
          });
          // Solid early, so two sheets never show through each other.
          timeline.to(sheets[index + 1], { autoAlpha: 1, duration: 0.15 }, 0);
          // Sheets already on the pile sink a little further back.
          sheets.slice(0, index + 1).forEach((sheet, below) => {
            const depth = index + 1 - below;
            timeline.to(
              sheet,
              {
                y: -22 * depth,
                scale: 1 - 0.05 * depth,
                autoAlpha: [1, 1, 0.6][depth] ?? 0,
              },
              0,
            );
          });
        });
        gsap.fromTo(
          "[data-journey-line]",
          { scaleY: 0 },
          {
            scaleY: 1,
            ease: "none",
            scrollTrigger: {
              trigger: root.current,
              start: "top 55%",
              end: "bottom 65%",
              scrub: true,
            },
          },
        );
      });
    },
    { scope: root },
  );

  return (
    <div ref={root} className="mt-12 lg:grid lg:grid-cols-2 lg:gap-20">
      <ol className="relative space-y-14 lg:space-y-0">
        <span
          aria-hidden="true"
          className="absolute bottom-0 left-4 top-0 hidden w-0.5 bg-brand-700/15 lg:block dark:bg-white/10"
        >
          <span
            data-journey-line
            className="block h-full w-full origin-top bg-brand-600 dark:bg-brand-400"
          />
        </span>
        {STEPS.map((step, index) => (
          <li
            key={step.title}
            data-journey-step
            className="relative lg:flex lg:min-h-[64vh] lg:flex-col lg:justify-center lg:pl-16"
          >
            <span className="mb-3 grid h-9 w-9 place-items-center rounded-full brand-fill text-lg font-semibold text-white lg:absolute lg:left-0 lg:mb-0">
              {index + 1}
            </span>
            <h3 className="text-2xl font-semibold sm:text-3xl">{step.title}</h3>
            <p className="mt-3 max-w-md text-lg text-slate-600 dark:text-dark-text-secondary">
              {step.body}
            </p>
            <div className="glass mt-6 rounded-3xl p-5 lg:motion-safe:hidden">
              {step.pane}
            </div>
          </li>
        ))}
      </ol>
      <div className="hidden lg:motion-safe:block" aria-hidden="true">
        <div className="sticky top-[24vh] h-96">
          {STEPS.map((step) => (
            <div
              key={step.title}
              data-sheet
              className="absolute inset-x-0 top-8 origin-top"
            >
              <div className="glass mx-auto max-w-md rounded-[2rem] bg-white/95! p-7 dark:bg-dark-elevated/95!">
                {step.pane}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
