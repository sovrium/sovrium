/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { maskedFieldsFor, type ProtectedTable } from './data-protection-service'
import { wordSearchFields } from './word-search-service'
import { declaresWriteOnly } from './write-only-field-service'

/**
 * A search term narrowing a list the SERVER draws, as the records API's `?q=`
 * narrows its list: a row is kept when one of the fields the reader may read
 * holds the term, whatever the accents and the capitals of either.
 *
 * The term travels to the page read as one server-written condition,
 * {@link PAGE_SEARCH_OPERATOR}, which the SQL WHERE builder compiles to an `OR`
 * of text matches over {@link PageSearchValue.fields}. It is not in the records API's
 * public filter vocabulary, so a caller cannot send it: only a channel's `q`
 * produces it.
 *
 * The fields are judged here, once, against the reader's hidden set: a field
 * she may not read is never searched, or the mere presence of a row would tell
 * her what that field holds. A field a data-protection rule masks is left out
 * for every reader, and so is a write-only one: its stored text is not what
 * she reads. A translatable field is left out too: it holds every language in
 * one structured column, which a text match cannot read.
 */

/** The internal operator a page search travels as; its `field` is the record id. */
export const PAGE_SEARCH_OPERATOR = 'matchesAnyText'

/** What a page search condition carries. */
export interface PageSearchValue {
  /** The term, trimmed: never empty. */
  readonly term: string
  /** The columns matched; none matches no row. */
  readonly fields: readonly string[]
}

/**
 * Field types a substring search can target, the one list the records API's
 * `?q=` and a page search share. Computed types are view expressions rather
 * than stored columns, and a number, date or boolean column holds no text.
 */
export const SEARCH_TERM_FIELD_TYPES: ReadonlySet<string> = new Set([
  'single-line-text',
  'long-text',
  'rich-text',
  'email',
  'url',
  'phone-number',
  'single-select',
  'status',
  'code',
  'barcode',
])

/** The table slice a search reads. */
type SearchedTable = ProtectedTable & {
  readonly primaryKey?: { readonly type?: string; readonly fields?: readonly string[] }
}

/** The table's columns a substring search can target, in their declared order. */
export const searchTermColumnsOf = (table: SearchedTable | undefined): readonly string[] =>
  (table?.fields ?? [])
    .filter((field) => SEARCH_TERM_FIELD_TYPES.has(field.type))
    .map((field) => field.name)

/** A search term as one: trimmed, `undefined` when nothing is left. */
export const searchTermOf = (text: string | undefined): string | undefined => {
  const term = text?.trim()
  return term === undefined || term === '' ? undefined : term
}

/** Whether a filter value is a page search. */
export const isPageSearchValue = (value: unknown): value is PageSearchValue => {
  if (typeof value !== 'object' || value === null) return false
  const { term, fields } = value as Readonly<Record<string, unknown>>
  return (
    typeof term === 'string' &&
    term !== '' &&
    Array.isArray(fields) &&
    fields.every((field) => typeof field === 'string')
  )
}

/**
 * The search `text` asks of `table` for a reader whose hidden fields are
 * `hidden`, or `undefined` when `text` holds no term. A table declaring
 * word-searched fields is searched on those alone, as the records API searches
 * it. `translatable` names the fields holding every language.
 */
export function pageSearchOf(
  table: SearchedTable,
  text: string | undefined,
  hidden: { readonly restricted: ReadonlySet<string>; readonly translatable: ReadonlySet<string> }
): PageSearchValue | undefined {
  const term = searchTermOf(text)
  if (term === undefined) return undefined
  const declared = wordSearchFields(table)
  const candidates = declared.length > 0 ? declared : searchTermColumnsOf(table)
  const masked = maskedFieldsFor(table, { isAdmin: false, roles: [] })
  const writeOnly = new Set(
    table.fields.filter((field) => declaresWriteOnly(field)).map((field) => field.name)
  )
  const fields = candidates.filter(
    (name) =>
      !hidden.restricted.has(name) &&
      !hidden.translatable.has(name) &&
      !masked.has(name) &&
      !writeOnly.has(name)
  )
  return { term, fields }
}

/** The condition a page read carries for `search`. */
export const pageSearchCondition = (search: PageSearchValue) =>
  ({ field: 'id', operator: PAGE_SEARCH_OPERATOR, value: search }) as const
