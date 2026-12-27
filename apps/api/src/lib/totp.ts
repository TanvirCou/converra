import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** RFC 6238 with the settings every authenticator app assumes. */
const STEP_SECONDS = 30;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function createTotpSecret(): string {
  // 32 characters of 5 bits: the 160 bits the RFC recommends.
  return Array.from(randomBytes(32), (byte) => ALPHABET[byte % 32]).join("");
}

function decodeSecret(secret: string): Buffer {
  let bits = "";
  for (const char of secret) {
    bits += ALPHABET.indexOf(char).toString(2).padStart(5, "0");
  }
  return Buffer.from(
    (bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)),
  );
}

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", decodeSecret(secret))
    .update(counter)
    .digest();
  const offset = digest[19] & 0xf;
  const number = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 1_000_000).padStart(6, "0");
}

export const currentTotpStep = (now = Date.now()) =>
  Math.floor(now / 1000 / STEP_SECONDS);

/** The time step the code belongs to, or null. One step of clock drift. */
export function matchTotpStep(
  secret: string,
  code: string,
  now = Date.now(),
): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = currentTotpStep(now);
  for (const step of [current, current - 1, current + 1]) {
    if (timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code)))
      return step;
  }
  return null;
}

export const totpUri = (secret: string, email: string) =>
  `otpauth://totp/${encodeURIComponent(`Converra admin:${email}`)}?secret=${secret}&issuer=${encodeURIComponent("Converra admin")}`;
