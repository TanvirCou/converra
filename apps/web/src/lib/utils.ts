import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** Lets a `bg-*` class passed to a component replace a brand gradient. */
const twMerge = extendTailwindMerge<"brand-bg">({
  extend: {
    classGroups: {
      "brand-bg": ["brand-fill", "brand-canvas", "brand-surface", "brand-chrome"],
    },
    conflictingClassGroups: {
      "brand-bg": ["bg-color", "bg-image"],
      "bg-color": ["brand-bg"],
      "bg-image": ["brand-bg"],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Re-export shared identity formatters for backward compatibility.
export {
  extractPhoneFromJid as extractPhoneFromJID,
  formatPhoneLikeText,
  formatPhoneNumber,
} from "@converra/shared";
