import type { ComponentPropsWithoutRef } from "react";

type BrandLogoProps = Omit<ComponentPropsWithoutRef<"span">, "children"> & {
  /** Accessible name; the mark and wordmark themselves are decorative. */
  alt?: string;
};

/**
 * Converra logo: the chat-bubble mark (also the favicon and app icon) beside the
 * wordmark. Drawn as SVG and text so it stays sharp and follows dark mode.
 * Size it with a text-size class; the mark scales with the text.
 */
export function BrandLogo({
  alt = "Converra",
  className = "text-4xl",
  ...props
}: BrandLogoProps) {
  return (
    <span
      role="img"
      aria-label={alt}
      className={`inline-flex select-none items-center gap-[0.3em] font-extrabold leading-none tracking-tight ${className}`}
      {...props}
    >
      <img
        src="/converra-mark.svg"
        alt=""
        aria-hidden="true"
        draggable={false}
        className="h-[1.25em] w-[1.25em] shrink-0"
      />
      <span aria-hidden="true">
        <span className="text-brand-700 dark:text-brand-400">Con</span>
        <span className="text-[#15322b] dark:text-white">verra</span>
      </span>
    </span>
  );
}
