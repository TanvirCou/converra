import { describe, expect, test } from "bun:test";
import {
  getReactorIdentityLabel,
  resolveReactorAvatarUrl,
} from "./MessageReactions";

describe("reaction identity labels", () => {
  test("shows the canonical phone number instead of a private LID", () => {
    expect(
      getReactorIdentityLabel({
        reactorJid: "277000000001002@lid",
        reactorPhoneNumber: "+841660001003",
      }),
    ).toBe("+841660001003");
  });

  test("formats a phone JID when no separately resolved number is needed", () => {
    expect(
      getReactorIdentityLabel({
        reactorJid: "841660001003@s.whatsapp.net",
      }),
    ).toBe("+841660001003");
  });

  test("resolves avatar from reaction reactorAvatarUrl when http URL is provided", () => {
    expect(
      resolveReactorAvatarUrl({
        reactorJid: "8801600001001@s.whatsapp.net",
        reactorPhoneNumber: "+8801600001001",
        reactorAvatarUrl: "https://example.com/avatar.jpg",
        isOwn: false,
      }),
    ).toBe("https://example.com/avatar.jpg");
  });

  test("falls back to group participant profilePictureUrl when reactorAvatarUrl is s3:// or null", () => {
    const participants = [
      {
        jid: "8801600001001@s.whatsapp.net",
        phoneNumber: "+8801600001001",
        mentionIds: ["8801600001001"],
        contactId: "contact-1",
        profilePictureUrl: "https://example.com/sundori.jpg",
      },
    ];

    expect(
      resolveReactorAvatarUrl(
        {
          reactorJid: "8801600001001@s.whatsapp.net",
          reactorPhoneNumber: "+8801600001001",
          reactorAvatarUrl: "s3://whatsapp-media/media/test.jpg",
          isOwn: false,
        },
        participants,
      ),
    ).toBe("https://example.com/sundori.jpg");
  });

  test("uses currentUserAvatarUrl for own reaction", () => {
    expect(
      resolveReactorAvatarUrl(
        {
          reactorJid: "current-user",
          isOwn: true,
        },
        [],
        "https://example.com/me.jpg",
      ),
    ).toBe("https://example.com/me.jpg");
  });
});
