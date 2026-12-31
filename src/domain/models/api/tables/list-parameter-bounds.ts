/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { parseJsonText } from '@/domain/kernel/format/json-text'

/**
 * How much one records list request may ask for: the bounds on the parameters
 * a reader writes (`filter`, `filterByFormula`, a ratio's `numerator` and
 * `denominator`, `named`, `sort`, `fields`, `groupBy`, `q`, `aggregate`).
 *
 * Every bound reads only the request's own text, never the table: a request
 * over a bound is refused the same way whichever fields it names, so a refusal
 * says nothing about which fields exist or may be read. The list routes check
 * these after the table's read gate and before any other check of the
 * parameters, so nothing larger than these bounds is ever walked, compiled or
 * sent to the database.
 *
 * Each checker answers the sentence of the `400` it refuses with, naming the
 * parameter and the limit, or `undefined` when the request is within bounds.
 * None of them recurses deeper than {@link LIST_FILTER_MAX_GROUP_DEPTH} plus
 * one, whatever it is handed.
 */

/** The longest any one list parameter may be, in characters: about what a `GET` address carries. */
export const LIST_PARAMETER_MAX_LENGTH = 8192

/** The most conditions one filter may hold, counted at every depth. */
export const LIST_FILTER_MAX_CONDITIONS = 100

/** The most group levels a filter may nest below its top-level `and` list. */
export const LIST_FILTER_MAX_GROUP_DEPTH = 3

/** The most values one condition's list (`in`, `notIn`) may hold. */
export const LIST_FILTER_MAX_LIST_VALUES = 500

/** The longest one compared value may be, in characters. */
export const LIST_FILTER_MAX_VALUE_LENGTH = 1000

/** The most fields one `sort` may name. */
export const LIST_SORT_MAX_FIELDS = 10

/** The most levels one `groupBy` may name: the three a view may declare. */
export const LIST_GROUP_BY_MAX_LEVELS = 3

/** The most names one `fields` selection may carry. */
export const LIST_FIELDS_MAX_NAMES = 200

/** The longest `q` search term, in characters, once trimmed. */
export const LIST_SEARCH_MAX_LENGTH = 500

/** The most figures one `aggregate` may ask for: each function on each field, and `count`. */
export const LIST_AGGREGATE_MAX_FIGURES = 20

/** The parameters holding a filter, in the grammar `filter` takes. */
export const LIST_FILTER_PARAMETERS = ['filter', 'numerator', 'denominator'] as const

/** A filter's array nesting: its top-level `and` list, then each group level below it. */
const MAX_ARRAY_DEPTH = LIST_FILTER_MAX_GROUP_DEPTH + 1

/** What the filter walk has counted so far, or why it stopped. */
interface FilterTally {
  readonly conditions: number
  readonly refusal: string | undefined
}

const tallyOf = (conditions: number, refusal?: string): FilterTally => ({ conditions, refusal })

const filterRefusals = (parameter: string) => ({
  conditions: `Invalid ${parameter}: a filter holds at most ${String(LIST_FILTER_MAX_CONDITIONS)} conditions.`,
  depth: `Invalid ${parameter}: a filter nests groups at most ${String(LIST_FILTER_MAX_GROUP_DEPTH)} levels below its top-level "and" list.`,
  list: `Invalid ${parameter}: a condition's list holds at most ${String(LIST_FILTER_MAX_LIST_VALUES)} values.`,
  value: `Invalid ${parameter}: a compared value is at most ${String(LIST_FILTER_MAX_VALUE_LENGTH)} characters.`,
})

type FilterRefusals = Readonly<ReturnType<typeof filterRefusals>>

const isOverlong = (value: unknown): boolean =>
  typeof value === 'string' && value.length > LIST_FILTER_MAX_VALUE_LENGTH

/** Why a condition's own value is out of bounds, or `undefined`. */
const valueRefusal = (value: unknown, refusals: FilterRefusals): string | undefined => {
  if (isOverlong(value)) return refusals.value
  if (!Array.isArray(value)) return undefined
  if (value.length > LIST_FILTER_MAX_LIST_VALUES) return refusals.list
  return (value as readonly unknown[]).some(isOverlong) ? refusals.value : undefined
}

/** Whether a node is a condition: it names a field or an operator. */
const isCondition = (node: Readonly<Record<string, unknown>>): boolean =>
  'field' in node || 'operator' in node

/**
 * Count `node` into `tally`. `depth` is the number of arrays already entered;
 * an array past {@link MAX_ARRAY_DEPTH} is refused before it is entered, so
 * the walk never goes deeper than that, whatever the request holds.
 */
const walkFilter = (
  node: unknown,
  depth: number,
  tally: FilterTally,
  refusals: FilterRefusals
): FilterTally => {
  if (tally.refusal !== undefined) return tally
  if (Array.isArray(node)) {
    if (depth + 1 > MAX_ARRAY_DEPTH) return tallyOf(tally.conditions, refusals.depth)
    return (node as readonly unknown[]).reduce<FilterTally>(
      (sum, child) => walkFilter(child, depth + 1, sum, refusals),
      tally
    )
  }
  if (typeof node !== 'object' || node === null) return tally
  const record = node as Readonly<Record<string, unknown>>
  const counted = isCondition(record) ? countCondition(record, tally, refusals) : tally
  // A node may name a field AND hold a group: both are read, so both are counted.
  const withAnd = walkFilter(record['and'], depth, counted, refusals)
  return walkFilter(record['or'], depth, withAnd, refusals)
}

const countCondition = (
  record: Readonly<Record<string, unknown>>,
  tally: FilterTally,
  refusals: FilterRefusals
): FilterTally => {
  const conditions = tally.conditions + 1
  if (conditions > LIST_FILTER_MAX_CONDITIONS) return tallyOf(conditions, refusals.conditions)
  return tallyOf(conditions, valueRefusal(record['value'], refusals))
}

/**
 * Why a parsed filter is over its bounds (conditions, group depth, list
 * length, value length), or `undefined`. Takes any value: a filter that is not
 * the `and` list the API takes is left to the shape checks that refuse it.
 */
export const filterShapeRefusal = (parameter: string, parsed: unknown): string | undefined =>
  walkFilter(parsed, 0, tallyOf(0), filterRefusals(parameter)).refusal

/** Why a parameter's text is too long, or `undefined`. */
export const parameterLengthRefusal = (
  parameter: string,
  text: string | undefined
): string | undefined =>
  text !== undefined && text.length > LIST_PARAMETER_MAX_LENGTH
    ? `Invalid ${parameter}: at most ${String(LIST_PARAMETER_MAX_LENGTH)} characters.`
    : undefined

/**
 * The two sides of a `field:text` parameter, split at its first colon, or
 * `undefined` when it names no field. The text may be empty, or hold colons.
 */
export const fieldAndTextOf = (
  parameterText: string
): { readonly field: string; readonly text: string } | undefined => {
  const colon = parameterText.indexOf(':')
  return colon > 0
    ? { field: parameterText.slice(0, colon), text: parameterText.slice(colon + 1) }
    : undefined
}

/** Why the text of a `field:text` parameter is over the compared-value bound, or `undefined`. */
const fieldTextRefusal = (parameter: string, parameterText: string): string | undefined =>
  isOverlong(fieldAndTextOf(parameterText)?.text) ? filterRefusals(parameter).value : undefined

/**
 * Why a filter parameter (`filter`, `numerator`, `denominator`) is over its
 * bounds, or `undefined`: its length, then, as JSON, its shape; as the
 * `field:value` shortcut, its one value. Text that is neither is left to the
 * parser that refuses it.
 */
export const filterParameterRefusal = (
  parameter: string,
  text: string | undefined
): string | undefined => {
  if (text === undefined || text === '') return undefined
  const tooLong = parameterLengthRefusal(parameter, text)
  if (tooLong !== undefined) return tooLong
  const parsed = parseJsonText(text)
  if (parsed !== undefined) return filterShapeRefusal(parameter, parsed)
  return fieldTextRefusal(parameter, text)
}

/**
 * Why `named` is over its bounds, or `undefined`: its length, then its text,
 * held to what one compared value may be. One that names no field, or gives no
 * text, is left to the route that reads it.
 */
export const namedParameterRefusal = (text: string | undefined): string | undefined =>
  text === undefined
    ? undefined
    : (parameterLengthRefusal('named', text) ?? fieldTextRefusal('named', text))

/** The names of a comma-separated list, trimmed, blanks dropped; `sort` keeps the field of `field:direction`. */
const namesIn = (text: string, fieldOfEntry: (entry: string) => string): readonly string[] =>
  text
    .split(',')
    .map((entry) => fieldOfEntry(entry.trim()).trim())
    .filter((name) => name.length > 0)

/** The first name a list repeats, or `undefined`. */
const firstRepeat = (names: readonly string[]): string | undefined =>
  names.find((name, index) => names.indexOf(name) !== index)

/** Why a list of names is too long or repeats one, or `undefined`. */
const nameListRefusal = (
  input: Readonly<{
    parameter: string
    text: string | undefined
    max: number
    noun: string
    fieldOfEntry?: (entry: string) => string
  }>
): string | undefined => {
  const { parameter, text, max, noun } = input
  if (text === undefined) return undefined
  const tooLong = parameterLengthRefusal(parameter, text)
  if (tooLong !== undefined) return tooLong
  const names = namesIn(text, input.fieldOfEntry ?? ((entry) => entry))
  if (names.length > max) return `Invalid ${parameter}: at most ${String(max)} ${noun}.`
  const repeated = firstRepeat(names)
  return repeated === undefined
    ? undefined
    : `Invalid ${parameter}: "${repeated}" is named more than once; name each field once.`
}

/** The field of a `sort` entry (`priority:desc` → `priority`). */
const sortedField = (entry: string): string => {
  const colon = entry.lastIndexOf(':')
  return colon < 0 ? entry : entry.slice(0, colon)
}

/** Why `sort` is over its bounds: more than {@link LIST_SORT_MAX_FIELDS} fields, or one twice. */
export const sortParameterRefusal = (text: string | undefined): string | undefined =>
  nameListRefusal({
    parameter: 'sort',
    text,
    max: LIST_SORT_MAX_FIELDS,
    noun: 'fields',
    fieldOfEntry: sortedField,
  })

/** Why `groupBy` is over its bounds: more than {@link LIST_GROUP_BY_MAX_LEVELS} levels, or a field twice. */
export const groupByParameterRefusal = (text: string | undefined): string | undefined =>
  nameListRefusal({ parameter: 'groupBy', text, max: LIST_GROUP_BY_MAX_LEVELS, noun: 'levels' })

/** Why `fields` is over its bounds: more than {@link LIST_FIELDS_MAX_NAMES} names, or one twice. */
export const fieldsParameterRefusal = (text: string | undefined): string | undefined =>
  nameListRefusal({ parameter: 'fields', text, max: LIST_FIELDS_MAX_NAMES, noun: 'names' })

/** Why `q` is over its bound: a trimmed term longer than {@link LIST_SEARCH_MAX_LENGTH}. */
export const searchParameterRefusal = (text: string | undefined): string | undefined =>
  text !== undefined && text.trim().length > LIST_SEARCH_MAX_LENGTH
    ? `Invalid q: a search term is at most ${String(LIST_SEARCH_MAX_LENGTH)} characters.`
    : undefined

/** How many figures one entry of the JSON form asks: one per field, one for `count: true`. */
const figuresOfEntry = (value: unknown): number => (Array.isArray(value) ? value.length : 1)

/**
 * How many figures an `aggregate` asks: in the JSON form one per field under
 * each function and one for `count`; in the `field:function` shortcut one per
 * entry.
 */
const aggregateFigures = (text: string): number => {
  const trimmed = text.trim()
  if (trimmed.startsWith('{')) {
    const parsed = parseJsonText(trimmed)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return 0
    return Object.values(parsed).reduce<number>((sum, value) => sum + figuresOfEntry(value), 0)
  }
  return namesIn(trimmed, (entry) => entry).length
}

/** Why `aggregate` is over its bounds: too long, or more than {@link LIST_AGGREGATE_MAX_FIGURES} figures. */
export const aggregateParameterRefusal = (text: string | undefined): string | undefined => {
  if (text === undefined) return undefined
  const tooLong = parameterLengthRefusal('aggregate', text)
  if (tooLong !== undefined) return tooLong
  return aggregateFigures(text) > LIST_AGGREGATE_MAX_FIGURES
    ? `Invalid aggregate: at most ${String(LIST_AGGREGATE_MAX_FIGURES)} figures.`
    : undefined
}

/**
 * The first bound a list request breaks, in the order the parameters are
 * read, or `undefined` when every parameter is within bounds. `read` answers a
 * query parameter's value as sent. `filterByFormula` is bounded here by its
 * length; its conditions are counted by {@link filterShapeRefusal} once the
 * formula is parsed (its grammar is one flat list).
 */
export const listParameterRefusal = (
  read: (parameter: string) => string | undefined
): string | undefined =>
  LIST_FILTER_PARAMETERS.map((parameter) =>
    filterParameterRefusal(parameter, read(parameter))
  ).find((refusal) => refusal !== undefined) ??
  parameterLengthRefusal('filterByFormula', read('filterByFormula')) ??
  namedParameterRefusal(read('named')) ??
  sortParameterRefusal(read('sort')) ??
  fieldsParameterRefusal(read('fields')) ??
  groupByParameterRefusal(read('groupBy')) ??
  searchParameterRefusal(read('q')) ??
  aggregateParameterRefusal(read('aggregate'))
