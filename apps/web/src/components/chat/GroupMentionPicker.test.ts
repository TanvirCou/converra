import { describe, expect, test } from "bun:test";
import { shouldShowMentionPhoneNumber } from "./GroupMentionPicker";

describe("mention picker secondary phone number", () => {
  test("keeps saved-name rows visually quiet", () => {
    expect(
      shouldShowMentionPhoneNumber({
        displayName: "Dan Tang",
        phoneNumber: "6580001007",
      }),
    ).toBe(false);
  });

  test("shows the number for an unsaved WhatsApp push name", () => {
    expect(
      shouldShowMentionPhoneNumber({
        displayName: "~ -K",
        phoneNumber: "84320001001",
      }),
    ).toBe(true);
  });

  test("shows the number when it is also used as the display name", () => {
    expect(
      shouldShowMentionPhoneNumber({
        displayName: "+65 8000 1007",
        phoneNumber: "6580001007",
      }),
    ).toBe(true);
  });
});
