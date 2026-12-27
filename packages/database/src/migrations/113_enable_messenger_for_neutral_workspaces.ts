import { type Kysely, sql } from "kysely";

/**
 * Offer Messenger to every workspace that already runs on the channel spine.
 *
 * The `meta_cloud` provider flag only makes Messenger available: nothing
 * connects until a workspace owner saves their own Meta app and picks Pages,
 * so turning it on changes no existing conversation. Only workspaces whose
 * write authority is already `neutral` are touched; a `legacy` workspace keeps
 * its WhatsApp-only path, because moving it changes how its messages are
 * stored and sent and is a decision of its own.
 *
 * Providers already enabled (Telegram) are kept, a workspace that has
 * `meta_cloud` already is left alone, and the revision advances by exactly
 * one as the flag table's trigger requires, which also records the change in
 * its audit table. Kysely runs this once; run again by hand it would change
 * nothing, since every row it updates no longer matches.
 */
const REVISION = "migration:113_enable_messenger";

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    UPDATE public.channel_spine_workspace_flags
    SET enabled_providers = array_append(enabled_providers, 'meta_cloud'),
        provider_enable_revision = ${REVISION},
        revision = revision + 1
    WHERE write_authority = 'neutral'
      AND NOT ('meta_cloud' = ANY (enabled_providers))
  `.execute(db);
}

/** Withdraw Messenger only where this migration granted it. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    UPDATE public.channel_spine_workspace_flags
    SET enabled_providers = array_remove(enabled_providers, 'meta_cloud'),
        provider_enable_revision = CASE
          WHEN cardinality(array_remove(enabled_providers, 'meta_cloud')) = 0
            THEN NULL
          ELSE 'migration:113_enable_messenger:down'
        END,
        revision = revision + 1
    WHERE provider_enable_revision = ${REVISION}
      AND 'meta_cloud' = ANY (enabled_providers)
  `.execute(db);
}
