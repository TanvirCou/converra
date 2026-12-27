import QRCode from "qrcode";
import { useEffect, useState } from "react";

/**
 * A QR code drawn on this device. Never send its text to an image service:
 * whoever reads a sign-in code can use it.
 */
export function QrImage({
  value,
  alt,
  className,
}: {
  value: string;
  alt: string;
  className?: string;
}) {
  const [source, setSource] = useState<string>();
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, { width: 512, margin: 1 }).then(
      (url) => active && setSource(url),
      () => active && setSource(undefined),
    );
    return () => {
      active = false;
    };
  }, [value]);
  return source ? (
    <img src={source} alt={alt} className={className} />
  ) : (
    <div className={className} aria-busy="true" />
  );
}
