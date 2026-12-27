import { describe, expect, test } from "bun:test";
import {
  formatPhoneLikeText,
  formatPhoneNumber,
  formatPhoneNumberWithGroups,
} from "./phone";

describe("shared phone display", () => {
  test("adds one plus prefix for WhatsApp phone identities of any length", () => {
    expect(formatPhoneNumber("6580001001")).toBe("+6580001001");
    expect(formatPhoneNumber("+66990001001")).toBe("+66990001001");
    expect(formatPhoneNumberWithGroups("6580001001")).toStartWith("+");
  });

  test("formats numeric fallbacks and individual JIDs", () => {
    expect(formatPhoneLikeText("447700900123")).toBe("+447700900123");
    expect(formatPhoneLikeText("841660001003@s.whatsapp.net")).toBe(
      "+841660001003",
    );
  });

  test("preserves names and group JIDs and hides opaque LIDs", () => {
    expect(formatPhoneLikeText("Mai")).toBe("Mai");
    expect(formatPhoneLikeText("120363380084647857@g.us")).toBe(
      "120363380084647857@g.us",
    );
    expect(formatPhoneLikeText("123456789012345@lid")).toBe(
      "WhatsApp user (ID …2345)",
    );
    expect(formatPhoneLikeText("99112233@hosted.lid")).toBe(
      "WhatsApp user (ID …2233)",
    );
  });
});
