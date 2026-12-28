import type { OrderStage, OrderStageInput } from "@converra/shared";
import type { Transaction } from "kysely";
import {
  requireAlso,
  type SalesContext,
  type SalesDb,
  SalesError,
  type SalesTables,
} from "./context.js";
import { settleStock } from "./stock.service.js";

export const MAX_STAGES = 15;

export function listStages(db: SalesDb): Promise<OrderStage[]> {
  return db
    .selectFrom("salesOrderStages")
    .select(["id", "name", "status", "deliveryOnly"])
    .orderBy("position")
    .orderBy("createdAt")
    .execute();
}

export const getOrderStages = (ctx: SalesContext) => listStages(ctx.db);

/**
 * The step an order is at. Its own step counts only while the status agrees:
 * a courier or an import moves the status alone, and the order then stands at
 * the first step of that status. Partial and returned orders have no step.
 */
export function stageOf(
  stages: OrderStage[],
  order: { status: string; stageId: string | null },
): OrderStage | null {
  const matching = stages.filter((stage) => stage.status === order.status);
  return (
    matching.find((stage) => stage.id === order.stageId) ?? matching[0] ?? null
  );
}

/** A new order starts open; any other status is a change to it. */
export function refuseHiddenEdit(ctx: SalesContext, status = "PENDING") {
  if (status === "PENDING") return;
  refuseHiddenCancel(ctx, status);
  requireAlso(
    ctx,
    "can_edit_orders",
    "You may only add new orders as pending.",
  );
}

/** A new status can cancel an order too, so it needs the same permission. */
export function refuseHiddenCancel(ctx: SalesContext, status: string) {
  if (status === "CANCELLED" || status === "RETURNED") {
    requireAlso(
      ctx,
      "can_cancel_orders",
      "You may not cancel orders or mark them returned.",
    );
  }
}

export async function setOrderStage(
  ctx: SalesContext,
  orderId: string,
  stageId: string,
) {
  const stage = await ctx.db
    .selectFrom("salesOrderStages")
    .select(["name", "status"])
    .where("id", "=", stageId)
    .executeTakeFirst();
  if (!stage) {
    throw new SalesError("That step no longer exists. Reload the page.", 404);
  }
  refuseHiddenCancel(ctx, stage.status);
  await ctx.db.transaction().execute(async (trx) => {
    const result = await trx
      .updateTable("salesOrders")
      .set({ stageId, status: stage.status, updatedAt: new Date() })
      .where("id", "=", orderId)
      .executeTakeFirst();
    if (result.numUpdatedRows === 0n) {
      throw new SalesError("Order not found.", 404);
    }
    await settleStock(trx, ctx.userId, [orderId], { allowShort: true });
  });
  return { success: true, stageName: stage.name };
}

/** Move a workspace to other steps, keeping the ones it already has. */
export async function applySuggestedStages(
  trx: Transaction<SalesTables>,
  steps: OrderStageInput[],
) {
  const current = await listStages(trx);
  await replaceStages(
    trx,
    steps.map((step) => ({
      ...step,
      id: current.find(
        (stage) =>
          stage.status === step.status &&
          stage.name.toLowerCase() === step.name.toLowerCase(),
      )?.id,
    })),
  );
}

/** Replace the whole list; the order given is the order shown. */
export async function saveOrderStages(
  ctx: SalesContext,
  input: OrderStageInput[],
) {
  const names = input.map((stage) => stage.name.trim().toLowerCase());
  if (new Set(names).size !== names.length) {
    throw new SalesError("Two steps have the same name.");
  }
  for (const [status, label] of [
    ["PENDING", "open"],
    ["COMPLETED", "delivered"],
    ["CANCELLED", "cancelled"],
  ] as const) {
    if (!input.some((stage) => stage.status === status)) {
      throw new SalesError(`Keep at least one ${label} step.`);
    }
  }

  await ctx.db.transaction().execute((trx) => replaceStages(trx, input));
  return { success: true };
}

async function replaceStages(
  trx: Transaction<SalesTables>,
  input: OrderStageInput[],
) {
  const current = await trx
    .selectFrom("salesOrderStages")
    .select(["id", "status"])
    .forUpdate()
    .execute();
  const known = new Map(current.map((stage) => [stage.id, stage.status]));
  for (const stage of input) {
    if (!stage.id) continue;
    const status = known.get(stage.id);
    if (!status) {
      throw new SalesError(
        "The steps were changed by someone else. Reload the page.",
        409,
      );
    }
    // Orders already at this step would silently leave it.
    if (status !== stage.status) {
      throw new SalesError(
        `What “${stage.name}” means cannot change. Remove it and add a new step.`,
      );
    }
  }
  const kept = input.flatMap((stage) => stage.id ?? []);
  const removed = [...known.keys()].filter((id) => !kept.includes(id));
  if (removed.length > 0) {
    await trx
      .deleteFrom("salesOrderStages")
      .where("id", "in", removed)
      .execute();
  }
  for (const [position, stage] of input.entries()) {
    const name = stage.name.trim();
    const deliveryOnly =
      stage.status === "PENDING" && (stage.deliveryOnly ?? false);
    if (stage.id) {
      await trx
        .updateTable("salesOrderStages")
        .set({ name, position, deliveryOnly })
        .where("id", "=", stage.id)
        .execute();
    } else {
      await trx
        .insertInto("salesOrderStages")
        .values({ name, status: stage.status, position, deliveryOnly })
        .execute();
    }
  }
}
