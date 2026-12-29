import { z } from "zod";
import { sniffMediaType } from "./media-sniff.js";

const MAX_BYTES = 512 * 1024;
const PATTERN =
  /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

/** A picture the browser already made small, sent along with a form. */
export const imageDataUrl = (what: string) =>
  z
    .string()
    .max(
      Math.ceil((MAX_BYTES * 4) / 3) + 64,
      `Processed ${what} must be smaller than 512 KB`,
    )
    .refine(
      (value) => PATTERN.test(value),
      `${what.charAt(0).toUpperCase()}${what.slice(1)} must be a valid PNG, JPEG, or WebP image`,
    )
    .refine(
      (value) =>
        Buffer.byteLength(value.split(",", 2)[1] ?? "", "base64") <= MAX_BYTES,
      `Processed ${what} must be smaller than 512 KB`,
    );

/** The picture itself, or null when the bytes are not what the URL claims. */
export function decodeImageDataUrl(dataUrl: string) {
  const [, mimeType, base64] = dataUrl.match(PATTERN) ?? [];
  if (!mimeType || !base64) return null;
  const data = Buffer.from(base64, "base64");
  if (sniffMediaType(data)?.mimeType !== mimeType) return null;
  const extension = mimeType === "image/jpeg" ? "jpg" : mimeType.split("/")[1];
  return { data, mimeType, extension };
}
