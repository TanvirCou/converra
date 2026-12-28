import { zValidator } from "../../lib/validator.js";
import { Hono } from "hono";
import { forbidden, notFound } from "../../lib/errors.js";
import { successData } from "../../lib/response.js";
import { assignContactSchema } from "../../lib/schemas/index.js";
import { getRouteContext } from "../../middleware/context.js";
import { requirePermission } from "../../middleware/permission.js";
import { decideContactAssignment } from "../../services/assignment-policy.js";
import { resolveWorkflowIdentity } from "../../services/channel-workflow.service.js";
import {
  assignContactToUser,
  assignConversationToUser,
  getCurrentAssignment,
  getCurrentConversationAssignment,
  unassignContact,
  unassignConversation,
} from "../../services/contact.service.js";
import {
  getMemberWithPermissions,
  PERMISSIONS,
} from "../../services/permission.service.js";

export const conversationAssignmentRoutes = new Hono();

conversationAssignmentRoutes.get("/:id/assignment", async (c) => {
  const { tenantDb } = getRouteContext(c);
  const identity = await resolveWorkflowIdentity(tenantDb, c.req.param("id")!);
  if (!identity) return notFound(c, "Conversation");
  const assignment = identity.contactId
    ? await getCurrentAssignment(tenantDb, identity.contactId)
    : await getCurrentConversationAssignment(
        tenantDb,
        identity.conversationId!,
      );
  return successData(c, assignment ?? null);
});

conversationAssignmentRoutes.post(
  "/:id/assign",
  zValidator("json", assignContactSchema),
  async (c) => {
    const { tenantDb, user, companyId, permissions } = getRouteContext(c);
    const identity = await resolveWorkflowIdentity(
      tenantDb,
      c.req.param("id")!,
    );
    if (!identity) return notFound(c, "Conversation");
    const targetUserId = c.req.valid("json").targetUserId ?? user.id;
    if (!(await getMemberWithPermissions(companyId, targetUserId))) {
      return notFound(c, "Company member");
    }

    const { contactId, conversationId } = identity;
    const assignment = await tenantDb.transaction().execute(async (trx) => {
      // Locked like the contact route, so two takeovers cannot cross.
      await trx
        .selectFrom(contactId ? "contacts" : "conversations")
        .select("id")
        .where("id", "=", (contactId ?? conversationId)!)
        .forUpdate()
        .execute();
      const current = contactId
        ? await getCurrentAssignment(trx, contactId)
        : await getCurrentConversationAssignment(trx, conversationId!);
      const decision = decideContactAssignment({
        actorUserId: user.id,
        targetUserId,
        currentAssigneeId: current?.assigned_to,
        targetIsCompanyMember: true,
        canAssignContacts: permissions.can_assign_contacts,
        canSendMessages: permissions.can_send_messages,
      });
      if (decision !== "allow") return null;
      if (contactId) {
        return assignContactToUser(trx, contactId, targetUserId, user.id);
      }
      await assignConversationToUser(
        trx,
        conversationId!,
        targetUserId,
        user.id,
      );
      return getCurrentConversationAssignment(trx, conversationId!);
    });
    if (!assignment) {
      return forbidden(
        c,
        "Permission denied: can_assign_contacts is required to assign this conversation",
      );
    }
    return successData(c, assignment, 201);
  },
);

conversationAssignmentRoutes.delete(
  "/:id/assign",
  requirePermission(PERMISSIONS.CAN_ASSIGN_CONTACTS),
  async (c) => {
    const { tenantDb } = getRouteContext(c);
    const identity = await resolveWorkflowIdentity(
      tenantDb,
      c.req.param("id")!,
    );
    if (!identity) return notFound(c, "Conversation");
    if (identity.contactId) {
      await unassignContact(tenantDb, identity.contactId);
    } else {
      await unassignConversation(tenantDb, identity.conversationId!);
    }
    return successData(c, { unassigned: true });
  },
);
