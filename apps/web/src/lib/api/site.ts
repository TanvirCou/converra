import { useQuery } from "@tanstack/react-query";
import type { Plan } from "./billing";
import { API_BASE_URL, ApiRequestError } from "./client";

/** What the public website may know about this installation. */
export interface SiteInfo {
  companyName: string;
  supportEmail: string;
  supportPhone: string;
  whatsapp: string;
  address: string;
  announcement: string;
  facebookUrl: string;
  linkedinUrl: string;
  youtubeUrl: string;
  signupsOpen: boolean;
  trialDays: number;
  graceDays: number;
  onlinePayments: boolean;
}

export const CONTACT_TOPICS = {
  sales: "Choosing a plan",
  support: "Help with my workspace",
  billing: "A payment or invoice",
  partnership: "Working together",
  other: "Something else",
};
export type ContactTopic = keyof typeof CONTACT_TOPICS;

export interface ContactInput {
  name: string;
  email: string;
  phone?: string;
  company?: string;
  topic: ContactTopic;
  message: string;
  website?: string;
}

// Visitors have no session, so these calls skip token refresh entirely.
async function publicRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, init);
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiRequestError(
      response.status,
      body?.error ?? "UNKNOWN_ERROR",
      response.status === 429
        ? "Too many messages. Please try again in a few minutes."
        : (body?.message ?? body?.error ?? "Something went wrong."),
    );
  }
  return body.data as T;
}

export const siteApi = {
  info: () => publicRequest<SiteInfo>("/site"),
  plans: () => publicRequest<Plan[]>("/billing/plans"),
  contact: (input: ContactInput) =>
    publicRequest<unknown>("/site/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
};

export const useSiteInfo = () =>
  useQuery({ queryKey: ["site", "info"], queryFn: siteApi.info });
export const usePublicPlans = () =>
  useQuery({ queryKey: ["site", "plans"], queryFn: siteApi.plans });
