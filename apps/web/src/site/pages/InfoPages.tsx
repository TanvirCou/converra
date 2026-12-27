import { Link } from "react-router";
import { useSiteInfo } from "../../lib/api/site";
import { FaqList, getFaq } from "../faq";
import { Reveal } from "../motion";
import { PlanPicker } from "../PlanPicker";
import {
  container,
  muted,
  PageIntro,
  primaryButton,
  StartBanner,
  usePageMeta,
} from "../SiteLayout";
import { TerritoryMap } from "../TerritoryMap";

export function PricingPage() {
  const { data: site } = useSiteInfo();
  usePageMeta(
    "Pricing | Converra",
    "Monthly and yearly prices in taka. Start with a free trial, pay with bKash, Rocket or a card.",
  );
  return (
    <>
      <PageIntro title="Pay for the team you have today">
        <p>
          The price is for one workspace. Your first one starts with{" "}
          {site?.trialDays ?? 14} free days on all features.
        </p>
      </PageIntro>
      <div className={container}>
        <PlanPicker />
        <section className="mt-24 grid gap-8 lg:grid-cols-[1fr_2fr] lg:gap-16">
          <h2 className="text-3xl font-semibold sm:text-4xl">
            Questions about paying
          </h2>
          <FaqList items={getFaq(site)[1].items} />
        </section>
      </div>
      <StartBanner />
    </>
  );
}

const BELIEFS = [
  [
    "The conversation is the record",
    "A sale here often starts and ends in a chat. We keep the order next to the words that made it, instead of asking people to type it twice.",
  ],
  [
    "Built for people on the move",
    "Sales staff work from phones, between shops, on uneven connections. Every screen works on a small display first.",
  ],
  [
    "Your customers stay yours",
    "Workspaces are kept apart in the database, you can export your data, and we do not sell it or use it for advertising.",
  ],
];

export function AboutPage() {
  const { data: site } = useSiteInfo();
  usePageMeta(
    "About | Converra",
    "Why Converra joins customer chat with field sales for teams in Bangladesh.",
  );
  return (
    <>
      <PageIntro title="Selling happens in conversations. The tools should too.">
        <p>
          Converra began as two tools: a shared WhatsApp inbox, and a map-based
          order book for field sales. Teams needed both at the same moment, so
          we made them one.
        </p>
      </PageIntro>
      <div className={container}>
        <div className="relative overflow-hidden rounded-[2.5rem] bg-brand-100 dark:bg-brand-950">
          <TerritoryMap route className="h-72 w-full sm:h-96" />
        </div>
        <Reveal as="dl" className="mt-20 space-y-12">
          {BELIEFS.map(([title, body]) => (
            <div key={title} className="grid gap-3 lg:grid-cols-2 lg:gap-16">
              <dt className="text-3xl font-semibold">{title}</dt>
              <dd className={`text-xl ${muted}`}>{body}</dd>
            </div>
          ))}
        </Reveal>
        <p className="mt-20 text-xl">
          {site?.companyName ?? "Converra"} is made for businesses in
          Bangladesh.{" "}
          <Link
            to="/contact"
            className="font-semibold underline underline-offset-4"
          >
            Tell us how your team sells
          </Link>
          .
        </p>
      </div>
      <StartBanner />
    </>
  );
}

export function FaqPage() {
  const { data: site } = useSiteInfo();
  usePageMeta(
    "FAQ | Converra",
    "Answers about the free trial, payment, plans, team permissions and your data.",
  );
  return (
    <>
      <PageIntro title="Frequently asked questions">
        <p>
          Something missing?{" "}
          <Link
            to="/contact"
            className="font-semibold underline underline-offset-4"
          >
            Write to us
          </Link>{" "}
          and a person will answer.
        </p>
      </PageIntro>
      <div className={`${container} space-y-14`}>
        {getFaq(site).map((group) => (
          <section
            key={group.title}
            className="grid gap-6 lg:grid-cols-[1fr_2fr] lg:gap-16"
          >
            <h2 className="text-2xl font-semibold sm:text-3xl">
              {group.title}
            </h2>
            <FaqList items={group.items} />
          </section>
        ))}
      </div>
      <StartBanner />
    </>
  );
}

export function NotFoundPage() {
  usePageMeta("Page not found | Converra");
  return (
    <div className={`${container} py-28`}>
      <h1 className="text-5xl font-semibold sm:text-6xl">
        This address is not on our map
      </h1>
      <p className={`mt-5 max-w-xl text-xl ${muted}`}>
        The page may have moved, or the link may be incomplete.
      </p>
      <Link to="/" className={`${primaryButton} mt-8`}>
        Go to the home page
      </Link>
    </div>
  );
}
