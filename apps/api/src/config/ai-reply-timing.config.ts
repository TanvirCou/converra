/**
 * Human-like pacing for autonomous AI replies.
 *
 * Environment variables (all optional, milliseconds unless noted):
 * - AI_REPLY_READ_DELAY_MIN_MS / AI_REPLY_READ_DELAY_MAX_MS
 *     Random wait after a customer message before the AI starts, as if it
 *     were reading (default 5000–15000). Every new message from the same
 *     customer restarts the wait, so a burst gets one combined reply.
 * - AI_REPLY_TYPING_CHARS_PER_SEC
 *     Typing speed used to size the "typing…" indicator (default 8).
 * - AI_REPLY_TYPING_MIN_MS / AI_REPLY_TYPING_MAX_MS
 *     Bounds for how long "typing…" shows (default 2000–20000).
 *
 * Values are clamped so a typo cannot make replies hang for minutes.
 */

export interface AiReplyTiming {
  readDelayMinMs: number;
  readDelayMaxMs: number;
  typingCharsPerSec: number;
  typingMinMs: number;
  typingMaxMs: number;
}

const HARD_MAX_READ_DELAY_MS = 120_000;
const HARD_MAX_TYPING_MS = 60_000;

function parseNonNegative(value: string | undefined, fallback: number): number {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function getAiReplyTiming(
  env: Record<string, string | undefined> = process.env,
): AiReplyTiming {
  const readDelayMinMs = clamp(
    parseNonNegative(env.AI_REPLY_READ_DELAY_MIN_MS, 5_000),
    0,
    HARD_MAX_READ_DELAY_MS,
  );
  const typingMinMs = clamp(
    parseNonNegative(env.AI_REPLY_TYPING_MIN_MS, 2_000),
    0,
    HARD_MAX_TYPING_MS,
  );
  return {
    readDelayMinMs,
    readDelayMaxMs: clamp(
      parseNonNegative(env.AI_REPLY_READ_DELAY_MAX_MS, 15_000),
      readDelayMinMs,
      HARD_MAX_READ_DELAY_MS,
    ),
    typingCharsPerSec: clamp(
      parseNonNegative(env.AI_REPLY_TYPING_CHARS_PER_SEC, 8),
      1,
      100,
    ),
    typingMinMs,
    typingMaxMs: clamp(
      parseNonNegative(env.AI_REPLY_TYPING_MAX_MS, 20_000),
      typingMinMs,
      HARD_MAX_TYPING_MS,
    ),
  };
}

/** No waiting at all, for tests that exercise the reply pipeline directly. */
export const IMMEDIATE_AI_REPLY_TIMING: AiReplyTiming = {
  readDelayMinMs: 0,
  readDelayMaxMs: 0,
  typingCharsPerSec: 100,
  typingMinMs: 0,
  typingMaxMs: 0,
};

/** Random wait before the AI starts on a message. */
export function readDelayMs(
  timing: AiReplyTiming,
  random: () => number = Math.random,
): number {
  const span = timing.readDelayMaxMs - timing.readDelayMinMs;
  return Math.round(timing.readDelayMinMs + random() * span);
}

/**
 * How long "typing…" should show for a reply: proportional to its length,
 * within the bounds, with ±15% jitter so equal replies do not look scripted.
 */
export function typingDurationMs(
  reply: string,
  timing: AiReplyTiming,
  random: () => number = Math.random,
): number {
  const base = (reply.length / timing.typingCharsPerSec) * 1000;
  const jittered = base * (0.85 + random() * 0.3);
  return Math.round(clamp(jittered, timing.typingMinMs, timing.typingMaxMs));
}
