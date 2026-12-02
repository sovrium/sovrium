/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { TransactionLike } from '../sql/sql-execution'

/**
 * Whether the text form of each named column ($2, comma-separated) of the
 * table $1 is IMMUTABLE: a binary cast to text, or a cast function marked so,
 * or, with no cast, the output function of the type (a domain's base type).
 */
const PG_TEXT_CASTS_IMMUTABLE_SQL = `SELECT coalesce(bool_and(CASE
    WHEN c.castmethod = 'b' THEN true
    WHEN c.castmethod = 'f' THEN p.provolatile = 'i'
    ELSE o.provolatile = 'i'
  END), false) AS immutable
  FROM pg_attribute a
  JOIN pg_type t ON t.oid = a.atttypid
  JOIN pg_type b ON b.oid = CASE WHEN t.typtype = 'd' THEN t.typbasetype ELSE t.oid END
  JOIN pg_proc o ON o.oid = b.typoutput
  LEFT JOIN pg_cast c ON c.castsource = b.oid AND c.casttarget = 'text'::regtype
  LEFT JOIN pg_proc p ON p.oid = c.castfunc
  WHERE a.attrelid = to_regclass(quote_ident($1))
    AND a.attname = ANY(string_to_array($2, ','))
    AND NOT a.attisdropped`

/**
 * Whether the database marks the text form of each of `columns` of `table`
 * IMMUTABLE, as an index expression needs: a binary cast, a cast function, or
 * else the type's output function, read on a domain's base type.
 */
export const textCastsAreImmutable = async (
  tx: TransactionLike,
  table: string,
  columns: readonly string[]
): Promise<boolean> => {
  if (columns.length === 0) return true
  const rows = (await tx.unsafe(PG_TEXT_CASTS_IMMUTABLE_SQL, [
    table,
    columns.join(','),
  ])) as readonly { readonly immutable?: unknown }[]
  return rows[0]?.immutable === true
}
