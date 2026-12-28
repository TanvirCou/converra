/**
 * Message Action Routes
 *
 * Routes for individual message actions: star, delete.
 */
import { toDbDate } from "@converra/shared";
import { Hono } from "hono";
import { notFound } from "../../lib/errors.js";
import { successData } from "../../lib/response.js";
import { getRouteContext } from "../../middleware/context.js";
import { requireMessageVisibility } from "../../middleware/resource-visibility.js";
import { requirePermission } from "../../middleware/tenant.js";
import { auditDeletedMessages } from "../../services/access-audit.service.js";
import { PERMISSIONS } from "../../services/permission.service.js";

export const actionRoutes = new Hono();

actionRoutes.use("/:id/*", requireMessageVisibility());

// A star shows for the whole workspace.
const canStar = requirePermission(PERMISSIONS.CAN_SEND_MESSAGES);

/**
 * POST /:id/star - Star a message
 */
actionRoutes.post("/:id/star", canStar, async (c) => {
  const { tenantDb } = getRouteContext(c);
  const messageId = c.req.param("id")!;

  const updated = await tenantDb
    .updateTable("messages")
    .set({ is_starred: true })
    .where("id", "=", messageId)
    .returning(["id", "is_starred"])
    .executeTakeFirst();

  if (!updated) {
    return notFound(c, "Message");
  }

  return successData(c, { isStarred: true });
});

/**
 * DELETE /:id/star - Unstar a message
 */
actionRoutes.delete("/:id/star", canStar, async (c) => {
  const { tenantDb } = getRouteContext(c);
  const messageId = c.req.param("id")!;

  const updated = await tenantDb
    .updateTable("messages")
    .set({ is_starred: false })
    .where("id", "=", messageId)
    .returning(["id", "is_starred"])
    .executeTakeFirst();

  if (!updated) {
    return notFound(c, "Message");
  }

  return successData(c, { isStarred: false });
});

/**
 * DELETE /:id - Soft delete a message
 */
actionRoutes.delete(
  "/:id",
  requireMessageVisibility(),
  requirePermission(PERMISSIONS.CAN_DELETE),
  async (c) => {
    const { tenantDb } = getRouteContext(c);
    const messageId = c.req.param("id")!;

    const updated = await tenantDb
      .updateTable("messages")
      .set({ deleted_at: toDbDate() })
      .where("id", "=", messageId)
      .returning(["id", "deleted_at"])
      .executeTakeFirst();

    if (!updated) {
      return notFound(c, "Message");
    }

    await auditDeletedMessages(c, [updated.id]);
    return successData(c, { id: updated.id, deletedAt: updated.deleted_at });
  },
);
