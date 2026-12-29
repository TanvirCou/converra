import { Link } from "react-router";
import { useAuth } from "../../contexts/auth-context";
import { useSiteInfo } from "../../lib/api/site";
import { IS_DEMO } from "../../lib/demo";
import { FaqList, getFaq } from "../faq";
import { HeroScene } from "../HeroScene";
import { Reveal } from "../motion";
import { OrderJourney } from "../OrderJourney";
import { PlanPicker } from "../PlanPicker";
import {
  container,
  muted,
  primaryButton,
  secondaryButton,
  StartBanner,
  StartLink,
  usePageMeta,
} from "../SiteLayout";

const REPLACES = [
  ["Chats on one person's phone", "One inbox the whole team can answer"],
  ["Orders in a notebook", "Orders saved beside the customer"],
  ["Addresses in a spreadsheet", "Customers on a map, with routes"],
  ["Courier status in another tab", "Status on the order itself"],
];

export function HomePage() {
  const { isAuthenticated } = useAuth();
  const { data: site } = useSiteInfo();
  usePageMeta(
    "Converra: customer chats, orders and delivery in one place",
    "A shared WhatsApp, Messenger and Instagram inbox, order book and courier tracking for online shops and distributors in Bangladesh.",
  );
  const faq = getFaq(site);

  return (
    <>
      <section
        className={`${container} grid items-center gap-12 pb-20 pt-12 lg:grid-cols-[1.05fr_1fr] lg:gap-16 lg:pt-16`}
      >
        <div>
          <h1 className="text-5xl font-bold sm:text-6xl xl:text-7xl">
            From a customer's message to a delivered order
          </h1>
          <p className={`mt-6 max-w-xl text-xl ${muted}`}>
            Converra joins your WhatsApp, Messenger and Instagram inbox, order
            book and courier in one workspace, so no order is lost on somebody's
            phone.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            {isAuthenticated && !IS_DEMO ? (
              <Link to="/chat" className={primaryButton}>
                Open my workspace
              </Link>
            ) : (
              <StartLink className={primaryButton} />
            )}
            <a href="#how" className={secondaryButton}>
              See how it works
            </a>
          </div>
          <p className={`mt-4 ${muted}`}>
            {IS_DEMO
              ? "Opens right away with sample data. No sign-up."
              : `Free for ${site?.trialDays ?? 14} days. No card needed.`}
          </p>
        </div>
        <HeroScene />
      </section>

      <section id="how" className={`${container} scroll-mt-28 pt-20`}>
        <h2 className="max-w-2xl text-4xl font-semibold sm:text-5xl">
          Follow one order through your day
        </h2>
        <OrderJourney />
      </section>

      <section className={`${container} mt-28`}>
        <h2 className="max-w-2xl text-4xl font-semibold sm:text-5xl">
          Four places to look become one
        </h2>
        <Reveal
          as="ul"
          className="mt-10 border-t border-brand-700/15 dark:border-white/10"
        >
          {REPLACES.map(([before, after]) => (
            <li
              key={before}
              className="grid gap-1 border-b border-brand-700/15 py-6 sm:grid-cols-2 sm:items-baseline sm:gap-10 dark:border-white/10"
            >
              <span className={`text-lg ${muted}`}>{before}</span>
              <span className="text-2xl font-semibold">{after}</span>
            </li>
          ))}
        </Reveal>
      </section>

      <section className={`${container} mt-28`}>
        <h2 className="text-4xl font-semibold sm:text-5xl">
          A price for each size of team
        </h2>
        <PlanPicker className="mt-8" />
      </section>

      <section
        className={`${container} mt-28 grid gap-8 lg:grid-cols-[1fr_2fr] lg:gap-16`}
      >
        <div>
          <h2 className="text-4xl font-semibold">Before you ask</h2>
          <p className={`mt-3 ${muted}`}>
            More answers are on the{" "}
            <Link
              to="/faq"
              className="font-semibold underline underline-offset-4"
            >
              FAQ page
            </Link>
            .
          </p>
        </div>
        <FaqList
          items={[...faq[0].items.slice(0, 2), ...faq[1].items.slice(0, 2)]}
        />
      </section>

      <StartBanner />
    </>
  );
}
