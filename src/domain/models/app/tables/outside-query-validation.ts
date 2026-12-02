/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a caller may ask of a table whose rows live in an outside database,
 * judged before any statement is sent: a caller's own mistake is her answer
 * (`400`, or the records API's `404` for an id no row can hold), never the
 * source's failure, so it marks no source unavailable and discards no
 * connection.
 *
 * Pure.
 */

/** A filter tree as a caller sends it: leaves joined by `and` and `or`. */
export type OutsideFilterNode =
  | { readonly and: readonly OutsideFilterNode[] }
  | { readonly or: readonly OutsideFilterNode[] }
  | { readonly field: string; readonly operator: string; readonly value?: unknown }

/** A field as the check reads it. */
export interface OutsideFieldRef {
  readonly name: string
  readonly type: string
}

/** The operators a caller may send, each one the dialect writer compiles. */
const COMPARING: ReadonlySet<string> = new Set([
  'equals',
  'eq',
  'notEquals',
  'neq',
  'greaterThan',
  'gt',
  'lessThan',
  'lt',
  'greaterThanOrEqual',
  'gte',
  'lessThanOrEqual',
  'lte',
])
const TEXTUAL: ReadonlySet<string> = new Set(['contains', 'notContains', 'startsWith', 'endsWith'])
const LISTED: ReadonlySet<string> = new Set(['in', 'notIn'])
const VALUELESS: ReadonlySet<string> = new Set([
  'isNull',
  'isNotNull',
  'isEmpty',
  'isNotEmpty',
  'isTrue',
  'isFalse',
])

const INTEGER = /^-?\d+$/
const DECIMAL = /^-?\d+(\.\d+)?$/

const wholeNumber = (value: unknown): boolean =>
  (typeof value === 'number' && Number.isSafeInteger(value)) ||
  (typeof value === 'string' && INTEGER.test(value))

const decimalNumber = (value: unknown): boolean =>
  (typeof value === 'number' && Number.isFinite(value)) ||
  (typeof value === 'string' && DECIMAL.test(value))

const dateText = (value: unknown): boolean =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value))

/** The values each typed field holds; every other field holds text or a number. */
const HOLDS: Readonly<Record<string, (value: unknown) => boolean>> = {
  integer: wholeNumber,
  decimal: decimalNumber,
  currency: decimalNumber,
  percentage: decimalNumber,
  checkbox: (value) => typeof value === 'boolean' || value === 'true' || value === 'false',
  date: dateText,
  datetime: dateText,
}

const textOrNumber = (value: unknown): boolean =>
  typeof value === 'string' || typeof value === 'number'

/** Whether `value` is one a field of `type` can hold, as a caller sends it. */
const holdsValue = (type: string, value: unknown): boolean => (HOLDS[type] ?? textOrNumber)(value)

/** Whether `value` suits `operator` on a field of `type`; the operator is known. */
const valueSuits = (type: string, operator: string, value: unknown): boolean => {
  if (TEXTUAL.has(operator)) return textOrNumber(value)
  if (LISTED.has(operator)) {
    return Array.isArray(value) && value.every((member) => holdsValue(type, member))
  }
  return holdsValue(type, value)
}

/** Why one leaf cannot be asked, or `undefined`. */
const leafRefusal = (
  fields: ReadonlyMap<string, string>,
  leaf: { readonly field: string; readonly operator: string; readonly value?: unknown }
): string | undefined => {
  const { field, operator, value } = leaf
  const type = fields.get(field)
  if (type === undefined) return `Unknown field: ${field}`
  if (VALUELESS.has(operator)) return undefined
  const known = COMPARING.has(operator) || TEXTUAL.has(operator) || LISTED.has(operator)
  if (!known) return `Unknown filter operator: ${operator}`
  return valueSuits(type, operator, value) ? undefined : `Invalid value for filter on ${field}`
}

/**
 * Why a caller's filter cannot be asked of the table, or `undefined`: a field
 * the table does not declare (`id`, its key, aside), an operator the engine
 * does not compile, or a value its field cannot hold, a member of an `in` list
 * included. `keyType` is the field type of the table's primary key.
 */
export const outsideFilterRefusal = (
  fields: readonly OutsideFieldRef[],
  keyType: string,
  node: OutsideFilterNode
): string | undefined => {
  const byName = new Map([
    ['id', keyType],
    ...fields.map((field) => [field.name, field.type] as const),
  ])
  const walk = (current: OutsideFilterNode): string | undefined => {
    if ('and' in current) return current.and.map(walk).find((refusal) => refusal !== undefined)
    if ('or' in current) return current.or.map(walk).find((refusal) => refusal !== undefined)
    return leafRefusal(byName, current)
  }
  return walk(node)
}

/** The largest offset a list may ask: past it, no page can hold a row. */
export const MAX_OUTSIDE_OFFSET = 2_147_483_647

/** The range of each integer column type, as text digits compare. */
const INTEGER_RANGES: Readonly<Record<string, readonly [bigint, bigint]>> = {
  smallint: [-32_768n, 32_767n],
  integer: [-2_147_483_648n, 2_147_483_647n],
  bigint: [-9_223_372_036_854_775_808n, 9_223_372_036_854_775_807n],
}

/** The column types that take any text as a key. */
const TEXT_COLUMN_TYPES: ReadonlySet<string> = new Set([
  'text',
  'character varying',
  'varchar',
  'character',
  'char',
  'bpchar',
  'citext',
])

/** A UUID in its hyphenated form, in any letter case. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Whether `id` is whole-number digits within the range of `columnType` (`numeric`: any). */
const digitsWithin = (columnType: string, id: string): boolean => {
  if (!INTEGER.test(id) || id.length > 40) return false
  if (columnType === 'numeric') return true
  const [low, high] = INTEGER_RANGES[columnType] ?? INTEGER_RANGES['bigint']!
  const value = BigInt(id)
  return value >= low && value <= high
}

/**
 * Whether `id` can be a value of the table's primary key, judged on the key
 * column's type as the start read it, declared as a field or not: a `uuid`
 * takes only a UUID in its hyphenated form (any letter case; the other
 * spellings PostgreSQL accepts are answered as a missing record); `smallint`, `integer`, `bigint` and
 * `numeric` take whole-number digits within range; a `text` or `varchar` key
 * takes any id; any other type takes none. Before the start has read the
 * column, an `integer` field takes 64-bit digits and any other field any text.
 * An id that cannot is answered as a missing record, before any statement.
 */
export const keyCanHold = (
  keyFieldType: string | undefined,
  keyColumnType: string | undefined,
  id: string
): boolean => {
  if (keyColumnType === undefined) {
    return keyFieldType === 'integer' ? digitsWithin('bigint', id) : true
  }
  if (keyColumnType === 'uuid') return UUID.test(id)
  if (keyColumnType === 'numeric' || INTEGER_RANGES[keyColumnType] !== undefined) {
    return digitsWithin(keyColumnType, id)
  }
  return TEXT_COLUMN_TYPES.has(keyColumnType)
}
