/**
 * Shared constants for the Converra AI Agent
 */

// Well-known system user UUID representing the autonomous AI Agent in audit logs and sent_by_user_id
export const SYSTEM_AI_USER_ID = "00000000-0000-0000-0000-0000000000a1";

// Default Gemini Models
export const DEFAULT_PRIMARY_GEMINI_MODEL = "gemini-2.5-flash";
export const DEFAULT_FALLBACK_GEMINI_MODEL = "gemini-3-flash-preview";

export interface GeminiModelDescriptor {
  id: string;
  name: string;
  description: string;
  isRecommended: boolean;
}

export const DEFAULT_GEMINI_MODELS: GeminiModelDescriptor[] = [
  {
    id: "gemini-2.5-flash",
    name: "Gemini 2.5 Flash",
    description: "High capability model with enhanced reasoning and multimodal understanding",
    isRecommended: true,
  },
  {
    id: "gemini-3-flash-preview",
    name: "Gemini 3 Flash (Preview)",
    description: "Fast preview model with state-of-the-art efficiency and responsiveness",
    isRecommended: false,
  },
  {
    id: "gemini-3.8-flash",
    name: "Gemini 3.8 Flash",
    description: "Latest Flash generation model for general text intelligence",
    isRecommended: false,
  },
  {
    id: "gemini-flash-latest",
    name: "Gemini Flash (Latest)",
    description: "Automatically tracks the latest stable Flash release",
    isRecommended: false,
  },
];

// Default Delivery Zones & Pricing (BDT)
export const DEFAULT_DELIVERY_FEES = {
  INSIDE_DHAKA: 80,
  SUB_DHAKA: 120,
  OUTSIDE_DHAKA: 150,
} as const;

export const DEFAULT_OUTSIDE_DHAKA_ADVANCE_AMOUNT = 120;

// Tag Names for Circuit Breakers and Collaboration
export const AI_TAGS = {
  AI_PAUSED: "ai-paused",
  NEEDS_HUMAN: "needs-human",
  COMPLAINT: "complaint",
  ORDER_CONFIRMED: "order-confirmed",
} as const;

/**
 * The name shown for a message the AI agent sent. The agent is not a user, so
 * a lookup in the team's names finds nothing and the inbox fell back to
 * "Team member", hiding that the customer was answered by the AI.
 */
export function aiSenderName(userId: string | null | undefined): string | null {
  return userId === SYSTEM_AI_USER_ID ? "AI Assistant" : null;
}
