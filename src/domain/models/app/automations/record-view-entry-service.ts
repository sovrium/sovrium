/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A record trigger's `enter` event: whether a write brought a record into the
 * view the trigger names.
 *
 * The view's filter is judged in memory on the stored row before the write
 * and after it, as the system: no reader, no row rule, no field permission,
 * no view access. A record enters when it matches after the write and did not
 * before; a created or restored record had not matched. Only writes are
 * judged, so nothing fires as time passes.
 *
 * **The judgement is the view's own.** Each operator of the view filter
 * vocabulary agrees with the SQL the view is created with
 * (`filter-ddl-text.ts`), so a record enters exactly when the view starts
 * listing it:
 *
 * - `contains`, `startsWith`, `endsWith` and `notContains` ignore case the
 *   way the database's `LOWER` folds it (the SQL folds both sides): ASCII
 *   letters only on SQLite, accented letters too on PostgreSQL; `%` and `_`
 *   in a needle are literal characters; a row with no value contains
 *   nothing, so only `notContains` keeps it;
 * - an ordered comparison (`greaterThan`, …, `between`) on a text field
 *   compares as text, as the view does (`'9'` is after `'10'`);
 * - a comparison (`equals`, `notEquals`, ordered, `between`, `in`, `notIn`)
 *   never keeps a row with no value, as SQL's three-valued logic does not;
 * - a `date` field compared with an instant compares the day the instant is
 *   written for, as the database reads the literal as a date;
 * - `isEmpty` / `isNotEmpty` read `''`, `'[]'` and `'{}'` (an empty list or
 *   object, as SQLite's text spells it) as empty;
 * - a checkbox's literal (`1`, `'true'`) is read as the field's yes or no;
 * - a field holding several values (a multi-select, a `user` field holding
 *   several people, a many-to-many link) is compared by what it holds
 *   (`held-values.ts`), under the two membership operators the shared filter
 *   walkers rewrite `equals`, `in`, `notEquals` and `notIn` into. A
 *   many-to-many reads the linked ids the caller sets on the row, as no column
 *   holds them.
 *
 * `fields` (the watched table's) carries the type readings; without it a
 * literal is compared as written.
 *
 * A filter naming `$currentUser`, a view built from SQL, and a filter on a
 * field the stored row does not hold (a lookup, rollup or count) have no
 * in-memory meaning and are refused when the config is validated
 * ({@link viewEntryRefusal}). Pure.
 */

import { LIST_MEMBERSHIP_TESTS } from '@/domain/kernel/matching/held-values'
import { namesCurrentUser } from '@/domain/models/app/current-user-mention'
import { COMPARATORS } from './comparison-operators'

/** One node of a view's filter: a condition or an `and` / `or` group. */
type FilterNode =
  | { readonly field: string; readonly operator: string; readonly value?: unknown }
  | { readonly and: readonly FilterNode[] }
  | { readonly or: readonly FilterNode[] }

/** The parts of a view the `enter` event reads. */
export interface EnterableView {
  readonly id: string | number
  readonly query?: string | undefined
  readonly filters?: unknown
}

/** The fields of the watched table, by name and type: what reads a literal as the view does. */
export type ViewFields = readonly { readonly name: string; readonly type?: string }[]

/** The engine whose view SQL the judgement agrees with: what its `LOWER` folds. */
export type ViewDialect = 'sqlite' | 'postgres'

/** The field types a written row does not hold: a reader computes them. */
const COMPUTED_FIELD_TYPES: ReadonlySet<string> = new Set(['lookup', 'rollup', 'count'])

const CHECKBOX_TYPES: ReadonlySet<string> = new Set(['checkbox', 'boolean', 'bool'])

/** The field types stored as a text column: the view compares their values as text. */
const TEXT_STORED_TYPES: ReadonlySet<string> = new Set([
  'single-line-text',
  'long-text',
  'rich-text',
  'email',
  'url',
  'phone-number',
  'single-select',
  'status',
])
const TICKED: ReadonlySet<unknown> = new Set([true, 1, 'true', '1', 't'])
const UNTICKED: ReadonlySet<unknown> = new Set([false, 0, 'false', '0', 'f'])

/** A checkbox spelling read as yes or no, or the value as it is. */
const asCheckbox = (value: unknown): unknown => {
  const spelled = typeof value === 'string' ? value.trim().toLowerCase() : value
  if (TICKED.has(spelled)) return true
  return UNTICKED.has(spelled) ? false : value
}

const hasNoValue = (value: unknown): boolean => value === undefined || value === null

/** The texts an empty value reads as, cast to text, as the view's SQL lists them. */
const EMPTY_TEXTS: ReadonlySet<string> = new Set(['', '[]', '{}'])

const isEmptyAsView = (value: unknown): boolean => {
  if (hasNoValue(value)) return true
  if (typeof value === 'string') return EMPTY_TEXTS.has(value)
  if (Array.isArray(value)) return value.length === 0
  return typeof value === 'object' && Object.keys(value as object).length === 0
}

const textOf = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value)

/** An instant written in ISO 8601: its first ten characters are the day it is written for. */
const INSTANT = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/

/** A literal compared with a `date` field, read as the database reads it: an instant's day. */
const asDay = (expected: unknown): unknown =>
  typeof expected === 'string' && INSTANT.test(expected) ? expected.slice(0, 10) : expected

/** A comparison the view's SQL makes: a row with no value never matches it. */
const compared =
  (operator: string) =>
  (value: unknown, expected: unknown): boolean => {
    const compare = COMPARATORS[operator]
    return compare !== undefined && !hasNoValue(value) && compare(value, expected)
  }

/** How a dialect's `LOWER` folds a text: SQLite folds ASCII letters only. */
const FOLDS: Readonly<Record<ViewDialect, (text: string) => string>> = {
  sqlite: (text) => text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase()),
  postgres: (text) => text.toLowerCase(),
}

/** A text pattern, folded on both sides as the view's SQL folds them on `dialect`. */
const folded =
  (fold: (text: string) => string, test: (text: string, pattern: string) => boolean) =>
  (value: unknown, expected: unknown): boolean =>
    !hasNoValue(value) && test(fold(textOf(value)), fold(textOf(expected)))

/** An ordered comparison of two texts, as a text column compares them. */
const textOrdered =
  (test: (order: number) => boolean) =>
  (value: unknown, expected: unknown): boolean => {
    if (hasNoValue(value) || hasNoValue(expected)) return false
    const [left, right] = [textOf(value), textOf(expected)]
    return test(left < right ? -1 : left > right ? 1 : 0)
  }

const TEXT_ORDERED: Readonly<Record<string, (value: unknown, expected: unknown) => boolean>> = {
  greaterThan: textOrdered((order) => order > 0),
  lessThan: textOrdered((order) => order < 0),
  greaterThanOrEqual: textOrdered((order) => order >= 0),
  lessThanOrEqual: textOrdered((order) => order <= 0),
  between: (value, bounds) =>
    Array.isArray(bounds) &&
    bounds.length === 2 &&
    textOrdered((order) => order >= 0)(value, bounds[0]) &&
    textOrdered((order) => order <= 0)(value, bounds[1]),
}

const isBetween = (value: unknown, bounds: unknown): boolean => {
  if (!Array.isArray(bounds) || bounds.length !== 2) return false
  const [low, high] = bounds as readonly unknown[]
  return compared('greaterThanOrEqual')(value, low) && compared('lessThanOrEqual')(value, high)
}

const isMember = (value: unknown, members: unknown): boolean => {
  if (hasNoValue(value)) return false
  const list = Array.isArray(members) ? members : [members]
  return list.some((member) => !hasNoValue(member) && compared('equals')(value, member))
}

/** The judges of the view filter vocabulary, folding text as `fold` does. */
const judgesFolding = (
  fold: (text: string) => string
): Readonly<Record<string, (value: unknown, expected: unknown) => boolean>> => ({
  equals: compared('equals'),
  notEquals: compared('notEquals'),
  greaterThan: compared('greaterThan'),
  lessThan: compared('lessThan'),
  greaterThanOrEqual: compared('greaterThanOrEqual'),
  lessThanOrEqual: compared('lessThanOrEqual'),
  contains: folded(fold, (text, pattern) => text.includes(pattern)),
  startsWith: folded(fold, (text, pattern) => text.startsWith(pattern)),
  endsWith: folded(fold, (text, pattern) => text.endsWith(pattern)),
  notContains: (value, expected) =>
    hasNoValue(value) || !fold(textOf(value)).includes(fold(textOf(expected))),
  isNull: (value) => hasNoValue(value),
  isNotNull: (value) => !hasNoValue(value),
  isEmpty: (value) => isEmptyAsView(value),
  isNotEmpty: (value) => !isEmptyAsView(value),
  // `= true` / `= false`: an empty value is neither.
  isTrue: (value) => asCheckbox(value) === true,
  isFalse: (value) => asCheckbox(value) === false,
  in: isMember,
  notIn: (value, members) => !hasNoValue(value) && !isMember(value, members),
  between: isBetween,
})

/** Every operator of the view filter vocabulary, judged as the view's SQL judges it on each engine. */
export const VIEW_FILTER_JUDGES: Readonly<
  Record<ViewDialect, Readonly<Record<string, (value: unknown, expected: unknown) => boolean>>>
> = { sqlite: judgesFolding(FOLDS.sqlite), postgres: judgesFolding(FOLDS.postgres) }

const isGroup = (node: unknown, key: 'and' | 'or'): node is Readonly<Record<string, unknown>> =>
  typeof node === 'object' && node !== null && Array.isArray((node as Record<string, unknown>)[key])

/** A literal, or each entry of a list literal, read by `read`. */
const eachLiteral = (expected: unknown, read: (literal: unknown) => unknown): unknown =>
  Array.isArray(expected) ? expected.map(read) : read(expected)

/** A condition's literal and the row's value, read through the type of the field it names. */
const readThroughField = (
  fields: ViewFields | undefined,
  field: string,
  value: unknown,
  expected: unknown
): readonly [unknown, unknown] => {
  const type = fields?.find((candidate) => candidate.name === field)?.type
  if (type === 'date') return [value, eachLiteral(expected, asDay)]
  if (type === undefined || !CHECKBOX_TYPES.has(type)) return [value, expected]
  return [asCheckbox(value), eachLiteral(expected, asCheckbox)]
}

/** The judge of `operator` on a field of `type`: a text field orders as text. */
const judgeOf = (
  operator: string,
  type: string | undefined,
  dialect: ViewDialect
): ((value: unknown, expected: unknown) => boolean) | undefined => {
  if (type !== undefined && TEXT_STORED_TYPES.has(type) && Object.hasOwn(TEXT_ORDERED, operator))
    return TEXT_ORDERED[operator]
  if (Object.hasOwn(LIST_MEMBERSHIP_TESTS, operator)) return LIST_MEMBERSHIP_TESTS[operator]
  const judges = VIEW_FILTER_JUDGES[dialect]
  return Object.hasOwn(judges, operator) ? judges[operator] : undefined
}

/**
 * Whether `record` (the stored row, its fields by name) matches `filters`, as
 * the view's SQL decides on `dialect`. A view with no filter keeps every
 * record; an operator outside the vocabulary fails closed. `fields` reads a
 * literal through its field's type as the view reads it.
 */
export const matchesViewFilter = (
  filters: unknown,
  record: Readonly<Record<string, unknown>>,
  fields?: ViewFields,
  dialect: ViewDialect = 'sqlite'
): boolean => {
  if (filters === undefined || filters === null) return true
  if (isGroup(filters, 'and')) {
    return (filters['and'] as readonly unknown[]).every((node) =>
      matchesViewFilter(node, record, fields, dialect)
    )
  }
  if (isGroup(filters, 'or')) {
    return (filters['or'] as readonly unknown[]).some((node) =>
      matchesViewFilter(node, record, fields, dialect)
    )
  }
  return matchesCondition(
    filters as Extract<FilterNode, { readonly field: string }>,
    record,
    fields,
    dialect
  )
}

/** Whether `record` matches one condition of a view's filter. */
const matchesCondition = (
  condition: Extract<FilterNode, { readonly field: string }>,
  record: Readonly<Record<string, unknown>>,
  fields: ViewFields | undefined,
  dialect: ViewDialect
): boolean => {
  if (typeof condition.field !== 'string') return false
  const type = fields?.find((candidate) => candidate.name === condition.field)?.type
  const judge = judgeOf(String(condition.operator), type, dialect)
  if (judge === undefined) return false
  const stored = Object.hasOwn(record, condition.field) ? record[condition.field] : undefined
  const [value, expected] = readThroughField(fields, condition.field, stored, condition.value)
  return judge(value, expected)
}

/**
 * Whether a write brought a record into the view: it matches after the
 * write, and did not before. A create or a restore had not matched; an update
 * whose row before could not be read fails closed and starts nothing.
 */
export const enteredView = (input: {
  readonly filters: unknown
  readonly event: 'create' | 'update' | 'delete' | 'restore'
  readonly after: Readonly<Record<string, unknown>>
  readonly before: Readonly<Record<string, unknown>> | undefined
  readonly fields?: ViewFields
  /** The engine the view runs on (SQLite when absent). */
  readonly dialect?: ViewDialect
}): boolean => {
  const matches = (row: Readonly<Record<string, unknown>>) =>
    matchesViewFilter(input.filters, row, input.fields, input.dialect ?? 'sqlite')
  if (input.event === 'delete') return false
  if (!matches(input.after)) return false
  if (input.event !== 'update') return true
  return input.before !== undefined && !matches(input.before)
}

/**
 * True when a filter value, at any depth, names the reader: the one
 * recognition (`current-user-mention.ts`), so a misspelled `$currentUser` is
 * refused here as everywhere else.
 */
const namesReader = (filters: unknown): boolean => {
  if (namesCurrentUser(filters)) return true
  if (Array.isArray(filters)) return filters.some(namesReader)
  if (typeof filters !== 'object' || filters === null) return false
  return Object.values(filters).some(namesReader)
}

/** The field names a filter's conditions read, at any depth. */
const filteredFields = (filters: unknown): readonly string[] => {
  if (Array.isArray(filters)) return filters.flatMap(filteredFields)
  if (typeof filters !== 'object' || filters === null) return []
  const node = filters as Readonly<Record<string, unknown>>
  if (typeof node['field'] === 'string') return [node['field']]
  return [...filteredFields(node['and']), ...filteredFields(node['or'])]
}

/**
 * Why a record trigger cannot watch `view` for entries, or `undefined`: a
 * view the table does not declare, a view built from SQL, a filter that names
 * `$currentUser` (a trigger has no reader to name), or a filter on a lookup,
 * rollup or count field, which a written row does not hold.
 */
export const viewEntryRefusal = (input: {
  readonly automation: string
  readonly table: string
  readonly viewId: string | number
  readonly view: EnterableView | undefined
  readonly fields?: ViewFields
}): string | undefined => {
  const { automation, table, viewId, view } = input
  const named = `Automation '${automation}' record trigger: view '${String(viewId)}'`
  if (view === undefined) return `${named} is not a view of table '${table}'`
  if (view.query !== undefined) {
    return `${named} is built from SQL, which a record entering it cannot be judged against: give the view filters instead`
  }
  if (namesReader(view.filters)) {
    return `${named} filters on $currentUser, which names nobody when a record enters it: the trigger has no reader`
  }
  const computed = filteredFields(view.filters).find((name) => {
    const type = input.fields?.find((field) => field.name === name)?.type
    return type !== undefined && COMPUTED_FIELD_TYPES.has(type)
  })
  return computed === undefined
    ? undefined
    : `${named} filters on '${computed}', a field computed when a reader reads it, which a written row does not hold: a record entering the view cannot be judged on it`
}

/**
 * Whether a record trigger listens to a write of kind `event`: it lists the
 * event, or it watches a view for entries and the write can bring a record
 * in (a create, an update or a restore; never a delete). What arms the read
 * of the row before an update, and what counts toward the record-event depth
 * limit.
 */
export const listensToRecordEvent = (
  trigger: { readonly events: readonly string[]; readonly view?: unknown },
  event: 'create' | 'update' | 'delete' | 'restore'
): boolean =>
  trigger.events.includes(event) ||
  (event !== 'delete' && trigger.view !== undefined && trigger.events.includes('enter'))
