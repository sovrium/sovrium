/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a `filter-bar` publishes, and in whose vocabulary.
 *
 * ─── A PRESENTATION UTIL, BECAUSE TWO TREES PUBLISH THE SAME EXPRESSION ────
 *
 * It sat inside the island until the SSR placeholder had to emit the opening
 * conditions too — the late-join capture a subscriber reads when it mounts
 * after the bar has already published its event. The two must produce the SAME
 * JSON or a grid that missed the event opens on a different filter from the one
 * the chips describe, so there is one builder rather than a copy per tree; and
 * `src/presentation/ui/**` may not import an island, which is what decides that
 * the one lives here.
 *
 * ─── THE SCHEMA'S OPERATORS ARE NOT THE ENDPOINT'S ─────────────────────────
 *
 * `FilterOperatorSchema` spells the eight operators `eq neq contains gt lt gte
 * lte in` — the vocabulary an author writes in `dataSource.filter[]` and the one
 * this bar's own `conditions[]` are decoded against. The records endpoint reads
 * a DIFFERENT set: `equals`, `notEquals`, `greaterThan`, `lessThan`,
 * `greaterThanOrEqual`, `lessThanOrEqual`, `contains`, `in`, `notIn` and the
 * rest of `FILTER_OPERATOR_VOCABULARY` — and refuses anything else with a 400.
 *
 * That refusal is why this translation is load-bearing rather than cosmetic.
 * A bar publishing `{"operator":"gt"}` is answered 400, and the grid it feeds
 * shows an error instead of rows. (Before the refusal it was worse: the
 * endpoint fell back to `=` and produced `amount = '3000'`, a grid narrowed by
 * the wrong predicate with no error at all.) `use-data-table-query.ts`
 * carries the same map for `dataSource.filter[]` and translates BEFORE building
 * its `?filter=`; the shared-filter bag bypasses that function entirely and
 * rides to the URL as a raw param, so the translation has to happen here.
 *
 * ─── AND THE VALUE IS TYPED FROM `kind`, NOT GUESSED ───────────────────────
 *
 * A condition's `value` is a string on the wire (the schema says so — one
 * control types it, one column receives it). A `number` field's value is
 * converted here anyway, because the bound parameter reaches SQL with whatever
 * type it left the browser with: `amount > '3000'` is coerced by SQLite's column
 * affinity and REFUSED by PostgreSQL, which has no `integer > text`. The bar
 * knows the `kind` the author declared, so it is the last place that can answer
 * the question before the dialect does.
 *
 * `in` is the other typed case: the endpoint reads a single value as a list of
 * one, so `"a, b"` unsplit would match only the literal text `a, b`. The schema
 * documents the authored form as a comma-separated list, so it is split here.
 */

/** What a filterable field holds — `FilterFieldKindSchema`. */
export type FilterFieldKind = 'text' | 'number' | 'date' | 'select'

/** One choice offered for a `select` field. */
export interface FilterFieldOption {
  readonly value: string
  readonly label?: string
}

/** One field the bar offers, as it arrives in the island props. */
export interface FilterBarField {
  readonly name: string
  readonly label?: string
  readonly kind?: FilterFieldKind
  readonly options?: readonly FilterFieldOption[]
  /** The operators the server offers on it, from its kind's closed list ({@link operatorsFor}). */
  readonly operators?: readonly string[]
}

/** One condition the bar is holding. */
export interface FilterBarCondition {
  readonly field: string
  readonly operator: string
  readonly value: string
}

/**
 * Which operators each kind offers.
 *
 * Four lists rather than one shared one, because a single list offers the
 * operator that has no answer for the field: `contains` over a number is a
 * substring test on a quantity, and `greaterThan` over an enum asks which of two
 * unordered labels is larger. The names match the four categories the grid's own
 * builder sorts field types into, so the bar and the overlay offer the same
 * operators for the same field.
 */
export const OPERATORS_BY_KIND: Readonly<Record<FilterFieldKind, readonly string[]>> = {
  text: ['eq', 'neq', 'contains', 'startsWith'],
  number: ['eq', 'neq', 'gt', 'lt', 'gte', 'lte', 'between'],
  date: ['eq', 'neq', 'gt', 'lt', 'gte', 'lte', 'between', 'within'],
  select: ['eq', 'neq', 'in'],
}

/**
 * How each operator reads, in the words its FIELD KIND makes true.
 *
 * The four comparisons are the reason this is not one flat map. `gt` over a
 * date is "is after" and over a number is "is greater than", and a single table
 * has to pick one — which produced "Amount is after 3000" on a chip, a sentence
 * that is not wrong about the filter but is wrong about the quantity, and that
 * a reader has to translate back before they can trust it.
 *
 * `eq`, `neq`, `contains` and `in` read the same whatever they compare, so they
 * live in the shared base and are not restated per kind.
 */
const BASE_LABELS: Readonly<Record<string, string>> = {
  eq: 'is',
  neq: 'is not',
  contains: 'contains',
  startsWith: 'starts with',
  in: 'is any of',
  between: 'is between',
  within: 'is within',
}

/**
 * The windows `within` offers on a date, relative to now: days back (negative)
 * or forward. The bar publishes the window as a `between` of two instants
 * computed when the expression is built, so the records endpoint needs no
 * operator of its own and a reload keeps the same rows.
 */
export const WITHIN_WINDOWS: Readonly<Record<string, number>> = {
  'past-7d': -7,
  'past-30d': -30,
  'next-7d': 7,
}

/** How each `within` window reads, in English (`filterBar.within.<window>`). */
const WITHIN_LABELS: Readonly<Record<string, string>> = {
  'past-7d': 'the last 7 days',
  'past-30d': 'the last 30 days',
  'next-7d': 'the next 7 days',
}

/** How one `within` window reads, in the page language when given. */
export const withinLabel = (window: string, strings?: Readonly<Record<string, string>>): string =>
  strings?.[`filterBar.within.${window}`] ?? WITHIN_LABELS[window] ?? window

// Spelled locally, not imported from `kernel/time/durations`: this module ships in
// the island bundle, where a shared constants module becomes a chunk of its own
// and adds a request and graph bytes to every island that mounts it.
const DAY_MS = 24 * 60 * 60 * 1000

/** A `within` window as the two ends of a `between`, around `nowMs`. */
function withinEnds(window: string, nowMs: number): readonly [string, string] {
  const days = WITHIN_WINDOWS[window] ?? 0
  const now = new Date(nowMs).toISOString()
  if (days < 0) return [new Date(nowMs + days * DAY_MS).toISOString().slice(0, 10), now]
  return [now, `${new Date(nowMs + days * DAY_MS).toISOString().slice(0, 10)}T23:59:59.999Z`]
}

const COMPARISON_LABELS: Readonly<Record<FilterFieldKind, Readonly<Record<string, string>>>> = {
  number: {
    gt: 'is greater than',
    lt: 'is less than',
    gte: 'is at least',
    lte: 'is at most',
  },
  date: { gt: 'is after', lt: 'is before', gte: 'is on or after', lte: 'is on or before' },
  // Neither offers a comparison — see `OPERATORS_BY_KIND` for why — so neither
  // needs a word for one.
  text: {},
  select: {},
}

/**
 * How one operator reads for one kind.
 *
 * Falls back to the operator's own token rather than to a guessed sentence: an
 * operator with no label is a vocabulary the bar has grown without telling this
 * map, and `gt` on a chip is honest where a wrong sentence is not.
 */
export const operatorLabel = (
  operator: string,
  kind: FilterFieldKind,
  strings?: Readonly<Record<string, string>>
): string => {
  const base = BASE_LABELS[operator]
  // The catalogue key mirrors the two maps: a shared word under the operator,
  // a comparison under its kind too (`filterBar.operator.date.gt`).
  const translated =
    strings?.[`filterBar.operator.${base === undefined ? `${kind}.` : ''}${operator}`]
  return translated ?? base ?? COMPARISON_LABELS[kind][operator] ?? operator
}

/**
 * Schema operator -> records-API operator. See the module docstring: the
 * endpoint refuses an operator it does not have, so a missing row here is a
 * grid answered 400.
 */
const API_OPERATORS: Readonly<Record<string, string>> = {
  eq: 'equals',
  neq: 'notEquals',
  contains: 'contains',
  gt: 'greaterThan',
  lt: 'lessThan',
  gte: 'greaterThanOrEqual',
  lte: 'lessThanOrEqual',
  in: 'in',
  startsWith: 'startsWith',
  between: 'between',
  within: 'between',
}

/** The kind a field is filtered as. `text` when the author declared none. */
export function kindOf(field: FilterBarField | undefined): FilterFieldKind {
  return field?.kind ?? 'text'
}

/** The operators offered for one field. */
export function operatorsFor(field: FilterBarField | undefined): readonly string[] {
  return OPERATORS_BY_KIND[kindOf(field)]
}

/** What a field is called in the bar. Falls back to its column name. */
export function labelOf(field: FilterBarField | undefined, name: string): string {
  return field?.label ?? field?.name ?? name
}

/** A `between` value as a chip reads it: `{from} and {to}` in the page language. */
const rangeText = (value: string, strings?: Readonly<Record<string, string>>): string => {
  const [from, to] = betweenEnds(value)
  return (strings?.['filterBar.range'] ?? '{from} and {to}')
    .replace('{from}', () => from)
    .replace('{to}', () => to)
}

/**
 * What a value reads as in a chip.
 *
 * A `select` value is looked up in the field's own `options` so the chip carries
 * the author's caption rather than the stored token — a reader filters on
 * "Paid", not on `paid`, and a chip that showed the token would be documenting
 * the column instead of the filter.
 */
export function displayValue(
  field: FilterBarField | undefined,
  value: string,
  operator?: string,
  strings?: Readonly<Record<string, string>>
): string {
  if (operator === 'within') return withinLabel(value, strings)
  if (operator === 'between') return rangeText(value, strings)
  const option = field?.options?.find((candidate) => candidate.value === value)
  return option?.label ?? option?.value ?? value
}

/**
 * The two ends of a `between` value, written `low,high` — the shape the bar
 * holds it in, and the comma-separated form `in` already uses.
 */
export function betweenEnds(value: string): readonly [string, string] {
  const comma = value.indexOf(',')
  return comma < 0 ? [value, ''] : [value.slice(0, comma).trim(), value.slice(comma + 1).trim()]
}

/** Coerce one authored value into the type the endpoint's SQL will bind. */
function typedValue(kind: FilterFieldKind, operator: string, value: string): unknown {
  if (operator === 'within') return withinEnds(value, Date.now())
  if (operator === 'between') {
    return betweenEnds(value).map((end) => (kind === 'number' ? Number(end) : end))
  }
  if (operator === 'in') {
    const members = value
      .split(',')
      .map((member) => member.trim())
      .filter((member) => member.length > 0)
    return kind === 'number' ? members.map(Number) : members
  }
  if (kind !== 'number') return value
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : value
}

/** One condition, in the shape the SQL WHERE builder walks. */
function toLeaf(
  condition: FilterBarCondition,
  fields: readonly FilterBarField[]
): Readonly<Record<string, unknown>> {
  const field = fields.find((candidate) => candidate.name === condition.field)
  return {
    field: condition.field,
    operator: API_OPERATORS[condition.operator] ?? condition.operator,
    // `within` reaches the endpoint as the `between` it stands for (see WITHIN_WINDOWS).
    value: typedValue(kindOf(field), condition.operator, condition.value),
  }
}

/**
 * The JSON filter expression to publish, or `''` for no conditions.
 *
 * The empty string rather than `{"and":[]}`: an empty `and` group renders as
 * `(1 = 1)` server-side, which is harmless but sends a filter for no filter.
 * The publisher keeps the empty key in the merged bag (so the subscriber's query
 * key changes and it re-reads) and the fetch layer drops it from the URL — which
 * is exactly the "lift the last condition and see every row again" path.
 *
 * `or` publishes as a NESTED group. The endpoint's root node is an `and` and its
 * leaves nest, so a union has to be expressed as `{and:[{or:[…]}]}` — a flat
 * list of leaves under `and` is an intersection whatever the bar's combinator
 * says, and on the seeded invoice set the two answers differ by two rows.
 */
export function buildFilterExpression(
  conditions: readonly FilterBarCondition[],
  fields: readonly FilterBarField[],
  combinator: 'and' | 'or'
): string {
  if (conditions.length === 0) return ''
  const leaves = conditions.map((condition) => toLeaf(condition, fields))
  return JSON.stringify(combinator === 'or' ? { and: [{ or: leaves }] } : { and: leaves })
}

/** Records-API operator -> the bar's own, the inverse of the map above. */
const BAR_OPERATORS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(API_OPERATORS)
    .filter(([bar]) => bar !== 'within')
    .map(([bar, api]) => [api, bar])
)

/** One published leaf back into a condition, or `undefined` when it is not one. */
function toCondition(leaf: unknown): FilterBarCondition | undefined {
  if (typeof leaf !== 'object' || leaf === null) return undefined
  const { field, operator, value } = leaf as Readonly<Record<string, unknown>>
  if (typeof field !== 'string' || typeof operator !== 'string') return undefined
  const text = Array.isArray(value) ? value.map(String).join(',') : String(value ?? '')
  return { field, operator: BAR_OPERATORS[operator] ?? operator, value: text }
}

/**
 * The conditions a published expression holds, and how they combine — what the
 * bar reads back from the page address to open on the chips it left there. An
 * `or` set is one nested group; anything this bar could not have written yields
 * none, combined by `and`.
 */
export function parseFilterSet(expression: string): {
  readonly combinator: 'and' | 'or'
  readonly conditions: readonly FilterBarCondition[]
} {
  const parsed = ((): unknown => {
    try {
      return JSON.parse(expression) as unknown
    } catch {
      return undefined
    }
  })()
  const root = (parsed as { readonly and?: readonly unknown[] } | undefined)?.and ?? []
  const nested = (root[0] as { readonly or?: readonly unknown[] } | undefined)?.or
  const conditions = (nested ?? root).flatMap((leaf) => {
    const condition = toCondition(leaf)
    return condition === undefined ? [] : [condition]
  })
  return { combinator: nested === undefined ? 'and' : 'or', conditions }
}
