import { db as publicDb } from "@converra/database";
import {
  BUSINESS_TYPES,
  type BusinessType,
  type SalesSettings,
} from "@converra/shared";
import { type SalesContext, text } from "./context.js";
import { applySuggestedStages } from "./stages.service.js";

export async function getSalesSettings(
  ctx: Pick<SalesContext, "companyId" | "db">,
): Promise<SalesSettings> {
  const [row, ai] = await Promise.all([
    ctx.db.selectFrom("salesSettings").selectAll().executeTakeFirst(),
    publicDb
      .selectFrom("company_ai_settings")
      .select("bkash_number")
      .where("company_id", "=", ctx.companyId)
      .executeTakeFirst(),
  ]);
  return {
    businessType: row?.businessType ?? null,
    deliveryFees: row?.deliveryFees ?? [],
    invoice: {
      name: row?.invoiceName ?? null,
      address: row?.invoiceAddress ?? null,
      phone: row?.invoicePhone ?? null,
      note: row?.invoiceNote ?? null,
    },
    bkashNumber: ai?.bkash_number ?? null,
    aiOrders: row?.aiOrders ?? true,
    aiPictures: row?.aiPictures ?? false,
  };
}

/** Only what is given changes. */
export async function saveSalesSettings(
  ctx: SalesContext,
  input: {
    businessType?: BusinessType;
    /** Also replace the order steps with the ones that suit this type. */
    useSuggestedSteps?: boolean;
    deliveryFees?: SalesSettings["deliveryFees"];
    aiOrders?: boolean;
    aiPictures?: boolean;
    invoice?: { [K in keyof SalesSettings["invoice"]]?: string };
  },
) {
  const values = {
    ...(input.businessType && { businessType: input.businessType }),
    ...(input.deliveryFees && {
      deliveryFees: JSON.stringify(input.deliveryFees),
    }),
    ...(input.aiOrders !== undefined && { aiOrders: input.aiOrders }),
    ...(input.aiPictures !== undefined && { aiPictures: input.aiPictures }),
    ...(input.invoice && {
      invoiceName: text(input.invoice.name),
      invoiceAddress: text(input.invoice.address),
      invoicePhone: text(input.invoice.phone),
      invoiceNote: text(input.invoice.note),
    }),
    updatedAt: new Date(),
  };
  await ctx.db.transaction().execute(async (trx) => {
    await trx
      .insertInto("salesSettings")
      .values(values)
      .onConflict((oc) => oc.column("id").doUpdateSet(values))
      .execute();
    if (input.businessType && input.useSuggestedSteps) {
      await applySuggestedStages(trx, BUSINESS_TYPES[input.businessType].steps);
    }
  });
  return { success: true };
}
