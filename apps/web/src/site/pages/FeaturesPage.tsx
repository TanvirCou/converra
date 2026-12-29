import {
  Bot,
  FileSpreadsheet,
  History,
  KeyRound,
  Megaphone,
  UsersRound,
} from "lucide-react";
import type { ReactNode } from "react";
import { Reveal } from "../motion";
import { ChatPane, DeliveryPane, MapPane, OrderPane } from "../panes";
import {
  container,
  muted,
  PageIntro,
  StartBanner,
  usePageMeta,
} from "../SiteLayout";

const AREAS: {
  id: string;
  title: string;
  body: string;
  points: string[];
  pane: ReactNode;
}[] = [
  {
    id: "inbox",
    title: "Shared inbox",
    body: "Several people answer the same number without stepping on each other.",
    points: [
      "WhatsApp, Messenger, Instagram and Telegram together",
      "Assign a chat, leave a private note, mark it resolved",
      "Quick replies, scheduled messages and labels",
      "Search across every conversation",
    ],
    pane: <ChatPane />,
  },
  {
    id: "orders",
    title: "Customers, products and orders",
    body: "The order book your whole team shares, linked to the chat it came from.",
    points: [
      "One page per customer with contacts and past orders",
      "Products with pictures, sizes, colours and stock",
      "Order status from pending to delivered or returned",
      "Dashboard of sales by day, area and status",
    ],
    pane: <OrderPane />,
  },
  {
    id: "map",
    title: "Territory map",
    body: "See where your customers are and plan the day around them.",
    points: [
      "Customers on a map, filtered by area and status",
      "Routes and travel time from where you are",
      "Find nearby shops to supply and add them in one step",
      "Works with Google Maps or Geoapify",
    ],
    pane: <MapPane />,
  },
  {
    id: "delivery",
    title: "Courier booking and status",
    body: "Send an order to Steadfast in one click. Its updates return to the order, so everyone gives the same answer.",
    points: [
      "Connect with your own Steadfast keys",
      "The parcel is filled in from the order, with the amount to collect",
      "Status by webhook, and checked every day at 5 PM",
      "Your keys are encrypted and never shown again",
    ],
    pane: <DeliveryPane />,
  },
];

const MORE: [typeof Bot, string, string][] = [
  [
    Megaphone,
    "Broadcasts",
    "Send one message to a chosen list, at a pace you set, and see who received it.",
  ],
  [
    Bot,
    "AI replies",
    "Let AI suggest or send answers from the instructions you write. Your team can step in at any time.",
  ],
  [
    FileSpreadsheet,
    "Import and export",
    "Bring customers and orders in from Excel or CSV. Check each row before it is saved.",
  ],
  [
    UsersRound,
    "Roles and permissions",
    "Choose who may export, broadcast, manage orders or see the dashboard.",
  ],
  [History, "Activity log", "See who changed what, and when."],
  [
    KeyRound,
    "Separate data",
    "Each workspace has its own part of the database. Connection keys are encrypted.",
  ],
];

export function FeaturesPage() {
  usePageMeta(
    "Features | Converra",
    "Shared inbox, order book, territory map, courier status, broadcasts and AI replies in one workspace.",
  );
  return (
    <>
      <PageIntro title="Everything between hello and delivered">
        <p>
          Use the inbox alone, or turn on the sales tools when your team is
          ready for them.
        </p>
      </PageIntro>

      <nav aria-label="On this page" className={container}>
        <ul className="flex flex-wrap gap-2">
          {AREAS.map((area) => (
            <li key={area.id}>
              <a
                href={`#${area.id}`}
                className="glass-card inline-flex h-10 items-center rounded-full border px-4 font-medium hover:underline"
              >
                {area.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className={`${container} mt-16 space-y-24`}>
        {AREAS.map((area, index) => (
          <section
            key={area.id}
            id={area.id}
            className="grid scroll-mt-28 items-center gap-8 lg:grid-cols-2 lg:gap-16"
          >
            <div className={index % 2 ? "lg:order-2" : ""}>
              <h2 className="text-3xl font-semibold sm:text-4xl">
                {area.title}
              </h2>
              <p className={`mt-3 text-xl ${muted}`}>{area.body}</p>
              <ul className="mt-6 space-y-3">
                {area.points.map((point) => (
                  <li key={point} className="flex gap-3">
                    <span
                      aria-hidden="true"
                      className="mt-[0.6em] h-2 w-2 shrink-0 rounded-full bg-marigold-400"
                    />
                    {point}
                  </li>
                ))}
              </ul>
            </div>
            <Reveal className="rounded-[2.5rem] bg-brand-600/10 p-5 sm:p-10 dark:bg-brand-400/10">
              <div
                className="glass mx-auto max-w-md rounded-3xl p-6"
                aria-hidden="true"
              >
                {area.pane}
              </div>
            </Reveal>
          </section>
        ))}
      </div>

      <section className={`${container} mt-28`}>
        <h2 className="text-3xl font-semibold sm:text-4xl">
          Also in every workspace
        </h2>
        <p className={`mt-3 text-lg ${muted}`}>
          Broadcasts, imports and AI replies depend on your plan.
        </p>
        <dl className="mt-10 grid gap-x-12 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
          {MORE.map(([Icon, title, body]) => (
            <div key={title}>
              <dt className="flex items-center gap-2.5 text-xl font-semibold">
                <Icon
                  className="h-5 w-5 text-brand-600 dark:text-brand-300"
                  aria-hidden="true"
                />
                {title}
              </dt>
              <dd className={`mt-2 ${muted}`}>{body}</dd>
            </div>
          ))}
        </dl>
      </section>
      <StartBanner />
    </>
  );
}
