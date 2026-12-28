import { describe, expect, test } from "bun:test";
import type { AuditLog } from "@/hooks/useAudit";
import { formatAuditSummary } from "./AuditLog";

function auditLog(overrides: Partial<AuditLog>): AuditLog {
  return {
    id: "audit-1",
    userId: "user-1",
    actor: { id: "user-1", name: "Maya Chen", email: "maya@example.com" },
    action: "company.updated",
    entityType: "company",
    entityId: "company-1",
    details: null,
    ipAddress: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("audit summaries", () => {
  test("describes role changes with actor and target metadata", () => {
    expect(
      formatAuditSummary(
        auditLog({
          action: "member.role_changed",
          entityType: "member",
          details: {
            memberName: "John Doe",
            oldRole: "member",
            newRole: "admin",
          },
        }),
      ),
    ).toBe("Maya Chen changed John Doe's role from Member to Admin.");
  });

  test("says what access, sessions and deleted messages came to", () => {
    const say = (
      action: AuditLog["action"],
      details: Record<string, unknown> | null,
    ) => formatAuditSummary(auditLog({ action, details }));
    const memberName = "John Doe";
    expect(
      say("member.permissions_changed", {
        memberName,
        given: "Export Data",
        taken: "Send Messages",
      }),
    ).toBe(
      "Maya Chen changed John Doe's access. Given: Export Data. Taken: Send Messages.",
    );
    expect(
      say("member.permissions_changed", { memberName, taken: "Export Data" }),
    ).toBe("Maya Chen took access from John Doe: Export Data.");
    expect(say("member.left", { memberName })).toBe(
      "Maya Chen left the workspace.",
    );
    expect(say("user.login", null)).toBe("Maya Chen signed in.");
    expect(say("user.logout", null)).toBe("Maya Chen signed out.");
    expect(say("user.logout", { otherDevices: 2 })).toBe(
      "Maya Chen signed out other devices: 2.",
    );
    expect(
      say("message.deleted", { contactName: "Rima", messageCount: 1 }),
    ).toBe("Maya Chen deleted a message in the chat with Rima.");
    expect(
      say("message.deleted", { contactName: "Rima", messageCount: 3 }),
    ).toBe("Maya Chen deleted 3 messages in the chat with Rima.");
  });

  test("uses a safe system fallback when no actor is available", () => {
    expect(
      formatAuditSummary(
        auditLog({
          actor: null,
          userId: null,
          action: "conversation.resolved",
          entityType: "conversation",
          entityId: "conversation-123",
        }),
      ),
    ).toBe("System resolved Conversation conversa.");
  });
});
