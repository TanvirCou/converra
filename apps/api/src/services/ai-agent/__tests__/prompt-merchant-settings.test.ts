import { describe, expect, it } from "bun:test";
import {
  buildSystemPrompt,
  type MerchantPromptContext,
  PERSONA_TONE_GUIDES,
} from "../gemini/prompts.js";

const base: MerchantPromptContext = {
  storeName: "Test Store",
  personaName: "Maya",
  personaTone: "friendly",
  businessHoursText: "10 AM - 8 PM",
  isWithinBusinessHours: true,
  insideDhakaFee: 0,
  subDhakaFee: 0,
  outsideDhakaFee: 0,
  outsideDhakaAdvanceRequired: false,
  outsideDhakaAdvanceAmount: 0,
  paymentMethods: [],
};

const instructions = `### POSITIVE DIRECTIVES (What AI MUST do):
- Always mention free gift wrap.

### NEGATIVE GUARDRAILS (What AI MUST NOT do / Strict Avoid List):
- NEVER offer discount codes.`;

describe("buildSystemPrompt merchant settings", () => {
  it.each(["friendly", "formal", "enthusiastic"] as const)(
    "includes the %s tone guide",
    (tone) => {
      const prompt = buildSystemPrompt({ ...base, personaTone: tone });
      expect(prompt).toContain(PERSONA_TONE_GUIDES[tone]);
      for (const other of Object.keys(PERSONA_TONE_GUIDES)) {
        if (other !== tone) {
          expect(prompt).not.toContain(
            PERSONA_TONE_GUIDES[other as typeof tone],
          );
        }
      }
    },
  );

  it("no longer hardcodes a friendly, energetic voice", () => {
    const prompt = buildSystemPrompt({ ...base, personaTone: "formal" });
    expect(prompt).not.toContain("Be friendly, energetic");
  });

  it("puts merchant settings in priority order before the default style", () => {
    const prompt = buildSystemPrompt({
      ...base,
      customInstructions: instructions,
      faqs: [{ question: "Delivery?", answer: "3 days" }],
    });
    const at = (text: string) => {
      const index = prompt.indexOf(text);
      expect(index).toBeGreaterThanOrEqual(0);
      return index;
    };
    expect(at("PRIORITY OF RULES")).toBeLessThan(at("STRICT GUARDRAILS"));
    expect(at("STRICT GUARDRAILS")).toBeLessThan(at("Q&A KNOWLEDGE BASE &"));
    expect(at("Q&A KNOWLEDGE BASE &")).toBeLessThan(at("MERCHANT DIRECTIVES"));
    expect(at("MERCHANT DIRECTIVES")).toBeLessThan(at("PERSONA TONE (SET"));
    expect(at("PERSONA TONE (SET")).toBeLessThan(at("DEFAULT WHATSAPP"));
  });

  it("repeats guardrails as a final check only when there are guardrails", () => {
    const withRules = buildSystemPrompt({
      ...base,
      customInstructions: instructions,
    });
    expect(withRules).toContain("FINAL CHECK BEFORE EVERY REPLY");
    expect(withRules.trimEnd().endsWith("- NEVER offer discount codes.")).toBe(
      true,
    );
    expect(withRules).toContain("- Always mention free gift wrap.");

    expect(buildSystemPrompt(base)).not.toContain("FINAL CHECK");
  });
});
