/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isPunct, isWord, type Token } from './statement-tokens'

/**
 * The words a statement may write before `(` and still be answered by a read
 * replica (`access-statement.ts`): the built-in functions the engine's own
 * reads of app tables call, and the grammar that opens a parenthesis.
 *
 * A function runs whatever its body reads, and a built-in can run a query it
 * is given as text (`ts_stat`, `query_to_xml`) or look a name up (a sequence,
 * a relation, a text search configuration). No list of the dangerous ones can
 * be complete, so this is the list of the ones that may go, and any other
 * word before `(` keeps the statement on the primary.
 *
 * How it was derived, on PostgreSQL: every statement the engine sent
 * while the records API's list, single-record, aggregate, percentile, view,
 * search, link-label, lookup, rollup and masked-field end-to-end specs ran was
 * captured, and every word before `(` in the ones read on a replica was
 * listed; then the record filter, sort, aggregate and translation builders
 * (`table-queries/`, `value-set-membership.ts`, `translatable-value-sql.ts`,
 * `sql-translatable-columns.ts`, `dialect-sql-strategy.ts`) were read for the
 * reads no spec reached (`now`, `nullif`, `jsonb_array_elements_text`,
 * `jsonb_path_query_array`). A function is listed only when it neither reads a
 * relation, nor runs a query given as text, nor looks a name up: so the
 * full-text search reads, whose `to_tsvector('simple', …)` and `to_tsquery`
 * look their configuration up by name, stay on the primary. The test beside
 * this file holds the captured shapes: one sent to the primary by this list
 * fails it, and is answered by adding its function here only on the same terms.
 */
const ENGINE_READ_FUNCTIONS: ReadonlySet<string> = new Set([
  'avg',
  'coalesce',
  'count',
  'date_trunc',
  'jsonb_array_elements_text',
  'jsonb_path_query_array',
  'lower',
  'max',
  'min',
  'now',
  'nullif',
  'percentile_cont',
  'pg_typeof',
  'row_number',
  'string_agg',
  'sum',
  'to_char',
])

/**
 * Keywords that open a parenthesis in the engine's reads (`IN (`, `EXISTS (`,
 * `CAST (`, `WITHIN GROUP (`) and the other keywords PostgreSQL reserves:
 * written without quotes, none of them can name a function.
 */
const GRAMMAR_WORDS: ReadonlySet<string> = new Set([
  'all',
  'and',
  'any',
  'array',
  'as',
  'case',
  'cast',
  'distinct',
  'else',
  'except',
  'exists',
  'from',
  'group',
  'having',
  'in',
  'intersect',
  'lateral',
  'limit',
  'not',
  'offset',
  'on',
  'or',
  'select',
  'some',
  'then',
  'union',
  'using',
  'values',
  'when',
  'where',
  'with',
])

/**
 * Keywords PostgreSQL also accepts as a function's name, grammar only where
 * they stand: `BY (` after `ORDER`, `GROUP` or `PARTITION`, and a window's
 * `OVER (` after the call it windows.
 */
const PLACED_WORDS: ReadonlyMap<string, (before: Token | undefined) => boolean> = new Map([
  ['by', (before: Token | undefined) => isWord(before, 'order', 'group', 'partition')],
  ['over', (before: Token | undefined) => isPunct(before, ')')],
])

/**
 * Whether the word at `index`, followed by `(`, is a call a replica may run:
 * one of the engine's functions or grammar, written without quotes or a
 * schema; or, written after `AS`, an alias's list of column names (or a cast's
 * type modifier).
 */
export const isEngineReadCall = (tokens: readonly Token[], index: number): boolean => {
  const token = tokens[index]
  const before = tokens[index - 1]
  if (token?.kind !== 'name' || isPunct(before, '.')) return false
  if (isWord(before, 'as')) return true
  if (token.quoted) return false
  const placed = PLACED_WORDS.get(token.value)
  if (placed !== undefined) return placed(before)
  return ENGINE_READ_FUNCTIONS.has(token.value) || GRAMMAR_WORDS.has(token.value)
}
