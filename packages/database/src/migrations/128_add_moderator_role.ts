import { type Kysely, sql } from "kysely";

/**
 * A role between admin and member. The defaults of a member change with it:
 * bulk messages move to the moderator, and members may now add customers and
 * orders. Whoever is already in a workspace, or invited to one, keeps the
 * access they have; an owner can reset it to the new defaults.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TYPE member_role ADD VALUE IF NOT EXISTS 'moderator' BEFORE 'member'
  `.execute(db);
  for (const table of ["company_members", "invitations"]) {
    // Overrides win, and a former, wider permission already says yes or no.
    await sql`
      UPDATE ${sql.table(table)} AS t
      SET permissions =
        '{"can_send_bulk_messages": true}'::jsonb
        || CASE WHEN p.own ? 'can_manage_businesses' THEN '{}'::jsonb
           ELSE '{"can_add_customers": false}'::jsonb END
        || CASE WHEN p.own ? 'can_manage_orders' THEN '{}'::jsonb
           ELSE '{"can_add_orders": false}'::jsonb END
        || p.own
      FROM (
        SELECT id, COALESCE(permissions::jsonb, '{}'::jsonb) AS own
        FROM ${sql.table(table)}
      ) AS p
      WHERE p.id = t.id AND t.role = 'member'
    `.execute(db);
  }
}

export async function down(): Promise<void> {
  throw new Error("The moderator role is a forward-only migration");
}
