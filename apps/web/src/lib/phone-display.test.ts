import { describe, expect, test } from "bun:test";
import { formatPhoneLikeText, formatPhoneNumber } from "./utils";

describe("phone number display", () => {
  test("adds the international prefix to an unformatted number", () => {
    expect(formatPhoneNumber("66990001001")).toBe("+66990001001");
  });

  test("keeps a single prefix when one already exists", () => {
    expect(formatPhoneNumber("+841660001003")).toBe("+841660001003");
  });

  test("formats numeric contact-name fallbacks", () => {
    expect(formatPhoneLikeText("447700900123")).toBe("+447700900123");
  });

  test("formats individual WhatsApp JIDs but not group IDs", () => {
    expect(formatPhoneLikeText("6580001001@s.whatsapp.net")).toBe(
      "+6580001001",
    );
    expect(formatPhoneLikeText("120363380084647857@g.us")).toBe(
      "120363380084647857@g.us",
    );
  });

  test("does not modify real contact or connection names", () => {
    expect(formatPhoneLikeText("Set Kyar Wa Lar")).toBe("Set Kyar Wa Lar");
  });
});
