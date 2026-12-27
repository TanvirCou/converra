import { useEffect, useRef } from "react";

const loading = new Map<string, Promise<void>>();

function loadScript(src: string): Promise<void> {
  let pending = loading.get(src);
  if (!pending) {
    pending = new Promise<void>((resolve, reject) => {
      const element = document.createElement("script");
      element.src = src;
      element.async = true;
      element.onload = () => resolve();
      element.onerror = () => {
        // Forget the failure so that opening the page again retries.
        loading.delete(src);
        element.remove();
        reject(new Error(`Could not load ${new URL(src).origin}`));
      };
      document.head.append(element);
    });
    loading.set(src, pending);
  }
  return pending;
}

/** Loads a third-party script once per tab and reports when it is ready. */
export default function Script({
  src,
  onLoad,
}: {
  src: string;
  onLoad?: () => void;
}) {
  const latestOnLoad = useRef(onLoad);
  latestOnLoad.current = onLoad;

  useEffect(() => {
    let active = true;
    loadScript(src).then(
      () => active && latestOnLoad.current?.(),
      (error) => console.error("[sales map]", error),
    );
    return () => {
      active = false;
    };
  }, [src]);

  return null;
}
