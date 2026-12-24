/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  isTypoSearchValue,
  TYPO_SEARCH_OPERATOR,
  type TypoSearchValue,
} from '@/domain/models/app/tables/typo-search-service'
import {
  pgSearchVectorExpression,
  SQLITE_FTS_RECORD_ID_COLUMN,
  sqliteFtsTableName,
} from '@/infrastructure/database/schema/command-search-fts-ddl'
import { pgWordSearchVectorSql } from '@/infrastructure/database/schema/word-search-ddl'
import { dialectSqlStrategyFor } from '@/infrastructure/database/sql/dialect-sql-strategy'
import { allLanguagesTextSqlOn } from '@/infrastructure/database/sql/translatable-value-sql'
import { validateColumnName } from '../statement/validation'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'
import type { SQL } from 'drizzle-orm'

/**
 * The records query's side of a search's second try (one typo per word): one
 * corrected word, looked up in the search index the table already keeps as
 * its exact one-edit neighbours. No row is read to be compared: each neighbour
 * is one lookup in the index's sorted term list, and the rows reached are
 * those holding a real neighbour, as an exact search for that word reaches.
 *
 * ## The two engines
 *
 * SQLite asks the command search's FTS5 mirror, its column filter naming only
 * the reader's searched columns: `{"title"} : ("compte" OR "comtpe" OR …)`.
 * PostgreSQL asks the GIN expression index once per neighbour, repeating its
 * expression byte for byte so the planner uses it. That index covers columns
 * the reader may not read, so when the table has one, a row it returns is kept
 * only if one of her searched columns holds, as a whole word, one of the
 * neighbours the lookups found: a hidden field can neither add a record nor
 * change the total, and the re-check reads her columns for the few words that
 * exist, never for the hundreds listed. A `fullTextSearch` field's own index
 * covers that field alone.
 *
 * ## Why nothing can change a query's meaning
 *
 * The neighbours are built from words the one tokenizer cut, letters and
 * digits only, so no query syntax reaches either engine; each is still quoted
 * for its syntax (FTS5 doubles `"`; PostgreSQL quotes each with
 * `quote_literal`), and the whole list is ONE bound value (rule S3). Column names
 * are validated identifiers before any is spliced into an index expression.
 */

/** A filter leaf carrying one corrected word's lookup over the reader's searched columns. */
interface TypoSearchLeaf {
  readonly field: string
  readonly operator: typeof TYPO_SEARCH_OPERATOR
  readonly value: TypoSearchValue
}

/** Whether a filter node is a second try's lookup leaf. */
export const isTypoSearchLeaf = (node: unknown): node is TypoSearchLeaf => {
  if (typeof node !== 'object' || node === null) return false
  const candidate = node as Readonly<Record<string, unknown>>
  return (
    candidate['operator'] === TYPO_SEARCH_OPERATOR &&
    typeof candidate['field'] === 'string' &&
    isTypoSearchValue(candidate['value'])
  )
}

/** A string quoted for FTS5, embedded quotes doubled. */
const fts5String = (text: string): string => `"${text.replace(/"/g, '""')}"`

/** SQLite: the mirror rows holding a neighbour as a word of one of the searched columns. */
const sqliteLookup = (value: TypoSearchValue): Readonly<SQL> => {
  const mirror = sql.identifier(sqliteFtsTableName(sanitizeTableName(value.table)))
  const columns = value.columns.map(fts5String).join(' ')
  const words = value.neighbours.map(fts5String).join(' OR ')
  return sql`CAST(${sql.identifier('id')} AS TEXT) IN (
      SELECT ${sql.identifier(SQLITE_FTS_RECORD_ID_COLUMN)} FROM ${mirror}
      WHERE ${mirror} MATCH ${`{${columns}} : (${words})`}
    )`
}

/**
 * PostgreSQL: the rows the index finds a neighbour in, kept when a searched
 * column holds it.
 *
 * ONE index lookup per neighbour (`unnest` over the bound list, each word its
 * own `@@`), gathered into an array of ids the outer read reaches through its
 * primary key. Not one `@@` of every neighbour OR-ed: the planner prices a
 * tsquery of hundreds of alternatives as matching nearly every row and scans
 * the table instead, the cost this lookup exists to avoid; per word, it prices
 * each lookup as the index scan it is, whatever the word.
 */
const pgLookup = (value: TypoSearchValue): Readonly<SQL> => {
  const relation = sql.identifier(sanitizeTableName(value.table))
  const words = sql`unnest(string_to_array(${value.neighbours.join(' ')}, ' '))`
  const lexeme = sql`to_tsquery('simple', quote_literal("typo_word"."word"))`
  const { gate } = value
  const found =
    gate.kind === 'fields'
      ? sql.join(
          gate.fields.map((field) => sql`${pgWordSearchVectorSql(field)} @@ ${lexeme}`),
          sql` OR `
        )
      : pgTableIndexMatch(gate, lexeme)
  const hits = sql`${words} AS "typo_word"("word")
      CROSS JOIN LATERAL (SELECT ${sql.identifier('id')} FROM ${relation} WHERE ${found}) AS "typo_hit"`
  const ids = sql`ARRAY(SELECT "typo_hit"."id" FROM ${hits})`
  // A row the index found through a column she may not read is dropped by re-reading her columns;
  // when she reads every column the index covers, no row can be found through another.
  const hides =
    gate.kind === 'table' && gate.columns.some((column) => !value.columns.includes(column))
  if (!hides) return sql`(${sql.identifier('id')} = ANY(${ids}))`
  // The re-check asks only for the neighbours the index really holds, read off the same lookups.
  const present = sql`(SELECT string_agg(DISTINCT "typo_word"."word", '|') FROM ${hits})`
  return sql`(${sql.identifier('id')} = ANY(${ids}) AND (${pgReadableMatch(value, present)}))`
}

/** The table's GIN index expression, byte-identical so the planner uses it, against `query`. */
const pgTableIndexMatch = (
  gate: Extract<TypoSearchValue['gate'], { readonly kind: 'table' }>,
  query: Readonly<SQL>
): Readonly<SQL> => {
  // Spliced raw below: each column must be an identifier, whoever built the leaf.
  gate.columns.forEach(validateColumnName)
  // sql-literal: ddl -- must stay byte-identical to the GIN index expression; columns are the table's declared text fields
  const vector = sql.raw(pgSearchVectorExpression(gate.columns, gate.mapColumns, gate.castColumns))
  return sql`${vector} @@ ${query}`
}

/**
 * Whether one of the reader's searched columns holds a neighbour, read through
 * the same word expression per column: the index covers columns she may not
 * read, so a row it found through one of those is not hers to find.
 */
const pgReadableMatch = (value: TypoSearchValue, present: Readonly<SQL>): Readonly<SQL> => {
  const { gate } = value
  if (gate.kind !== 'table') return sql`(1 = 1)`
  // A whole word, case folded: the neighbours are letters and digits the engine built.
  const pattern = sql`('\\m(' || ${present} || ')\\M')`
  const readable = value.columns.map((column) => {
    if (gate.mapColumns.includes(column)) {
      return sql`${allLanguagesTextSqlOn('postgres', column)} ~* ${pattern}`
    }
    return sql`CAST(${sql.identifier(column)} AS TEXT) ~* ${pattern}`
  })
  return sql.join(readable, sql` OR `)
}

/** The WHERE condition of one lookup leaf on `dialect`: the rows holding a neighbour. */
export const typoSearchConditionOn = (
  dialect: DatabaseDialect,
  leaf: TypoSearchLeaf
): Readonly<SQL> => {
  if (leaf.value.neighbours.length === 0 || leaf.value.columns.length === 0) return sql`(1 = 0)`
  return dialectSqlStrategyFor(dialect).byEngine({
    sqlite: () => sqliteLookup(leaf.value),
    postgres: () => pgLookup(leaf.value),
  })()
}
