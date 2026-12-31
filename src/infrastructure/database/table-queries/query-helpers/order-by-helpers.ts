/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { optionValue } from '@/domain/models/app/tables/select-option'
import { INTRINSIC_ID_COLUMN } from '@/domain/models/app/tables/system-fields'
import { languageValueSqlOn } from '../../sql/translatable-value-sql'
import { isValidColumnName, validateColumnName } from '../statement/validation'
import type { SelectOptionLike } from '@/domain/models/app/tables/select-option'
import type {
  CaseFoldedSortField,
  TranslatedSortKey,
} from '@/domain/models/app/tables/text-sort-service'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'
import type { SQL } from 'drizzle-orm'

/**
 * The structural slice of the app config the sort builders read.
 *
 * Deliberately narrow and STRUCTURAL rather than the real `App`: this module
 * sits in the infrastructure layer and needs two facts about a table — its name
 * and its fields, the latter only to give a single-select sort its declared
 * option order. Typing the parameter as `App` would drag the whole domain model
 * through a SQL-string builder for nothing.
 *
 * Named here rather than repeated inline at each of the three signatures that
 * take it.
 */
export type OrderByAppView = {
  readonly tables?: readonly {
    readonly name: string
    readonly fields: readonly unknown[]
  }[]
}

/**
 * A table's declared primary key, as the default-sort-key resolver reads it.
 *
 * Threaded to {@link buildOrderByClause} SEPARATELY from `app`, rather than
 * being looked up inside it, because the two config lookups are independent.
 * Handing the records-list path the whole `app` would also switch its
 * single-select sorts from alphabetical to declared-option order. This parameter
 * buys the default key and nothing else.
 */
export type OrderByPrimaryKey = {
  readonly type?: string
  readonly fields?: readonly string[]
}

/** What a sort reads of a field: its type, and the options it declares in either form. */
type SortFieldView = { readonly type?: string; readonly options?: readonly SelectOptionLike[] }

/**
 * Find field definition in app schema
 */
function findFieldDefinition(
  app: OrderByAppView,
  tableName: string,
  fieldName: string
): SortFieldView | undefined {
  const table = app.tables?.find((t) => t.name === tableName)
  if (!table) return undefined

  const field = table.fields.find((f) => {
    const fieldObj = f as { readonly name?: string }
    return fieldObj.name === fieldName
  })

  return field as SortFieldView | undefined
}

/**
 * Build CASE expression for single-select field sorting.
 *
 * Each option value is BOUND as a parameter, never spliced into the statement:
 * an option is author config, and a value such as `x' THEN 0 END, (SELECT 1) --`
 * must reach the database as data (standing rule S3). What is bound is the
 * option's stored value, never its label or the whole `{ value, label }`. The
 * column name was validated by {@link buildSortClause} before it reaches here.
 */
function buildSingleSelectCaseExpression(
  field: string,
  options: readonly SelectOptionLike[],
  direction: string
): Readonly<SQL> {
  const caseWhen = sql.join(
    options.map(
      (opt, idx) =>
        // sql-literal: number -- an option index
        sql`WHEN ${sql.identifier(field)} = ${optionValue(opt)} THEN ${sql.raw(String(idx))}`
    ),
    sql.raw(' ')
  )
  // sql-literal: keyword -- `direction` is ASC or DESC
  return sql`CASE ${caseWhen} END ${sql.raw(direction)} NULLS LAST`
}

/** Where one sort segment is resolved: the app's option orders, and the case-folded fields. */
export interface SortContext {
  readonly dialect: Dialect
  readonly app?: OrderByAppView
  readonly tableName?: string
  readonly caseFolded?: readonly CaseFoldedSortField[]
}

/** The declared option order of `field` when it is a single-select with options. */
function singleSelectOptions(
  field: string,
  context: SortContext
): readonly SelectOptionLike[] | undefined {
  if (!context.app || !context.tableName) return undefined
  const fieldDef = findFieldDefinition(context.app, context.tableName, field)
  return fieldDef?.type === 'single-select' && fieldDef.options && fieldDef.options.length > 0
    ? fieldDef.options
    : undefined
}

/**
 * The text a list sort compares a field by, ignoring its capitals (`lower()`
 * of it is the sort key): the column (`column`, the field itself unless a
 * relation renamed it), or one language's value of a translatable field.
 * `undefined` for a field the sort does not fold, which keeps its own order
 * (a number, a date, an option).
 */
export function caseFoldedTextOf(
  context: Pick<SortContext, 'dialect' | 'caseFolded'>,
  field: string,
  column: string = field
): Readonly<SQL> | undefined {
  const translated = context.caseFolded?.find(
    (entry): entry is TranslatedSortKey => typeof entry !== 'string' && entry.field === field
  )
  if (translated !== undefined) {
    return languageValueSqlOn(context.dialect.kind, column, translated.language)
  }
  return context.caseFolded?.includes(field) === true ? sql`${sql.identifier(column)}` : undefined
}

/**
 * Build sort clause for a single field
 */
function buildSortClause(
  field: string,
  direction: string | undefined,
  context: SortContext
): Readonly<SQL> {
  validateColumnName(field)
  const dir = direction?.toLowerCase() === 'desc' ? 'DESC' : 'ASC'

  const options = singleSelectOptions(field, context)
  if (options !== undefined) return buildSingleSelectCaseExpression(field, options, dir)

  // A text field sorts by the alphabet whatever the capitals (a translatable
  // one by one language's value). Folded with `lower()` explicitly, so the
  // order never rests on how either engine — or a given PostgreSQL install —
  // collates text by default.
  const text = caseFoldedTextOf(context, field)
  const key = text === undefined ? sql.identifier(field) : sql`lower(${text})`
  // An empty value sorts last in both directions, on both engines: PostgreSQL
  // defaults NULL to last ascending and first descending, SQLite the reverse,
  // and SQLite (since 3.30) honours the same explicit clause.
  // sql-literal: keyword -- `dir` is ASC or DESC
  return sql`${key} ${sql.raw(dir)} NULLS LAST`
}

/**
 * The order a list request gets when it asks for none.
 *
 * A bare `SELECT ... FROM t` leaves the row sequence to the storage engine,
 * and on PostgreSQL an UPDATE writes a new tuple at the end of the heap under
 * MVCC — so a rewritten row deterministically moves to the end of the next
 * read. That is a correctness bug rather than a cosmetic one: a caller paging
 * an unsorted list reads the moved row twice, or never reads it at all.
 *
 * `id` is the column for almost every dynamic table, and ascending id is
 * creation order — which is what a caller who expressed no preference already
 * believes they are being given. It is NOT universal, though; see
 * {@link defaultOrderByClause}, which resolves the key from the table's
 * declared primary key and only falls back to this constant.
 *
 * Deliberately NOT appended as a tie-breaker to an explicit sort: that would
 * change the result of every sorted request that has ties.
 *
 * Double-quoted rather than built through `sql.identifier` because the clause
 * is assembled as a raw string here; this is the same spelling
 * `buildSortClause` emits for a validated column name.
 */
const DEFAULT_ORDER_BY_CLAUSE = ' ORDER BY "id" ASC'

/**
 * The columns a table with no explicit sort is ordered by.
 *
 * A table declaring `primaryKey: { type: 'composite', fields: [...] }` whose
 * fields do not include `id` HAS NO `id` COLUMN — `needsAutomaticIdColumn`
 * (`table-operations/column-generators.ts`) suppresses it, because the composite
 * `PRIMARY KEY (...)` constraint already keys the relation. Naming `id` in the
 * default clause therefore names a column that does not exist, and the two
 * dialects disagree loudly about what that means:
 *
 *   - **PostgreSQL** raises SQLSTATE `42703` (`undefined_column`), which the
 *     error path renders as a **400** blaming the caller's input for a sort the
 *     caller never asked for. Every unsorted list of such a table would fail.
 *   - **SQLite** reinterprets an unresolvable double-quoted `"id"` as a string
 *     LITERAL, so the clause silently degrades to a constant and the read
 *     succeeds, so the mistake does not show on the default engine.
 *
 * The predicate here mirrors `needsAutomaticIdColumn` exactly, and only that
 * one case deviates: `composite` is the sole primary-key type the DDL generator
 * reads `fields` from, so `auto-increment`, `uuid` and `text` keys all keep an
 * `id` column and keep the constant above, byte for byte.
 *
 * ALL the composite fields are emitted rather than just the first. A composite
 * key is unique across its whole tuple, so ordering by all of it is a TOTAL
 * order — the same determinism guarantee `id` gives, which is the entire point
 * of having a default clause at all.
 *
 * Falls back to `id` whenever the answer is not positively knowable: no primary
 * key supplied, a non-composite one, an empty `fields` list, or a name that
 * would not survive {@link isValidColumnName}. A raw string is interpolated
 * here, so an unvalidated config value must never reach the statement.
 */
const compositeKeyFields = (primaryKey?: OrderByPrimaryKey): readonly string[] =>
  primaryKey?.type === 'composite' ? (primaryKey.fields ?? []) : []

/**
 * Whether a composite key both SUPPRESSES the automatic `id` column and is safe
 * to emit — the two halves of "order by this instead".
 *
 * An empty list leaves the automatic id in place, and so does a key naming `id`
 * itself; both keep the constant. `isValidColumnName` is the third condition
 * because the names are interpolated into a raw string rather than bound, so an
 * unusable config value must degrade to `id` and never reach the statement
 * (standing rule S3).
 */
const orderableCompositeKey = (keyFields: readonly string[]): boolean =>
  keyFields.length > 0 &&
  !keyFields.includes(INTRINSIC_ID_COLUMN) &&
  keyFields.every((field) => isValidColumnName(field))

const defaultOrderByClause = (primaryKey?: OrderByPrimaryKey): string => {
  const keyFields = compositeKeyFields(primaryKey)
  return orderableCompositeKey(keyFields)
    ? ` ORDER BY ${keyFields.map((field) => `"${field}" ASC`).join(', ')}`
    : DEFAULT_ORDER_BY_CLAUSE
}

/**
 * The columns that identify a row of a table, as {@link defaultOrderByClause}
 * resolves them: the composite key when it replaces `id`, else `id`. Read by
 * an ordering that needs a total tie-break of its own (the word search's
 * relevance order breaks ties newest first).
 */
export const defaultOrderKeys = (primaryKey?: OrderByPrimaryKey): readonly string[] => {
  const keyFields = compositeKeyFields(primaryKey)
  return orderableCompositeKey(keyFields) ? keyFields : [INTRINSIC_ID_COLUMN]
}

/**
 * The ORDER BY terms of `sort`, without the keyword, each one as the records
 * list orders it: a single-select by its declared option order when `app` and
 * `tableName` name it, a case-folded or translatable text field by its folded
 * value, and an empty value LAST in both directions, on both engines.
 *
 * The one rule every read of a table sorts by: {@link buildOrderByClause}
 * builds the records list's clause from it, and a page's own read of a table
 * (`repositories/tables/data-source-repository-live.ts`) builds its clause
 * from it too, so a page and the records API cannot order empties apart.
 */
export function buildSortTerms(
  sort: readonly { readonly field: string; readonly direction?: string | undefined }[],
  context: SortContext
): Readonly<SQL>[] {
  return sort.map(({ field, direction }) => buildSortClause(field, direction, context))
}

/**
 * Build ORDER BY clause from sort parameter.
 *
 * Falls back to {@link defaultOrderByClause} both when no `sort` is given and
 * when a supplied `sort` yields no usable clause — an unparseable sort has to
 * land on a defined order too, not on the engine's scan order. That fallback
 * resolves the key from the table's declared primary key, because a
 * composite-keyed table has no `id` column to order by.
 *
 * @param sort - Sort parameter (e.g., 'field:asc' or 'field:desc')
 * @param app - Optional App config for single-select field option ordering
 * @param tableName - Optional table name for single-select field lookups
 * @param keys.primaryKey - Optional declared primary key of `tableName`, used
 *   only to resolve the DEFAULT sort key. Omit it and the default stays `id`.
 * @param keys.caseFolded - The text fields of `tableName`, sorted ignoring case.
 * @param keys.dialect - The engine the statement runs on, which spells a
 *   translatable field's one-language value.
 */
export function buildOrderByClause(
  sort: string | undefined,
  app: OrderByAppView | undefined,
  tableName: string | undefined,
  keys: {
    readonly dialect: Dialect
    readonly primaryKey?: OrderByPrimaryKey
    readonly caseFolded?: readonly CaseFoldedSortField[]
  }
): Readonly<ReturnType<typeof sql.raw>> {
  const { dialect, primaryKey, caseFolded } = keys
  // sql-literal: identifier -- primary-key field names from the table's own schema
  if (!sort) return sql.raw(defaultOrderByClause(primaryKey))

  const orderClauses = buildSortTerms(
    sort.split(',').flatMap((part) => {
      const [field, direction] = part.trim().split(':')
      return field ? [{ field, direction }] : []
    }),
    { dialect, app, tableName, caseFolded }
  )

  return orderClauses.length > 0
    ? sql`${sql.raw(' ORDER BY ')}${sql.join(orderClauses, sql.raw(', '))}`
    : // sql-literal: identifier -- primary-key field names from the table's own schema
      sql.raw(defaultOrderByClause(primaryKey))
}
