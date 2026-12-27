import { BUSINESS_TYPES, type SalesSettings } from "@converra/shared";
import type { WorkspaceDestination } from "@/lib/workspace-routes";

/** Whoever takes this many orders has found their way. */
const ENOUGH_ORDERS = 10;

export interface SetupState {
  settings: Pick<
    SalesSettings,
    "businessType" | "deliveryFees" | "bkashNumber"
  >;
  products: number;
  orders: number;
  /** Whether a chat channel is connected. */
  connected: boolean;
}

export interface SetupStep {
  key: "type" | "products" | "channel" | "charges" | "order";
  title: string;
  why: string;
  /** Where to do it, inside the workspace. The first step is done in place. */
  action?: { label: string; path: [WorkspaceDestination, string] };
  done: boolean;
}

/** What a new workspace needs before it can run on its own, in order. */
export function setupSteps(state: SetupState): SetupStep[] {
  const { settings } = state;
  const { catalog } = BUSINESS_TYPES[settings.businessType ?? "general"];
  return [
    {
      key: "type",
      title: "Choose your business type",
      why: "It sets your order steps and the fields you see.",
      done: settings.businessType !== null,
    },
    {
      key: "products",
      title: catalog === "Menu" ? "Add your menu" : "Add your products",
      why: "With prices, an order takes a few clicks and the AI can quote them.",
      action: {
        label: `Open ${catalog.toLowerCase()}`,
        path: ["sales", "products"],
      },
      done: state.products > 0,
    },
    {
      key: "channel",
      title: "Connect WhatsApp or another channel",
      why: "Customer messages then arrive in the shared inbox.",
      action: { label: "Connect a channel", path: ["settings", "connections"] },
      done: state.connected,
    },
    {
      key: "charges",
      title: "Set delivery charges or your bKash number",
      why: "Charges become buttons on the order form, and customers see where to pay.",
      action: { label: "Open sales settings", path: ["sales", "settings"] },
      done: settings.deliveryFees.length > 0 || settings.bkashNumber !== null,
    },
    {
      key: "order",
      title: "Take your first order",
      why: "From a chat, or here for an order by phone.",
      action: { label: "Open orders", path: ["sales", "orders"] },
      done: state.orders > 0,
    },
  ];
}

export const needsSetup = (state: SetupState): boolean =>
  state.orders < ENOUGH_ORDERS && setupSteps(state).some((step) => !step.done);
