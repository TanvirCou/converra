import { type RawBuilder, sql } from "kysely";

/**
 * The UTC calendar day of a timestamptz column, as "YYYY-MM-DD" text.
 *
 * The trends list their days in UTC and match rows by this text. A plain
 * `DATE(column)` cannot be matched: it follows the database session's timezone,
 * and the driver hands it back as a Date at local midnight, which is the
 * previous day in UTC on a server east of Greenwich.
 */
export function utcDay(column: string): RawBuilder<string> {
  return sql<string>`to_char(${sql.ref(column)} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
}
