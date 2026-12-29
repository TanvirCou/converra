import { type DeliveryStop, neededText, type RiderDay } from "@converra/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, MapPin, Phone } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { useLocation, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { API_BASE_URL } from "@/lib/api/client";
import { cn } from "@/lib/utils";

/** Riders read Bangla first; the choice stays on their phone. */
const WORDS = {
  bn: {
    other: "English",
    delivered: (n: number) => `আজ ডেলিভারি হয়েছে: ${n}টি`,
    cash: "আপনার কাছে ক্যাশ",
    none: "এখন আপনার কোনো ডেলিভারি নেই। নতুন অর্ডার এলে এখানে দেখাবে।",
    collect: "টাকা নেবেন",
    paid: "টাকা দেওয়া আছে",
    unknown: "কত টাকা নেবেন, দোকানে জেনে নিন",
    noAddress: "ঠিকানা নেই, ফোন করে জেনে নিন",
    call: "ফোন করুন",
    map: "ম্যাপ",
    start: "রওনা দিলাম",
    onWay: "পথে আছে",
    needed: "কখন লাগবে",
    done: "ডেলিভারি হয়েছে",
    failed: "দেওয়া যায়নি",
    cashAsk: "কত টাকা ক্যাশ নিয়েছেন? (৳)",
    reasonAsk: "কেন দেওয়া যায়নি?",
    reasons: ["ফোন ধরেনি", "ঠিকানায় ছিলেন না", "নিতে চাননি"],
    save: "সেভ করুন",
    back: "ফিরে যান",
    badAmount: "টাকার পরিমাণ লিখুন।",
    noReason: "কারণ লিখুন।",
    offline: "ইন্টারনেট পাওয়া যাচ্ছে না। আবার চেষ্টা করুন।",
    retry: "আবার চেষ্টা করুন",
    noLink: "লিংকটি সম্পূর্ণ নয়। দোকান থেকে আবার চেয়ে নিন।",
  },
  en: {
    other: "বাংলা",
    delivered: (n: number) => `Delivered today: ${n}`,
    cash: "Cash with you",
    none: "You have no deliveries now. New ones will show up here.",
    collect: "Collect",
    paid: "Already paid",
    unknown: "Ask the shop how much to collect",
    noAddress: "No address. Call to ask.",
    call: "Call",
    map: "Map",
    start: "I am on my way",
    onWay: "On the way",
    needed: "Needed",
    done: "Delivered",
    failed: "Could not deliver",
    cashAsk: "How much cash did you take? (৳)",
    reasonAsk: "Why could you not deliver it?",
    reasons: ["Did not answer the phone", "Was not there", "Refused it"],
    save: "Save",
    back: "Go back",
    badAmount: "Enter an amount.",
    noReason: "Write why.",
    offline: "No internet connection. Try again.",
    retry: "Try again",
    noLink: "This link is not complete. Ask the shop for it again.",
  },
} as const;
type Words = (typeof WORDS)["bn" | "en"];

const LANGUAGE_KEY = "rider-language";
const taka = (amount: number) => `৳${amount.toLocaleString("en-US")}`;
const card =
  "rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900";
const muted = "text-slate-600 dark:text-slate-400";

export function mapLink({
  pin,
  address,
}: Pick<DeliveryStop, "pin" | "address">): string | null {
  const place = pin ? `${pin.latitude},${pin.longitude}` : address;
  return place
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place)}`
    : null;
}

type Step =
  | { step: "start" }
  | { step: "deliver"; cashBdt: number }
  | { step: "fail"; reason: string };

/** The page behind a rider's own link. The secret after the # opens it. */
export function RiderPage() {
  const { companyId = "" } = useParams();
  const secret = useLocation().hash.slice(1);
  const queryClient = useQueryClient();
  const [language, setLanguage] = useState<"bn" | "en">(() =>
    localStorage.getItem(LANGUAGE_KEY) === "en" ? "en" : "bn",
  );
  const words = WORDS[language];

  const call = async <T,>(path: string, body?: Step): Promise<T> => {
    const response = await fetch(`${API_BASE_URL}/rider/${companyId}${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${secret}`,
        ...(body && { "Content-Type": "application/json" }),
      },
      body: body && JSON.stringify(body),
    }).catch(() => {
      throw new Error(words.offline);
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error ?? words.offline);
    return data as T;
  };

  const key = ["rider", companyId, secret];
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: key,
    queryFn: () => call<RiderDay>(""),
    enabled: secret !== "",
    refetchInterval: 30_000,
    retry: false,
  });

  useEffect(() => {
    document.title = data ? data.shopName : "Converra";
  }, [data]);

  const save = async (orderId: string, step: Step) => {
    try {
      await call(`/orders/${orderId}`, step);
    } finally {
      // Also after a refusal: the order may have changed meanwhile.
      await queryClient.invalidateQueries({ queryKey: key });
    }
  };

  const failure = secret === "" ? words.noLink : !data && error?.message;
  return (
    <div className="min-h-dvh bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="brand-fill px-4 pb-5 pt-4 text-white">
        <div className="mx-auto flex max-w-lg items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="break-words text-sm">
              {data?.shopName ?? "Converra"}
            </p>
            <h1 className="break-words text-2xl font-bold">
              {data?.riderName}
            </h1>
          </div>
          <button
            type="button"
            lang={language === "bn" ? "en" : "bn"}
            className="shrink-0 rounded-lg border border-white/50 px-3 py-2 text-sm font-medium"
            onClick={() => {
              const next = language === "bn" ? "en" : "bn";
              localStorage.setItem(LANGUAGE_KEY, next);
              setLanguage(next);
            }}
          >
            {words.other}
          </button>
        </div>
        {data && (
          <div className="mx-auto mt-4 flex max-w-lg flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-sm">{words.cash}</p>
              <p className="text-2xl font-bold tabular-nums">
                {taka(data.cashBdt)}
              </p>
            </div>
            <p className="text-sm">{words.delivered(data.deliveredToday)}</p>
          </div>
        )}
      </header>
      <main className="mx-auto max-w-lg space-y-4 p-4" lang={language}>
        {failure ? (
          <div role="alert" className={cn(card, "space-y-3")}>
            <p>{failure}</p>
            {secret !== "" && (
              <Button onClick={() => refetch()} disabled={isFetching}>
                {words.retry}
              </Button>
            )}
          </div>
        ) : !data ? (
          <Loader2 className="mx-auto mt-10 animate-spin" aria-label="…" />
        ) : data.stops.length === 0 ? (
          <p className={card}>{words.none}</p>
        ) : (
          data.stops.map((stop) => (
            <Stop
              key={stop.id}
              stop={stop}
              words={words}
              onSave={(step) => save(stop.id, step)}
            />
          ))
        )}
      </main>
    </div>
  );
}

function Stop({
  stop,
  words,
  onSave,
}: {
  stop: DeliveryStop;
  words: Words;
  onSave: (step: Step) => Promise<void>;
}) {
  const [asking, setAsking] = useState<"deliver" | "fail" | null>(null);
  const [cash, setCash] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const map = mapLink(stop);

  const send = async (step: Step) => {
    setBusy(true);
    setProblem(null);
    try {
      await onSave(step);
      setAsking(null);
    } catch (error) {
      setProblem((error as Error).message);
    }
    setBusy(false);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (asking === "fail") {
      if (reason.trim()) void send({ step: "fail", reason: reason.trim() });
      else setProblem(words.noReason);
      return;
    }
    const cashBdt = Number(cash);
    if (cash.trim() === "" || !(cashBdt >= 0)) setProblem(words.badAmount);
    else void send({ step: "deliver", cashBdt });
  };

  return (
    <article className={cn(card, "space-y-3")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-lg font-semibold">
            {stop.customerName}
          </h2>
          <p className={cn("text-sm", muted)}>
            {stop.orderNumber}
            {stop.rider?.status === "on_way" && `, ${words.onWay}`}
          </p>
        </div>
        <div className="shrink-0 text-right">
          {stop.collectBdt === null ? (
            <p className="max-w-36 text-sm font-medium">{words.unknown}</p>
          ) : stop.collectBdt > 0 ? (
            <>
              <p className={cn("text-sm", muted)}>{words.collect}</p>
              <p className="text-xl font-bold tabular-nums">
                {taka(stop.collectBdt)}
              </p>
            </>
          ) : (
            <p className="text-sm font-medium">{words.paid}</p>
          )}
        </div>
      </div>
      {stop.neededAt && (
        <p className="font-semibold text-brand-700 dark:text-brand-300">
          {words.needed}: {neededText(stop.neededAt)}
        </p>
      )}
      <p className="break-words">{stop.address ?? words.noAddress}</p>
      <ul className={cn("text-sm", muted)}>
        {stop.items.map((item) => (
          <li key={item.id} className="break-words">
            {item.quantity} x {item.name}
            {item.note && ` (${item.note})`}
          </li>
        ))}
      </ul>
      {stop.note && (
        <p className="break-words rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          {stop.note}
        </p>
      )}
      <div className="flex gap-2">
        {stop.phone && (
          <Button asChild variant="outline" className="h-11 flex-1">
            <a href={`tel:${stop.phone.replace(/[^\d+]/g, "")}`}>
              <Phone /> {words.call}
            </a>
          </Button>
        )}
        {map && (
          <Button asChild variant="outline" className="h-11 flex-1">
            <a href={map} target="_blank" rel="noreferrer">
              <MapPin /> {words.map}
            </a>
          </Button>
        )}
      </div>
      {asking ? (
        <form onSubmit={submit} noValidate className="space-y-3">
          {asking === "deliver" ? (
            <label className="block font-medium">
              {words.cashAsk}
              <Input
                className="mt-1 h-11 text-lg"
                inputMode="decimal"
                autoFocus
                value={cash}
                onChange={(event) => setCash(event.target.value)}
              />
            </label>
          ) : (
            <>
              <label className="block font-medium">
                {words.reasonAsk}
                <Input
                  className="mt-1 h-11"
                  maxLength={500}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                {words.reasons.map((text) => (
                  <button
                    key={text}
                    type="button"
                    onClick={() => setReason(text)}
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700"
                  >
                    {text}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="flex gap-2">
            <Button type="submit" className="h-11 flex-1" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />} {words.save}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="h-11"
              onClick={() => {
                setAsking(null);
                setProblem(null);
              }}
            >
              {words.back}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {stop.rider?.status === "assigned" && (
            <Button
              className="h-11 w-full"
              variant="outline"
              disabled={busy}
              onClick={() => send({ step: "start" })}
            >
              {words.start}
            </Button>
          )}
          <Button
            className="h-11 flex-1"
            disabled={busy}
            onClick={() => {
              setCash(stop.collectBdt === null ? "" : String(stop.collectBdt));
              setAsking("deliver");
            }}
          >
            {words.done}
          </Button>
          <Button
            className="h-11 flex-1"
            variant="outline"
            disabled={busy}
            onClick={() => setAsking("fail")}
          >
            {words.failed}
          </Button>
        </div>
      )}
      {problem && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {problem}
        </p>
      )}
    </article>
  );
}
