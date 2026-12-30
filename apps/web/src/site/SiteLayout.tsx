import "@fontsource-variable/anek-latin/standard.css";
import "@fontsource-variable/anek-bangla/index.css";
import { Menu, Moon, Sun, X } from "lucide-react";
import { type ReactNode, Suspense, useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { BrandLogo } from "../components/brand/BrandLogo";
import { useAuth } from "../contexts/auth-context";
import { useTheme } from "../contexts/theme-context";
import { useSiteInfo } from "../lib/api/site";
import { DEMO_START, IS_DEMO } from "../lib/demo";
import { ScrollTrigger } from "./motion";

export const muted = "text-slate-600 dark:text-dark-text-secondary";
export const container = "mx-auto w-full max-w-6xl px-5 sm:px-8";
export const primaryButton =
  "inline-flex h-12 items-center justify-center gap-2 rounded-xl brand-fill px-6 text-lg font-semibold text-white shadow-lg shadow-brand-700/20 transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-dark-primary";
export const secondaryButton =
  "inline-flex h-12 items-center justify-center gap-2 rounded-xl glass px-6 text-lg font-semibold transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600";

const NAV = [
  ["/features", "Features"],
  ["/pricing", "Pricing"],
  ["/about", "About"],
  ["/faq", "FAQ"],
  ["/contact", "Contact"],
] as const;

/** The one thing a visitor is invited to do. */
export function StartLink({ className }: { className: string }) {
  return (
    <Link to={IS_DEMO ? DEMO_START : "/register"} className={className}>
      {IS_DEMO ? "Try live demo" : "Start free trial"}
    </Link>
  );
}

/** Tab title and description of the page in view. */
export function usePageMeta(title: string, description?: string) {
  useEffect(() => {
    document.title = title;
    const meta = document.querySelector('meta[name="description"]');
    if (description) meta?.setAttribute("content", description);
    return () => {
      document.title = "Converra";
    };
  }, [title, description]);
}

export function ThemeButton() {
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? "light" : "dark")}
      aria-label={dark ? "Use the light theme" : "Use the dark theme"}
      className="grid h-10 w-10 shrink-0 place-items-center rounded-xl transition-colors hover:bg-brand-600/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
    >
      {dark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
    </button>
  );
}

function Header() {
  const { isAuthenticated } = useAuth();
  const { data: site } = useSiteInfo();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: close on navigation
  useEffect(() => {
    setOpen(false);
  }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  const account = IS_DEMO ? (
    <StartLink className={`${primaryButton} h-10! px-5! text-base!`} />
  ) : isAuthenticated ? (
    <Link to="/chat" className={`${primaryButton} h-10! px-5! text-base!`}>
      Open my workspace
    </Link>
  ) : (
    <>
      <Link
        to="/login"
        className="inline-flex h-10 items-center rounded-xl px-4 font-semibold hover:bg-brand-600/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
      >
        Sign in
      </Link>
      <StartLink className={`${primaryButton} h-10! px-5! text-base!`} />
    </>
  );

  return (
    <header className="sticky top-0 z-40 px-3 pt-3 sm:px-5">
      <div className="glass mx-auto max-w-6xl rounded-2xl">
        <div className="flex h-16 items-center gap-2 px-4 sm:px-5">
          <Link
            to="/"
            className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
          >
            <BrandLogo className="text-2xl" alt="Converra home" />
          </Link>
          <nav aria-label="Main" className="ml-6 hidden flex-1 lg:block">
            <ul className="flex gap-1">
              {NAV.map(([to, label]) => (
                <li key={to}>
                  <NavLink
                    to={to}
                    className={({ isActive }) =>
                      `inline-flex h-10 items-center rounded-xl px-3.5 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${isActive ? "bg-brand-600/12 text-brand-800 dark:bg-brand-400/15 dark:text-brand-200" : "hover:bg-brand-600/10"}`
                    }
                  >
                    {label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
          <div className="ml-auto flex items-center gap-1.5">
            <ThemeButton />
            <div className="hidden items-center gap-1.5 sm:flex">{account}</div>
            <button
              type="button"
              aria-expanded={open}
              aria-controls="site-menu"
              aria-label={open ? "Close menu" : "Open menu"}
              onClick={() => setOpen(!open)}
              className="grid h-10 w-10 place-items-center rounded-xl hover:bg-brand-600/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 lg:hidden"
            >
              {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
            </button>
          </div>
        </div>
        <div
          id="site-menu"
          inert={!open}
          className={`grid transition-[grid-template-rows] duration-300 ease-out lg:hidden ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
        >
          <div className="overflow-hidden">
            <nav
              aria-label="Menu"
              className="border-t border-brand-700/10 p-3 dark:border-white/10"
            >
              {NAV.map(([to, label]) => (
                <NavLink
                  key={to}
                  to={to}
                  className="flex h-12 items-center rounded-xl px-3 text-lg font-medium hover:bg-brand-600/10"
                >
                  {label}
                </NavLink>
              ))}
              <div className="mt-2 flex flex-wrap gap-2 sm:hidden">
                {account}
              </div>
            </nav>
          </div>
        </div>
      </div>
      {site?.announcement && pathname === "/" && (
        <p className="mx-auto mt-2 w-fit max-w-full rounded-full bg-marigold-300/60 px-4 py-1.5 text-center font-medium text-marigold-700 dark:bg-marigold-400/20 dark:text-marigold-300">
          {site.announcement}
        </p>
      )}
    </header>
  );
}

function Footer() {
  const { data: site } = useSiteInfo();
  const columns: [string, [string, string][]][] = [
    [
      "Product",
      [
        ["/features", "Features"],
        ["/pricing", "Pricing"],
        ["/faq", "FAQ"],
      ],
    ],
    [
      "Company",
      [
        ["/about", "About"],
        ["/contact", "Contact"],
      ],
    ],
    [
      "Legal",
      [
        ["/privacy", "Privacy"],
        ["/terms", "Terms"],
        ["/refunds", "Refunds"],
      ],
    ],
  ];
  const social = [
    ["Facebook", site?.facebookUrl],
    ["LinkedIn", site?.linkedinUrl],
    ["YouTube", site?.youtubeUrl],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]));
  const link =
    "rounded hover:underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600";
  // Rows tall enough for a thumb on phones.
  const columnLink = `inline-flex min-h-10 items-center sm:min-h-0 ${link}`;
  return (
    <footer className="relative mt-20 border-t border-brand-700/10 sm:mt-28 dark:border-white/10">
      <div
        className={`${container} grid grid-cols-3 gap-x-4 gap-y-8 py-10 sm:gap-10 sm:py-14 lg:grid-cols-[2fr_1fr_1fr_1fr]`}
      >
        <div className="col-span-3 border-b border-brand-700/10 pb-8 lg:col-span-1 lg:border-0 lg:pb-0 dark:border-white/10">
          <BrandLogo className="text-3xl" />
          <p className={`mt-4 max-w-xs ${muted}`}>
            Customer chats, field sales and orders in one workspace.
          </p>
          <address className={`mt-4 space-y-1 not-italic ${muted}`}>
            {site?.supportEmail && (
              <p>
                <a className={link} href={`mailto:${site.supportEmail}`}>
                  {site.supportEmail}
                </a>
              </p>
            )}
            {site?.supportPhone && (
              <p>
                <a className={link} href={`tel:${site.supportPhone}`}>
                  {site.supportPhone}
                </a>
              </p>
            )}
            {site?.address && (
              <p className="whitespace-pre-line">{site.address}</p>
            )}
          </address>
          <StartLink className={`${primaryButton} mt-6 w-full sm:hidden`} />
        </div>
        {columns.map(([title, links]) => (
          <nav key={title} aria-label={title}>
            <p className="font-semibold">{title}</p>
            <ul className={`mt-1 sm:mt-3 sm:space-y-2 ${muted}`}>
              {links.map(([to, label]) => (
                <li key={to}>
                  <Link to={to} className={columnLink}>
                    {label}
                  </Link>
                </li>
              ))}
              {title === "Company" &&
                social.map(([label, href]) => (
                  <li key={label}>
                    <a
                      href={href}
                      target="_blank"
                      rel="noreferrer"
                      className={columnLink}
                    >
                      {label}
                    </a>
                  </li>
                ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className={container}>
        <p
          className={`border-t border-brand-700/10 py-6 text-center text-sm sm:border-0 sm:pt-0 sm:pb-10 sm:text-left sm:text-[1.0625rem] dark:border-white/10 ${muted}`}
        >
          © {new Date().getFullYear()} {site?.companyName ?? "Converra"}
        </p>
      </div>
    </footer>
  );
}

/** Header, footer and background shared by every public page. */
export function SiteLayout() {
  const { pathname, hash } = useLocation();
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs per page
  useEffect(() => {
    const target = hash ? document.getElementById(hash.slice(1)) : null;
    if (target) target.scrollIntoView();
    else window.scrollTo({ top: 0, behavior: "instant" });
    ScrollTrigger.refresh();
  }, [pathname, hash]);
  // Late fonts and plans change the page's height, and with it every trigger.
  useEffect(() => {
    const observer = new ResizeObserver(() => ScrollTrigger.refresh());
    observer.observe(document.body);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="relative isolate min-h-dvh overflow-x-clip font-site text-[1.0625rem] leading-relaxed text-slate-900 dark:text-dark-text-primary [&_:is(h1,h2,h3)]:leading-[1.08] [&_:is(h1,h2,h3)]:tracking-[-0.02em] [&_:is(h1,h2,h3)]:text-balance">
      <div className="fixed inset-0 -z-10 brand-canvas" aria-hidden="true" />
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-slate-900"
      >
        Skip to content
      </a>
      <Header />
      <main id="content" tabIndex={-1} className="focus:outline-none">
        <Suspense fallback={<div className="min-h-[70vh]" />}>
          <Outlet />
        </Suspense>
      </main>
      <Footer />
    </div>
  );
}

/** Title block of an inner page. */
export function PageIntro({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className={`${container} pb-10 pt-16 sm:pt-24`}>
      <h1 className="max-w-3xl text-4xl font-semibold sm:text-6xl">{title}</h1>
      {children && (
        <div className={`mt-5 max-w-2xl text-xl ${muted}`}>{children}</div>
      )}
    </div>
  );
}

/** The closing invitation at the end of a page. */
export function StartBanner() {
  const { data: site } = useSiteInfo();
  const { isAuthenticated } = useAuth();
  if (!IS_DEMO && (isAuthenticated || site?.signupsOpen === false)) {
    return null;
  }
  return (
    <section className={`${container} mt-28`}>
      <div className="relative overflow-hidden rounded-[2rem] brand-chrome px-6 py-14 text-white sm:px-12">
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="max-w-xl text-3xl font-semibold sm:text-4xl">
              {IS_DEMO ? "See it working" : "Try it with your own customers"}
            </h2>
            <p className="mt-3 max-w-xl text-lg text-brand-100">
              {IS_DEMO
                ? "The demo is the whole app, with an online shop, a distributor and a home kitchen to look around in. Click anything: it all starts over when you refresh."
                : `Every feature is open for ${site?.trialDays ?? 14} days. You choose a plan when the trial ends, not before.`}
            </p>
          </div>
          <StartLink className="inline-flex h-12 shrink-0 items-center justify-center rounded-xl bg-white px-6 text-lg font-semibold text-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-700" />
        </div>
      </div>
    </section>
  );
}
