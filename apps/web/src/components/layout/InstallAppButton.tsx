import { useSyncExternalStore } from "react";
import { Download } from "lucide-react";

interface InstallPromptEvent extends Event {
  prompt: () => Promise<{ outcome: "accepted" | "dismissed" }>;
}

declare global {
  interface Window {
    /** Chrome's install event, saved by the script in index.html because it can fire before React starts. */
    __installPrompt?: InstallPromptEvent | null;
  }
}

type InstallState = "prompt" | "ios" | "none";

function subscribe(onChange: () => void) {
  window.addEventListener("installpromptchange", onChange);
  return () => window.removeEventListener("installpromptchange", onChange);
}

function getState(): InstallState {
  if (window.matchMedia("(display-mode: standalone)").matches) return "none";
  if (window.__installPrompt) return "prompt";
  // iPhones have no install event; the user adds the app from the Share menu
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ? "ios" : "none";
}

/** Shown only where the app can be installed and is not already running as an app. */
export function InstallAppButton() {
  const state = useSyncExternalStore(
    subscribe,
    getState,
    () => "none" as const,
  );
  if (state === "none") return null;

  if (state === "ios") {
    return (
      <p className="p-3 rounded-xl bg-brand-50 dark:bg-brand-500/10 border border-brand-200 dark:border-brand-500/20 text-xs text-brand-700 dark:text-brand-300">
        To install the app, tap <strong>Share</strong>, then{" "}
        <strong>Add to Home Screen</strong>.
      </p>
    );
  }

  const install = async () => {
    const event = window.__installPrompt;
    if (!event) return;
    // The browser allows each event to be used once and sends a new one if it can ask again
    window.__installPrompt = null;
    await event.prompt().catch(() => undefined);
    window.dispatchEvent(new Event("installpromptchange"));
  };

  return (
    <button
      onClick={install}
      className="w-full flex items-center justify-center gap-2 p-3 rounded-xl brand-fill focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-dark-secondary text-white text-xs font-semibold transition-all active:scale-98 cursor-pointer"
    >
      <Download className="w-4 h-4" />
      <span>Install app</span>
    </button>
  );
}
