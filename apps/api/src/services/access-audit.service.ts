/**
 * Audit records for who may use a workspace: roles, custom access, membership,
 * sign-ins, and deleted messages.
 *
 * Every function runs after the change it describes and never throws, so a
 * failing record cannot undo or block that change.
 */
import { db } from "@converra/database";
import type { Context } from "hono";
import { createLogger, formatError } from "../lib/logger.js";
import { getRouteContext } from "../middleware/context.js";
import {
  type AuditAction,
  createAuditLog,
  getClientIp,
} from "./audit.service.js";
import {
  getEffectivePermissions,
  getPermissionDescriptions,
  type MemberPermissions,
} from "./permission.service.js";
import { getUserNames } from "./user.service.js";

const logger = createLogger("AccessAudit");

/** Records a change to one member, naming them as they are called now. */
export async function auditMember(
  c: Context,
  action: Extract<AuditAction, `member.${string}`>,
  memberId: string,
  details: Record<string, unknown> = {},
): Promise<void> {
  const names = await getUserNames([memberId]);
  await createAuditLog({
    companyId: c.get("companyId"),
    userId: c.get("user").id,
    action,
    entityType: "member",
    entityId: memberId,
    details: { memberName: names.get(memberId) ?? "Unknown", ...details },
    ipAddress: getClientIp(c),
  });
}

/** What a member may do right now, or null when they are not in the company. */
export async function getMemberAccess(
  companyId: string,
  memberId: string,
): Promise<MemberPermissions | null> {
  const member = await db
    .selectFrom("company_members")
    .select(["role", "permissions"])
    .where("company_id", "=", companyId)
    .where("user_id", "=", memberId)
    .executeTakeFirst();
  return member
    ? getEffectivePermissions(
        member.role,
        member.permissions as Record<string, boolean>,
      )
    : null;
}

/** The access that was given and taken, by the names the team page shows. */
export function describeAccessChange(
  before: MemberPermissions,
  after: MemberPermissions,
): { given?: string; taken?: string } | null {
  const changed = getPermissionDescriptions().filter(
    ({ key }) => before[key] !== after[key],
  );
  if (!changed.length) return null;
  const names = (allowed: boolean) =>
    changed
      .filter(({ key }) => after[key] === allowed)
      .map(({ name }) => name)
      .join(", ");
  const [given, taken] = [names(true), names(false)];
  return { ...(given && { given }), ...(taken && { taken }) };
}

/** Records a change of custom access. Saving the same access records nothing. */
export async function auditAccessChange(
  c: Context,
  memberId: string,
  before: MemberPermissions | null,
  after: MemberPermissions,
): Promise<void> {
  const change = before && describeAccessChange(before, after);
  if (change) {
    await auditMember(c, "member.permissions_changed", memberId, change);
  }
}

/**
 * Records a sign-in or sign-out. An account can belong to several workspaces
 * and signing in opens all of them, so each one gets the record.
 */
export async function auditSession(
  c: Context,
  userId: string,
  action: "user.login" | "user.logout",
  details?: Record<string, unknown>,
): Promise<void> {
  try {
    const companies = await db
      .selectFrom("company_members")
      .innerJoin("companies", "companies.id", "company_members.company_id")
      .select("companies.id")
      .where("company_members.user_id", "=", userId)
      .where("companies.status", "!=", "deleted")
      .execute();
    const ipAddress = getClientIp(c);
    await Promise.all(
      companies.map(({ id }) =>
        createAuditLog({
          companyId: id,
          userId,
          action,
          entityType: "user",
          entityId: userId,
          details,
          ipAddress,
        }),
      ),
    );
  } catch (error) {
    logger.error(
      { err: formatError(error), action },
      "Failed to audit session",
    );
  }
}

/**
 * Records deleted messages, one record per chat. The text itself is left out:
 * the audit log must not keep what somebody deleted.
 */
export async function auditDeletedMessages(
  c: Context,
  messageIds: string[],
): Promise<void> {
  if (!messageIds.length) return;
  const { companyId, tenantDb, user } = getRouteContext(c);
  try {
    const rows = await tenantDb
      .selectFrom("messages")
      .leftJoin("contacts", "contacts.id", "messages.contact_id")
      .select([
        "messages.id",
        "messages.contact_id",
        "contacts.custom_name",
        "contacts.push_name",
        "contacts.phone_number",
      ])
      .where("messages.id", "in", messageIds)
      .execute();
    const chats = Map.groupBy(rows, (row) => row.contact_id);
    for (const [contactId, messages] of chats) {
      const [{ custom_name, push_name, phone_number }] = messages;
      await createAuditLog({
        companyId,
        userId: user.id,
        action: "message.deleted",
        entityType: "message",
        entityId: messages[0].id,
        details: {
          contactName: custom_name || push_name || phone_number || "Unknown",
          contactId,
          messageCount: messages.length,
          ...(messages.length > 1 && {
            messageIds: messages.map(({ id }) => id),
          }),
        },
        ipAddress: getClientIp(c),
      });
    }
  } catch (error) {
    logger.error(
      { err: formatError(error) },
      "Failed to audit deleted messages",
    );
  }
}
