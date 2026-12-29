/**
 * When an order is needed: a day in Bangladesh, with a time if one was said.
 * "2027-01-01" or "2027-01-01T17:00". Written as text because "Friday" without
 * a time is a real answer, and because these sort and compare as they are.
 */
const NEEDED_AT = /^20\d\d-\d\d-\d\d(T([01]\d|2[0-3]):[0-5]\d)?$/;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const DAY_MS = 24 * 60 * 60_000;
/** Bangladesh has one time zone and no summer time. */
const DHAKA_MS = 6 * 60 * 60_000;

type Moment = Date | string | number;

/** The day and minute a clock in Bangladesh shows: "2026-12-29T14:12". */
export const shopTime = (at: Moment = Date.now()): string =>
  new Date(new Date(at).getTime() + DHAKA_MS).toISOString().slice(0, 16);

/** The day in Bangladesh, some days from then: "2026-12-29". */
export const shopDay = (at: Moment = Date.now(), daysLater = 0): string =>
  shopTime(new Date(at).getTime() + daysLater * DAY_MS).slice(0, 10);

/** Also false for a day that does not exist, such as 30 February. */
export function isNeededAt(value: string): boolean {
  if (!NEEDED_AT.test(value)) return false;
  const day = value.slice(0, 10);
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
}

function clock(value: string): string {
  const [hour, minute] = value.slice(11).split(":");
  const h = Number(hour);
  return `${h % 12 || 12}:${minute} ${h < 12 ? "AM" : "PM"}`;
}

const withClock = (day: string, value: string) =>
  value.length > 10 ? `${day}, ${clock(value)}` : day;

/** "Fri 1 Jan, 5:00 PM": says the same on any day it is read. */
export function neededText(value: string): string {
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return withClock(
    `${DAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`,
    value,
  );
}

/** "Today, 5:00 PM", for screens that are always up to date. */
export function neededLabel(value: string, now: Moment = Date.now()): string {
  const day = value.slice(0, 10);
  if (day === shopDay(now)) return withClock("Today", value);
  if (day === shopDay(now, 1)) return withClock("Tomorrow", value);
  return neededText(value);
}

/** For another day than today. */
export const isForLater = (value: string, now: Moment = Date.now()): boolean =>
  value.slice(0, 10) > shopDay(now);

/** A day without a time is late once that day is over. */
export const isPastNeed = (value: string, now: Moment = Date.now()): boolean =>
  value < shopTime(now).slice(0, value.length);

interface Due {
  neededAt: string | null;
  createdAt: string;
}

/** What has to be done first. An order without a time is wanted at once. */
export function byDue(a: Due, b: Due): number {
  const dueA = a.neededAt ?? shopTime(a.createdAt);
  const dueB = b.neededAt ?? shopTime(b.createdAt);
  if (dueA !== dueB) return dueA < dueB ? -1 : 1;
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
}

/** What a courier is told: the time it is needed, and the note. */
export const deliveryNote = (order: {
  neededAt: string | null;
  note: string | null;
}): string =>
  [order.neededAt && `Needed ${neededText(order.neededAt)}.`, order.note]
    .filter(Boolean)
    .join(" ");
