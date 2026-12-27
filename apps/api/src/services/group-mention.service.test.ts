import { describe, expect, test } from "bun:test";
import {
  areGroupMentionJidsCurrentMembers,
  validateGroupMentionRequest,
} from "./group-mention.service";

describe("group mention validation", () => {
  test("normalizes and deduplicates mention JIDs with matching message tokens", () => {
    expect(
      validateGroupMentionRequest(
        { jid: "120363000000000000@g.us", isGroup: true },
        "Hi @6580000000001001",
        ["6580000000001001:7@lid", "6580000000001001@lid"],
      ),
    ).toEqual({ mentionedJids: ["6580000000001001@lid"] });
  });

  test("rejects mentions outside group conversations", () => {
    expect(
      validateGroupMentionRequest(
        { jid: "6591234567@s.whatsapp.net", isGroup: false },
        "Hi @6580000000001001",
        ["6580000000001001@lid"],
      ).error,
    ).toContain("only supported in group");
  });

  test("rejects invisible mention metadata without a matching token", () => {
    expect(
      validateGroupMentionRequest(
        { jid: "120363000000000000@g.us", isGroup: true },
        "Hi everyone",
        ["6580000000001001@lid"],
      ).error,
    ).toContain("matching @token");
  });

  test("rejects @<id> buried inside an email-shaped substring (@lid)", () => {
    expect(
      validateGroupMentionRequest(
        { jid: "120363000000000000@g.us", isGroup: true },
        "my contact is me@6580000000001001.com please reach out",
        ["6580000000001001@lid"],
      ).error,
    ).toContain("matching @token");
  });

  test("rejects @<id> buried inside an email-shaped substring (@s.whatsapp.net)", () => {
    expect(
      validateGroupMentionRequest(
        { jid: "120363000000000000@g.us", isGroup: true },
        "my email is me@6580000000001001.com",
        ["6580000000001001@s.whatsapp.net"],
      ).error,
    ).toContain("matching @token");
  });

  test("rejects @<id> immediately preceded by letters", () => {
    expect(
      validateGroupMentionRequest(
        { jid: "120363000000000000@g.us", isGroup: true },
        "ping123@6580000000001001 tomorrow",
        ["6580000000001001@lid"],
      ).error,
    ).toContain("matching @token");
  });

  test("rejects @<id> immediately followed by letters", () => {
    expect(
      validateGroupMentionRequest(
        { jid: "120363000000000000@g.us", isGroup: true },
        "reply to @6580000000001001extra please",
        ["6580000000001001@lid"],
      ).error,
    ).toContain("matching @token");
  });

  test("rejects @<id> followed by - (group id separator) for an LID JID", () => {
    expect(
      validateGroupMentionRequest(
        { jid: "120363000000000000@g.us", isGroup: true },
        "see @6580000000001001-1234567890@g.us now",
        ["6580000000001001@lid"],
      ).error,
    ).toContain("matching @token");
  });

  test("accepts a mention token preceded by a parenthesis", () => {
    expect(
      validateGroupMentionRequest(
        { jid: "120363000000000000@g.us", isGroup: true },
        "(@6580000000001001) look here",
        ["6580000000001001@lid"],
      ),
    ).toEqual({ mentionedJids: ["6580000000001001@lid"] });
  });

  test("accepts a mention token for an @s.whatsapp.net JID", () => {
    expect(
      validateGroupMentionRequest(
        { jid: "120363000000000000@g.us", isGroup: true },
        "Hi @6580000000001001 welcome",
        ["6580000000001001@s.whatsapp.net"],
      ),
    ).toEqual({ mentionedJids: ["6580000000001001@s.whatsapp.net"] });
  });

  test("rejects when any one mentioned JID lacks a real @token while another matches", () => {
    expect(
      validateGroupMentionRequest(
        { jid: "120363000000000000@g.us", isGroup: true },
        "Hi @6580000000001001 ping 1209876543210@lid.example.com",
        ["6580000000001001@lid", "1209876543210@lid"],
      ).error,
    ).toContain("matching @token");
  });

  test("requires every mentioned identity to be a current member", () => {
    expect(
      areGroupMentionJidsCurrentMembers(
        ["6580000000001001@lid"],
        ["6580000000001001:4@lid"],
      ),
    ).toBe(true);
    expect(
      areGroupMentionJidsCurrentMembers(
        ["6580000000001001@lid"],
        ["6591234567@s.whatsapp.net"],
      ),
    ).toBe(false);
  });
});
