/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { canonicalZoneOf } from '@/domain/kernel/format/icalendar-zones'
import {
  AGGREGATE_FUNCTIONS,
  ARRAY_FUNCTIONS,
  BINARY_FUNCTIONS,
  CONTROL_FLOW,
  DATA_TYPES,
  DATE_FUNCTIONS,
  DATE_PART_KEYWORDS,
  LITERALS,
  LOGICAL_OPERATORS,
  MATH_FUNCTIONS,
  REGEX_FUNCTIONS,
  STRING_FUNCTIONS,
  TYPE_CONVERSIONS,
} from './tables/formula-keywords'
import { formulaTextReadings } from './tables/formula-read-set-service'
import { minMaxKindOf } from './tables/min-max-order-service'
import { resolveRelationshipForeignKey } from './tables/relationship-foreign-key'
import { deriveFieldLinkTableName } from './tables/table-derived-name-validation'
import type { ReadModelQuery } from './read-models'
import type { App, Table } from '@/domain/models/app'

/**
 * What a `query` read model's declaration means against the app's tables: the
 * link an include reads through, the fields a computed column reads, the
 * `$params` and `$currentUser` references of a condition, and the columns of
 * the answer. Shared by the check run when the config loads and by the runner,
 * so the two can never read one declaration two ways.
 */

/** The params a caller may never declare: the API's own paging words. */
export const RESERVED_READ_MODEL_PARAMS: ReadonlySet<string> = new Set(['limit', 'offset', 'sort'])

/** The `$currentUser` paths a read-model condition may read. */
export const READ_MODEL_CURRENT_USER_PATHS: ReadonlySet<string> = new Set(['id', 'role'])

const PARAM_PREFIX = '$params.'
const CURRENT_USER_PREFIX = '$currentUser.'

/** The param a condition value reads (`$params.<name>`), if it reads one. */
export const paramNameOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value.startsWith(PARAM_PREFIX)
    ? value.slice(PARAM_PREFIX.length)
    : undefined

/** The `$currentUser` path a condition value reads, if it reads one. */
export const currentUserPathOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value.startsWith(CURRENT_USER_PREFIX)
    ? value.slice(CURRENT_USER_PREFIX.length)
    : undefined

/**
 * How an include reaches its linked records: the base record's own key
 * column (`to-one`: a link to one record), the linked records' column that
 * holds the base record's id (`to-many`), or the link table a many-to-many
 * field keeps its pairs in (`many-to-many`).
 */
export type ReadModelLink =
  | { readonly kind: 'to-one'; readonly relatedTable: Table; readonly column: string }
  | { readonly kind: 'to-many'; readonly relatedTable: Table; readonly column: string }
  | { readonly kind: 'many-to-many'; readonly relatedTable: Table; readonly linkTable: string }

interface RelationshipShape {
  readonly name: string
  readonly type: string
  readonly relatedTable?: unknown
  readonly relationType?: unknown
  readonly foreignKey?: unknown
  readonly reciprocalField?: unknown
}

/** The table `name` of the app, if declared. */
export const tableOfApp = (app: Pick<App, 'tables'>, name: string): Table | undefined =>
  app.tables?.find((table) => table.name === name)

/**
 * The link an include through `fieldName` of `base` reads, or the reason it
 * cannot: not a relationship, a table the app does not declare, or a link to
 * many whose field names no column holding it.
 */
export const readModelLinkOf = (
  app: Pick<App, 'tables'>,
  base: Table,
  fieldName: string
): ReadModelLink | string => {
  const field = base.fields.find((candidate) => candidate.name === fieldName) as
    RelationshipShape | undefined
  if (field?.type !== 'relationship') {
    return `'${fieldName}' is not a relationship field of table '${base.name}'`
  }
  const relatedTable = tableOfApp(app, String(field.relatedTable))
  if (relatedTable === undefined) {
    return `'${fieldName}' links to table '${String(field.relatedTable)}', which the app does not declare`
  }
  if (field.relationType === 'many-to-many') {
    const linkTable = deriveFieldLinkTableName(base, {
      name: field.name,
      relatedTable: relatedTable.name,
    })
    return { kind: 'many-to-many', relatedTable, linkTable }
  }
  if (field.relationType !== 'one-to-many') {
    return { kind: 'to-one', relatedTable, column: field.name }
  }
  const resolved = resolveRelationshipForeignKey({
    relationshipField: field as Parameters<
      typeof resolveRelationshipForeignKey
    >[0]['relationshipField'],
    parentTableName: base.name,
    childTable: relatedTable,
  })
  return resolved.resolved
    ? { kind: 'to-many', relatedTable, column: resolved.column }
    : `'${fieldName}' does not say which field of '${relatedTable.name}' holds the link; declare its foreignKey`
}

/**
 * The table a field of `base` links to ONE record of (a many-to-one or
 * one-to-one relationship), or `undefined` for any other field: such a column
 * holds the linked record's id, which a read model answers as the records API
 * spells it.
 */
export const toOneLinkTableOf = (
  app: Pick<App, 'tables'>,
  base: Table,
  fieldName: string
): Table | undefined => {
  const field = base.fields.find((candidate) => candidate.name === fieldName) as
    RelationshipShape | undefined
  if (field?.type !== 'relationship') return undefined
  if (field.relationType === 'one-to-many' || field.relationType === 'many-to-many')
    return undefined
  return tableOfApp(app, String(field.relatedTable))
}

/** Words a formula may call as a function: never an aggregate, never a query keyword. */
const CALLABLE: ReadonlySet<string> = new Set([
  ...STRING_FUNCTIONS,
  ...MATH_FUNCTIONS,
  ...DATE_FUNCTIONS,
  ...TYPE_CONVERSIONS,
  ...ARRAY_FUNCTIONS,
  ...REGEX_FUNCTIONS,
  ...BINARY_FUNCTIONS,
  'if',
  'today',
  'now',
])

/** Words a formula may write bare: operators, literals, and the parts of a CASE or a CAST. */
const BARE_WORDS: ReadonlySet<string> = new Set([
  ...LOGICAL_OPERATORS,
  ...LITERALS,
  ...CONTROL_FLOW,
  ...DATE_PART_KEYWORDS,
  ...DATA_TYPES,
  'is',
  'in',
  'like',
  'ilike',
  'between',
  'as',
])

/** A double-quoted name or a bare word, each with the parenthesis of a call or not. */
const TOKEN = /"((?:[^"]|"")*)"(\s*\()?|([A-Za-z_][A-Za-z0-9_]*)(\s*\()?/g

/**
 * What a reading may not hold once its text and its quoted names are set
 * aside: a bound-value placeholder (`?`, `$1`, `:name`, `@name`, which would
 * take a value bound for the rest of the statement), a dollar quote, and any
 * character outside ASCII (a name the word check cannot see). `::` stays, the
 * cast PostgreSQL writes.
 */
const UNREADABLE = /[?$@\\]|(?<!:):(?!:)|[^\t\n\r -~]/

/** What a computed column's formula reads, or why it may not be computed. */
export type FormulaReads = { readonly reads: readonly string[] } | { readonly refusal: string }

/** A double-quoted name: a field it reads, or a refusal (no such field, or called as a function). */
const judgeQuoted = (
  quoted: string,
  called: boolean,
  fields: ReadonlyMap<string, string>
): { readonly read?: string; readonly refusal?: string } => {
  if (called) return { refusal: `"${quoted}"() is not a formula function` }
  const field = fields.get(quoted.replace(/""/g, '"').toLowerCase())
  return field === undefined
    ? { refusal: `"${quoted}" is not a field of its table` }
    : { read: field }
}

/** What one token of a reading is: a field it reads, an allowed word, or a refusal. */
const judgeToken = (
  match: Readonly<RegExpMatchArray>,
  fields: ReadonlyMap<string, string>
): { readonly read?: string; readonly refusal?: string } => {
  const [, quoted, quotedCall, bare, call] = match
  if (quoted !== undefined) return judgeQuoted(quoted, quotedCall !== undefined, fields)
  const word = (bare ?? '').toLowerCase()
  if (call !== undefined) {
    if (AGGREGATE_FUNCTIONS.has(word)) return { refusal: `${word}() is an aggregate; use metrics` }
    return CALLABLE.has(word) ? {} : { refusal: `${word}() is not a formula function` }
  }
  const field = fields.get(word)
  if (field !== undefined) return { read: field }
  return BARE_WORDS.has(word) ? {} : { refusal: `'${bare ?? ''}' is not a field of its table` }
}

/**
 * The fields of `table` a computed column's formula reads, or why it is
 * refused: a name that is no field of the base table (quoted or bare), a
 * quoted name called as a function, an aggregate, a query keyword, a
 * statement separator, a comment, a placeholder or a dollar quote. Every
 * reading the engines could make of the text is judged, so a word one engine
 * reads as code is never taken for text.
 */
export const computedFormulaReads = (
  formula: string,
  table: Pick<Table, 'fields'>
): FormulaReads => {
  if (/;|--|\/\*/.test(formula.replace(/'(?:[^']|'')*'/g, "''"))) {
    return { refusal: 'a formula holds one expression, without a separator or a comment' }
  }
  const readings = formulaTextReadings(formula)
  if (readings.some((reading) => UNREADABLE.test(reading.replace(/"(?:[^"]|"")*"/g, '""')))) {
    return {
      refusal: 'a formula holds no placeholder, dollar quote, backslash or character outside ASCII',
    }
  }
  const fields = new Map(table.fields.map((field) => [field.name.toLowerCase(), field.name]))
  const judged = readings.flatMap((reading) =>
    [...reading.matchAll(TOKEN)].map((match) => judgeToken(match, fields))
  )
  const refusal = judged.find((token) => token.refusal !== undefined)?.refusal
  if (refusal !== undefined) return { refusal }
  return { reads: [...new Set(judged.flatMap((token) => (token.read ? [token.read] : [])))] }
}

/**
 * The zone a grouping's periods start in: for a date-time, the field's own
 * IANA `timeZone` (UTC for a zone that is not one), else `operatorZone` (a `local` zone names each reader's,
 * which one shared answer cannot follow); for a date, which is a calendar day
 * with no zone, none.
 */
export const bucketZoneOf = (
  app: Pick<App, 'tables'>,
  table: Table,
  fieldName: string,
  operatorZone: string
): string | undefined => {
  if (minMaxKindOf(app, table.name, fieldName) !== 'date-time') return undefined
  const field = table.fields.find((candidate) => candidate.name === fieldName) as
    { readonly timeZone?: unknown } | undefined
  const own = field?.timeZone
  if (typeof own !== 'string' || own === 'local') return operatorZone
  // A zone that is not a known IANA zone is cut in UTC, as `sovrium validate` warns.
  return canonicalZoneOf(own) === undefined ? 'UTC' : own
}

/** The column a grouping answers under: its field's name. */
export const groupColumnOf = (group: NonNullable<ReadModelQuery['groupBy']>[number]): string =>
  typeof group === 'string' ? group : group.field

/** The column an include answers under: its `as`, else its field's name. */
export const includeColumnOf = (include: NonNullable<ReadModelQuery['include']>[number]): string =>
  include.as ?? include.field

/**
 * Every column of the answer, in answer order: the fields (or the groups), the
 * includes, the computed columns and the metrics. A row of an ungrouped answer
 * also carries `id`, which no declared column may take.
 */
export const queryOutputColumns = (model: ReadModelQuery): readonly string[] => [
  ...(model.groupBy === undefined ? (model.fields ?? []) : model.groupBy.map(groupColumnOf)),
  ...(model.groupBy === undefined ? [] : (model.fields ?? [])),
  ...(model.include ?? []).map(includeColumnOf),
  ...(model.computed ?? []).map((computed) => computed.name),
  ...(model.metrics ?? []).map((metric) => metric.name),
]
