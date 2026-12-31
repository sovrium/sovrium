/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { filterReadableFields, maskedFieldNamesFor } from './field-read-filter-service'
import { tableHasIdColumn } from './id-column-service'
import { searchTermColumnsOf } from './page-search-service'
import { searchableTextColumns } from './searchable-text-columns'
import { isOutsideTable } from './source-service'
import { declaresTranslatable } from './translatable-field-service'
import {
  EVERY_LANGUAGE,
  translatableFieldNamesOf,
  translatedCondition,
} from './translatable-query-service'
import {
  budgetTypoTerms,
  oneEditNeighbours,
  TYPO_NEIGHBOUR_BUDGET,
  TYPO_SEARCH_OPERATOR,
  typoQueryTerms,
  type TypoSearchGate,
  type TypoSearchValue,
} from './typo-search-service'
import { WORD_SEARCH_OPERATOR, wordSearchFields, wordSearchValue } from './word-search-service'
import type { App, Table } from '@/domain/models/app'
import type { PermissionCaller } from '@/domain/models/app/auth/permission-evaluation'

/**
 * The condition a records search (`?q=`) adds to a list read, built once for
 * every door that searches records: the records endpoint, a search list, and
 * the grouped search of a `search-input` declaring `scope: records`.
 *
 * The exact search runs first. Its second try, made only when the first found
 * no record, tolerates one typo per word ({@link typoQueryWords}) over the
 * same readable columns, through the candidates the table's search index
 * already holds.
 */

/**
 * The internal filter operator a substring search travels as, from the records
 * route to the SQL WHERE builder: the text holds the term, whatever the accents
 * and the capitals of either. Not in the records API's public filter vocabulary:
 * a filter's `contains` compares accents as written, and only `?q=` produces this.
 */
export const SEARCH_TEXT_OPERATOR = 'matchesSearchedText'

/** A condition of the records filter tree: a leaf, or an `and` / `or` group. */
export type SearchConditionNode =
  | { readonly field: string; readonly operator: string; readonly value?: unknown }
  | { readonly and: readonly SearchConditionNode[] }
  | { readonly or: readonly SearchConditionNode[] }

/** What a search reads: the app, the table, the term, and which of its columns the reader sees. */
export interface RecordSearchInput {
  readonly app: App
  readonly table: Table
  /** The trimmed, non-empty term. */
  readonly term: string
  /** The columns of `columns` the reader may search, in their given order. */
  readonly visible: (columns: readonly string[]) => readonly string[]
}

/**
 * The `columns` `caller` may read unmasked, in their given order — decided by
 * the function that shapes the response, applied to a probe record, so a search
 * never matches a value the reader would not be shown.
 */
export const readableSearchColumns = (
  app: App,
  tableName: string,
  caller: PermissionCaller,
  columns: readonly string[]
): readonly string[] => {
  if (columns.length === 0) return []
  const probe = Object.fromEntries(columns.map((name) => [name, '']))
  const readable = filterReadableFields({ app, tableName, caller, record: probe })
  // A field she reads masked is never searched by its stored text for her.
  const masked = maskedFieldNamesFor(app, tableName, [caller])
  return columns.filter((name) => name in readable && !masked.has(name))
}

/**
 * The exact search: by word on a table's `fullTextSearch` fields when it
 * declares any (those alone), else a substring of every readable text-shaped
 * column whatever the accents and the capitals, a translatable one in every
 * language. An empty `or` matches nothing:
 * with no column to search, no row matched.
 */
export const exactSearchCondition = (input: RecordSearchInput): SearchConditionNode => {
  const { app, table, term, visible } = input
  const declared = wordSearchFields(table)
  if (declared.length > 0) {
    const value = wordSearchValue(table, term)
    return {
      or: visible(declared).map((field) => ({ field, operator: WORD_SEARCH_OPERATOR, value })),
    }
  }
  const translatable = translatableFieldNamesOf(app, table.name)
  const condition = (field: string): SearchConditionNode =>
    translatable.has(field)
      ? translatedCondition(field, { operator: SEARCH_TEXT_OPERATOR, value: term }, EVERY_LANGUAGE)
      : { field, operator: SEARCH_TEXT_OPERATOR, value: term }
  return { or: visible(searchTermColumnsOf(table)).map(condition) }
}

/** The command search index of `table`, as the reconciler builds it. */
const tableIndexOf = (app: App, table: Table): TypoSearchGate => {
  const columns = searchableTextColumns(table.fields)
  const castPrefix = `${table.name}.`
  const typed = new Set(
    Object.keys(app.postgres?.columns ?? {})
      .filter((key) => key.startsWith(castPrefix))
      .map((key) => key.slice(castPrefix.length))
  )
  return {
    kind: 'table',
    columns,
    mapColumns: table.fields
      .filter((field) => columns.includes(field.name) && declaresTranslatable(field))
      .map((field) => field.name),
    castColumns: columns.filter((column) => typed.has(column)),
  }
}

/**
 * The second try's condition, or `undefined` when there is none to make: the
 * term gets no second try, or the table keeps no search index (no `id`
 * column, or held in an outside database). Each corrected word is looked up
 * in that index as its exact one-edit neighbours, through the readable
 * searched columns only; every other word and every quoted phrase matches as
 * the exact search matches it. `budget` is the neighbour lookups this table
 * may still spend ({@link typoBudgetsFor}); a word past it is matched exactly.
 */
export const typoSearchCondition = (
  input: RecordSearchInput,
  budget: number = TYPO_NEIGHBOUR_BUDGET
): SearchConditionNode | undefined => {
  const { app, table, term, visible } = input
  const found = typoQueryTerms(term)
  if (found === undefined || isOutsideTable(table) || !tableHasIdColumn(table)) return undefined
  const declared = wordSearchFields(table)
  const indexed = new Set(searchableTextColumns(table.fields))
  const candidates = declared.length > 0 ? declared : searchTermColumnsOf(table)
  const columns = visible(candidates).filter((column) => indexed.has(column))
  if (columns.length === 0) return { or: [] }
  const gate: TypoSearchGate =
    declared.length > 0 ? { kind: 'fields', fields: columns } : tableIndexOf(app, table)
  const exactly = (text: string) =>
    exactSearchCondition({ ...input, term: text, visible: () => columns })
  const perTerm = budgetTypoTerms(found, budget).terms.map((entry): SearchConditionNode => {
    if (entry.kind === 'phrase') {
      const phrase = entry.words.join(' ')
      return exactly(declared.length > 0 ? `"${phrase}"` : phrase)
    }
    if (!entry.tolerant) return exactly(entry.word)
    const value: TypoSearchValue = {
      neighbours: oneEditNeighbours(entry.word),
      table: table.name,
      columns,
      gate,
    }
    return { field: columns[0]!, operator: TYPO_SEARCH_OPERATOR, value }
  })
  return { and: perTerm }
}
