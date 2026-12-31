/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { isWrittenInPieces } from '@/domain/kernel/matching/plain-letters'
import { likePatternOf } from '@/domain/kernel/sql/like-pattern'
import {
  plainLikePatternOf,
  spellingGlobOf,
  spellingOpeningRegexOf,
  spellingRegexOf,
} from '@/domain/kernel/sql/spelling-pattern'
import { LIKE_ESCAPE_CHARACTER } from '@/domain/kernel/sql/sql-formatting'
import type { TenantDialect } from './statement/tenant-relation'

/** A `GLOB` pattern of a text holding a character outside ASCII. */
const BEYOND_ASCII = '*[^\u0001-\u007f]*'

/**
 * "The text of `column` holds `term`", whatever the accents and the capitals of
 * either: what a search asks, and never what a filter compares. Every pattern
 * is bound; `column` is an identifier, or an expression over one.
 *
 * SQLite reads the plain spelling first, with the `LIKE` it is fast at, and
 * tries the spellings of each letter only on a text holding a character outside
 * ASCII: a text without one has no other spelling to find. PostgreSQL reads one
 * regular expression, and calls no function a read replica would refuse; a long
 * term is held against its opening letters first, in the order written, since the
 * whole of it costs far more per text and most texts hold not even its opening.
 *
 * A term written in pieces (`e` then its accent, {@link isWrittenInPieces}) is
 * also looked for as typed: a name copied from a text stored that way finds it.
 */
export const searchTextFragment = (
  dialect: TenantDialect,
  column: Readonly<SQL>,
  term: string
): Readonly<SQL> => {
  const text = sql`CAST(${column} AS TEXT)`
  // sql-literal: keyword -- the escape character is a module constant
  const escape = sql.raw(`'${LIKE_ESCAPE_CHARACTER}'`)
  const matches = dialect.sql.byEngine({
    sqlite: () =>
      sql`(lower(${text}) LIKE ${plainLikePatternOf(term)} ESCAPE ${escape} OR (${text} GLOB ${BEYOND_ASCII} AND ${text} GLOB ${spellingGlobOf(term)}))`,
    postgres: () => {
      const opening = spellingOpeningRegexOf(term)
      const whole = sql`${text} ~ ${spellingRegexOf(term)}`
      return opening === undefined ? whole : sql`(${text} ~ ${opening} AND ${whole})`
    },
  })()
  if (!isWrittenInPieces(term)) return matches
  return sql`(${matches} OR lower(${text}) LIKE lower(${likePatternOf('contains', term)}) ESCAPE ${escape})`
}
