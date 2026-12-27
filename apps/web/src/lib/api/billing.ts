import { useQuery } from "@tanstack/react-query";
import { fetchWithAuth } from "./client";

export type PlanFeature =
  | "sales"
  | "maps"
  | "import"
  | "courier"
  | "broadcasts"
  | "ai_agent";

export const FEATURE_LABELS: Record<PlanFeature, string> = {
  sales: "Businesses, products and orders",
  maps: "Territory maps and routes",
  import: "Excel and CSV import",
  courier: "Steadfast courier sync",
  broadcasts: "WhatsApp broadcasts",
  ai_agent: "AI replies",
};

export interface PlanLimits {
  members: number | null;
  connections: number;
  businesses: number | null;
  ordersPerMonth: number | null;
}

export const LIMIT_LABELS: Record<keyof PlanLimits, string> = {
  members: "Team members",
  connections: "WhatsApp numbers",
  businesses: "Active businesses",
  ordersPerMonth: "Orders this month",
};

export type AccessState =
  | "unpaid"
  | "trialing"
  | "active"
  | "grace"
  | "expired"
  | "suspended";
export type BillingCycle = "monthly" | "yearly";
/** Ways to pay by hand and report it afterwards. */
export type ManualMethod = "bkash" | "nagad" | "rocket" | "bank" | "cash";
export type PaymentMethod = ManualMethod | "paystation";
export type PaymentStatus = "pending" | "approved" | "rejected";
export type CheckoutStatus =
  | "started"
  | "paid"
  | "failed"
  | "expired"
  | "review";

export const METHOD_LABELS: Record<PaymentMethod, string> = {
  paystation: "PayStation",
  bkash: "bKash",
  nagad: "Nagad",
  rocket: "Rocket",
  bank: "Bank transfer",
  cash: "Cash",
};

export interface Subscription {
  companyId: string;
  planCode: string;
  planName: string;
  state: AccessState;
  canWrite: boolean;
  billingCycle: BillingCycle;
  currentPeriodEnd: string;
  writesEndAt: string;
  suspendedReason: string | null;
  limits: PlanLimits;
  features: PlanFeature[];
}

export interface Plan {
  code: string;
  name: string;
  description: string;
  priceMonthlyBdt: number;
  priceYearlyBdt: number;
  limits: PlanLimits;
  features: PlanFeature[];
  isActive: boolean;
  isFeatured: boolean;
  sortOrder: number;
}

export interface Payment {
  id: string;
  planCode: string;
  billingCycle: BillingCycle;
  amountBdt: number;
  method: PaymentMethod;
  reference: string;
  payerNote: string | null;
  status: PaymentStatus;
  /** Paid in the gateway's sandbox: no real money moved. */
  isTest: boolean;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface BillingOverview {
  subscription: Subscription;
  usage: Record<keyof PlanLimits, number>;
  plans: Plan[];
  payments: Payment[];
  paymentInstructions: string;
  onlinePayment: "off" | "sandbox" | "live";
  customerPaysCharge: boolean;
  manualPayments: boolean;
}

export interface Checkout {
  id: string;
  invoice: string;
  planCode: string;
  billingCycle: BillingCycle;
  amountBdt: number;
  mode: "sandbox" | "live";
  status: CheckoutStatus;
  transactionId: string | null;
  paidWith: string | null;
  note: string | null;
  createdAt: string;
}

export interface PaymentInput {
  planCode: string;
  billingCycle: BillingCycle;
  method: ManualMethod;
  reference: string;
  payerNote?: string;
}

const send = <T = unknown>(
  method: "POST" | "PUT",
  path: string,
  body: unknown = {},
) => fetchWithAuth<T>(path, { method, body: JSON.stringify(body) });

export const billingApi = {
  status: () => fetchWithAuth<Subscription>("/billing/status"),
  overview: () => fetchWithAuth<BillingOverview>("/billing"),
  submitPayment: (input: PaymentInput) =>
    send("POST", "/billing/payments", input),
  startCheckout: (input: {
    planCode: string;
    billingCycle: BillingCycle;
    phone: string;
  }) =>
    send<{ invoice: string; paymentUrl: string }>(
      "POST",
      "/billing/checkouts",
      input,
    ),
  checkout: (invoice: string) =>
    fetchWithAuth<Checkout>(
      `/billing/checkouts/${encodeURIComponent(invoice)}`,
    ),
};

export function useSubscription(workspaceId: string | undefined) {
  return useQuery({
    queryKey: ["billing", workspaceId, "status"],
    queryFn: billingApi.status,
    enabled: Boolean(workspaceId),
    staleTime: 60_000,
    refetchInterval: 10 * 60_000,
  });
}

/** Whether the next workspace this account opens starts with a free trial. */
export function useTrialLeft(enabled = true) {
  return useQuery({
    queryKey: ["billing", "trial"],
    queryFn: () => fetchWithAuth<{ available: boolean }>("/companies/trial"),
    select: (data) => data.available,
    enabled,
    staleTime: 0,
  });
}

// ── Platform console ────────────────────────────────────────────────────────

export interface PlatformOverview {
  companies: number;
  states: Record<AccessState, number>;
  users: number;
  newMessages: number;
  /** The last twelve months, oldest first. */
  months: { month: string; revenueBdt: number; signups: number }[];
  plans: { name: string; workspaces: number }[];
  monthlyRecurringBdt: number;
  pendingPayments: number;
  receivedLast30DaysBdt: number;
}

export interface PlatformCompany {
  id: string;
  name: string;
  ownerEmail: string | null;
  members: number;
  planCode: string;
  planName: string;
  billingCycle: BillingCycle;
  state: AccessState;
  currentPeriodEnd: string;
  suspendedReason: string | null;
  createdAt: string;
}

export interface PlatformPayment extends Payment {
  companyId: string;
  companyName: string;
  submittedByEmail: string | null;
}

export interface PlatformCheckout extends Checkout {
  companyId: string;
  companyName: string;
  submittedByEmail: string | null;
}

export interface PlatformCompanyDetail {
  id: string;
  name: string;
  createdAt: string;
  subscription: Subscription;
  usage: Record<keyof PlanLimits, number>;
  members: {
    id: string;
    name: string | null;
    email: string;
    role: string;
    joinedAt: string;
  }[];
  payments: Payment[];
}

export type UserFilter = "admins" | "suspended" | "unverified";

export interface PlatformUser {
  id: string;
  name: string | null;
  email: string;
  isPlatformAdmin: boolean;
  emailVerified: boolean;
  suspendedAt: string | null;
  suspendedReason: string | null;
  workspaces: string[];
  lastActiveAt: string | null;
  createdAt: string;
}

export type UserChange =
  | { action: "suspend"; reason: string }
  | { action: "restore" }
  | { action: "verify_email" }
  | { action: "grant_admin" }
  | { action: "revoke_admin" }
  | { action: "send_password_reset" };

export interface ContactMessage {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  topic: string;
  message: string;
  handledAt: string | null;
  createdAt: string;
}

export interface PlatformSettings {
  site: {
    companyName: string;
    supportEmail: string;
    supportPhone: string;
    whatsapp: string;
    address: string;
    announcement: string;
    facebookUrl: string;
    linkedinUrl: string;
    youtubeUrl: string;
  };
  billing: { signupsOpen: boolean; trialDays: number };
  payments: {
    gateway: "off" | "sandbox" | "live";
    merchantId: string;
    customerPaysCharge: boolean;
    manualPayments: boolean;
    instructions: string;
    hasPassword: boolean;
  };
}

const query = (params: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  return search;
};

export interface PlatformAuditEntry {
  id: string;
  action: string;
  actorEmail: string | null;
  companyName: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export const platformApi = {
  me: () =>
    fetchWithAuth<{
      isPlatformAdmin: boolean;
      /** What the console still asks for on this device. */
      twoFactor: "setup" | "code" | "ok" | null;
    }>("/platform/me"),
  startTwoFactor: (password: string) =>
    send<{ secret: string; uri: string }>(
      "POST",
      "/platform/two-factor/setup",
      {
        password,
      },
    ),
  enterTwoFactorCode: (code: string) =>
    send<{ recoveryCodes: string[] | null }>(
      "POST",
      "/platform/two-factor/code",
      { code },
    ),
  overview: () => fetchWithAuth<PlatformOverview>("/platform/overview"),
  companies: (q: string, page: number) =>
    fetchWithAuth<{ total: number; companies: PlatformCompany[] }>(
      `/platform/companies?${query({ q, page })}`,
    ),
  company: (id: string) =>
    fetchWithAuth<PlatformCompanyDetail>(`/platform/companies/${id}`),
  payments: (params: { status?: PaymentStatus; q?: string; page: number }) =>
    fetchWithAuth<{ total: number; payments: PlatformPayment[] }>(
      `/platform/payments?${query(params)}`,
    ),
  checkouts: (params: { status?: CheckoutStatus; page: number }) =>
    fetchWithAuth<{ total: number; checkouts: PlatformCheckout[] }>(
      `/platform/checkouts?${query(params)}`,
    ),
  checkCheckout: (invoice: string) =>
    send<Checkout>(
      "POST",
      `/platform/checkouts/${encodeURIComponent(invoice)}/check`,
    ),
  resolveCheckout: (id: string, input: { approve: boolean; note: string }) =>
    send("POST", `/platform/checkouts/${id}/resolve`, input),
  plans: () => fetchWithAuth<Plan[]>("/platform/plans"),
  createPlan: (plan: Plan) => send("POST", "/platform/plans", plan),
  users: (params: { q?: string; filter?: UserFilter; page: number }) =>
    fetchWithAuth<{ total: number; users: PlatformUser[] }>(
      `/platform/users?${query(params)}`,
    ),
  changeUser: (id: string, change: UserChange) =>
    send("POST", `/platform/users/${id}`, change),
  messages: (handled: boolean, page: number) =>
    fetchWithAuth<{ total: number; messages: ContactMessage[] }>(
      `/platform/messages?${query({ handled: String(handled), page })}`,
    ),
  setMessageHandled: (id: string, handled: boolean) =>
    send("PUT", `/platform/messages/${id}`, { handled }),
  settings: () => fetchWithAuth<PlatformSettings>("/platform/settings"),
  saveSettings: (section: keyof PlatformSettings, value: unknown) =>
    send("PUT", `/platform/settings/${section}`, value),
  audit: (page: number) =>
    fetchWithAuth<{ total: number; entries: PlatformAuditEntry[] }>(
      `/platform/audit?${query({ page })}`,
    ),
  setSubscription: (
    companyId: string,
    input: { planCode: string; currentPeriodEnd: string; note?: string },
  ) => send("PUT", `/platform/companies/${companyId}/subscription`, input),
  suspend: (companyId: string, reason: string) =>
    send("POST", `/platform/companies/${companyId}/suspend`, { reason }),
  reactivate: (companyId: string) =>
    send("POST", `/platform/companies/${companyId}/reactivate`),
  reviewPayment: (id: string, input: { approve: boolean; note?: string }) =>
    send("POST", `/platform/payments/${id}/review`, input),
  updatePlan: ({ code, ...plan }: Plan) =>
    send("PUT", `/platform/plans/${encodeURIComponent(code)}`, plan),
};

export function usePlatformAdmin(userId: string | undefined) {
  return useQuery({
    queryKey: ["platform", "me", userId],
    queryFn: platformApi.me,
    enabled: Boolean(userId),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export const formatBdt = (amount: number) =>
  `৳${amount.toLocaleString("en-US")}`;
export const formatDay = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
