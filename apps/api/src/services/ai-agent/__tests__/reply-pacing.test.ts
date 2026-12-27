import { describe, expect, it } from "bun:test";
import {
  type AiReplyTiming,
  getAiReplyTiming,
  readDelayMs,
  typingDurationMs,
} from "../../../config/ai-reply-timing.config.js";
import {
  AiOrchestratorService,
  type InboundAiMessageContext,
} from "../ai-orchestrator.service.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const timing: AiReplyTiming = {
  readDelayMinMs: 40,
  readDelayMaxMs: 40,
  typingCharsPerSec: 8,
  typingMinMs: 2_000,
  typingMaxMs: 20_000,
};

function ctx(content: string): InboundAiMessageContext {
  return {
    companyId: "company-1",
    contactId: "contact-1",
    messageId: crypto.randomUUID(),
    content,
    isGroup: false,
  };
}

/** An orchestrator whose reply pipeline only records what it was asked. */
function recordingOrchestrator() {
  const orchestrator = new AiOrchestratorService();
  orchestrator.setReplyTiming(timing);
  const handled: string[] = [];
  orchestrator.dispatchInboundMessage = async (message) => {
    handled.push(message.content);
  };
  return { orchestrator, handled };
}

describe("AI reply timing config", () => {
  it("uses human-like defaults", () => {
    expect(getAiReplyTiming({})).toEqual({
      readDelayMinMs: 5_000,
      readDelayMaxMs: 15_000,
      typingCharsPerSec: 8,
      typingMinMs: 2_000,
      typingMaxMs: 20_000,
    });
  });

  it("clamps nonsense so replies can never hang for minutes", () => {
    const clamped = getAiReplyTiming({
      AI_REPLY_READ_DELAY_MIN_MS: "999999999",
      AI_REPLY_READ_DELAY_MAX_MS: "5",
      AI_REPLY_TYPING_CHARS_PER_SEC: "0",
      AI_REPLY_TYPING_MAX_MS: "999999999",
    });
    expect(clamped.readDelayMinMs).toBe(120_000);
    expect(clamped.readDelayMaxMs).toBe(120_000);
    expect(clamped.typingCharsPerSec).toBe(1);
    expect(clamped.typingMaxMs).toBe(60_000);
  });

  it("picks the reading delay inside the range", () => {
    const range = getAiReplyTiming({});
    expect(readDelayMs(range, () => 0)).toBe(5_000);
    expect(readDelayMs(range, () => 1)).toBe(15_000);
  });

  it("types longer for longer replies, within bounds", () => {
    const fixed = () => 0.5; // no jitter
    const short = typingDurationMs("Ji bhaiya", timing, fixed);
    const medium = typingDurationMs("x".repeat(80), timing, fixed);
    const long = typingDurationMs("x".repeat(1_000), timing, fixed);
    expect(short).toBe(2_000); // minimum
    expect(medium).toBe(10_000); // 80 chars at 8/s
    expect(long).toBe(20_000); // maximum
  });

  it("varies typing time a little so equal replies do not look scripted", () => {
    const reply = "x".repeat(80);
    expect(typingDurationMs(reply, timing, () => 0)).toBe(8_500);
    expect(typingDurationMs(reply, timing, () => 1)).toBe(11_500);
  });
});

describe("AI reply scheduling", () => {
  it("waits before replying instead of answering instantly", async () => {
    const { orchestrator, handled } = recordingOrchestrator();
    orchestrator.scheduleInboundMessage(ctx("hi"));
    expect(handled).toEqual([]);
    await sleep(80);
    expect(handled).toEqual(["hi"]);
  });

  it("answers a burst of messages once, with the newest message", async () => {
    const { orchestrator, handled } = recordingOrchestrator();
    orchestrator.scheduleInboundMessage(ctx("hi"));
    await sleep(15);
    orchestrator.scheduleInboundMessage(ctx("price koto?"));
    await sleep(15);
    orchestrator.scheduleInboundMessage(ctx("delivery kobe?"));
    await sleep(100);
    expect(handled).toEqual(["delivery kobe?"]);
  });

  it("keeps a message that arrives mid-reply instead of dropping it", async () => {
    const orchestrator = new AiOrchestratorService();
    orchestrator.setReplyTiming(timing);
    // biome-ignore lint/suspicious/noExplicitAny: reach the private state
    const state = orchestrator as any;
    // A reply to this contact is in progress.
    state.processingContacts.add("company-1:contact-1");

    // The live pipeline (scheduling) and a direct dispatch both queue it.
    orchestrator.scheduleInboundMessage(ctx("price koto?"));
    expect(state.rerunRequests.get("company-1:contact-1")?.content).toBe(
      "price koto?",
    );
    await orchestrator.dispatchInboundMessage(ctx("delivery kobe?"));
    expect(state.rerunRequests.get("company-1:contact-1")?.content).toBe(
      "delivery kobe?",
    );
    // Nothing was scheduled to run alongside the reply in progress.
    expect(state.pendingReplies.size).toBe(0);
  });

  it("stops typing early when the customer writes again", async () => {
    const orchestrator = new AiOrchestratorService();
    // biome-ignore lint/suspicious/noExplicitAny: reach the private helper
    const state = orchestrator as any;
    let refreshes = 0;
    const started = Date.now();
    setTimeout(
      () => state.rerunRequests.set("company-1:contact-1", ctx("again")),
      50,
    );
    await state.keepTyping("company-1:contact-1", 30_000, async () => {
      refreshes++;
    });
    // It waits in refresh-sized steps, so it ends after the first step
    // instead of the full 30 seconds.
    expect(Date.now() - started).toBeLessThan(9_000);
    expect(refreshes).toBe(0);
  }, 15_000);

  it("stops typing as soon as the reply is no longer wanted", async () => {
    const orchestrator = new AiOrchestratorService();
    // biome-ignore lint/suspicious/noExplicitAny: reach the private helper
    const state = orchestrator as any;
    let checks = 0;
    const started = Date.now();
    // A person replies right after typing starts.
    await state.keepTyping(
      "company-1:contact-2",
      30_000,
      async () => {},
      async () => {
        checks++;
        return true;
      },
    );
    expect(checks).toBe(1);
    expect(Date.now() - started).toBeLessThan(3_000);
  }, 10_000);

  it("refreshes typing while waiting so WhatsApp keeps showing it", async () => {
    const orchestrator = new AiOrchestratorService();
    // biome-ignore lint/suspicious/noExplicitAny: reach the private helper
    const state = orchestrator as any;
    let refreshes = 0;
    await state.keepTyping("company-1:contact-3", 10_000, async () => {
      refreshes++;
    });
    // Refreshed once, at 8 seconds; the last 2 seconds need no refresh.
    expect(refreshes).toBe(1);
  }, 15_000);

  it("ignores messages without a contact", async () => {
    const { orchestrator, handled } = recordingOrchestrator();
    orchestrator.scheduleInboundMessage({ ...ctx("hi"), contactId: "" });
    await sleep(80);
    expect(handled).toEqual([]);
  });
});
