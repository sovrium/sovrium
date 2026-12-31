/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { FormulaNode } from '@/domain/models/app/tables/formula/formula-tree'

/**
 * The type each node of a formula has on PostgreSQL, as far as a date is
 * concerned: followed from the fields through the functions and operators
 * that keep one (`COALESCE`, `IF`, `LEAST`, `due + 1`).
 */

type FieldLike = { readonly name: string; readonly type: string }

/**
 * `date`, `timestamp` (no zone), `instant` (`TIMESTAMPTZ`), `time`, `span` (an
 * interval), or `other` for a value known to be none of them. `undefined` is
 * a value that cannot be told, a bare literal included: it takes the type of
 * what it stands beside.
 */
export type DateKind = 'date' | 'timestamp' | 'instant' | 'time' | 'span' | 'other' | undefined

/** What answers the kind of a node. */
export type ReadKind = (node: FormulaNode) => DateKind

export type NodeOf<K extends FormulaNode['kind']> = Extract<FormulaNode, { readonly kind: K }>

/** One answer per node kind a question concerns; the kinds left out have none. */
export type ByNodeKind<A> = {
  readonly [K in FormulaNode['kind']]?: (node: NodeOf<K>, read: ReadKind) => A
}

/** The answer `table` gives for `node`, or `undefined` when it has none for its kind. */
export const answerFor = <A>(
  table: ByNodeKind<A>,
  node: FormulaNode,
  read: ReadKind
): { readonly answer: A } | undefined => {
  const answer = table[node.kind] as ((each: FormulaNode, read: ReadKind) => A) | undefined
  return answer === undefined ? undefined : { answer: answer(node, read) }
}

/** The kinds whose text follows the session's `DateStyle` and `TimeZone`. */
export const isDated = (kind: DateKind): boolean =>
  kind === 'date' || kind === 'timestamp' || kind === 'instant'

/** Field types whose value the table's own row does not hold: their type is not told here. */
const UNTOLD_FIELD_TYPES: ReadonlySet<string> = new Set(['lookup', 'rollup', 'count'])

/** The kind of a field, given with the type it is stored as. */
export const kindOfField = (field: FieldLike): DateKind => {
  if (UNTOLD_FIELD_TYPES.has(field.type)) return undefined
  if (field.type === 'datetime') return 'instant'
  return field.type === 'date' || field.type === 'time' ? field.type : 'other'
}

/** The kind of a cast's type, as the parser writes it: lower-cased, its precision kept. */
export const kindOfType = (type: string): DateKind => {
  if (type.startsWith('timestamptz')) return 'instant'
  if (type.startsWith('timestamp')) return 'timestamp'
  if (type === 'date') return 'date'
  if (type === 'interval') return 'span'
  return /^time(?:\(|$)/.test(type) ? 'time' : 'other'
}

/** The kind several values share: PostgreSQL takes the widest date type among them. */
const commonKind = (kinds: readonly DateKind[]): DateKind =>
  (['instant', 'timestamp', 'date', 'time', 'span', 'other'] as const).find((kind) =>
    kinds.includes(kind)
  )

/** The conditions and the values of an `IF`: a condition then a value, an odd tail the last value. */
export const ifParts = (args: readonly FormulaNode[]) => ({
  tests: args.filter((_, index) => index % 2 === 0 && index < args.length - 1),
  values: args.filter((_, index) => index % 2 === 1 || index === args.length - 1),
})

/** The values a `CASE` may answer. */
export const valuesOfCase = (node: NodeOf<'case'>): readonly FormulaNode[] => [
  ...node.branches.map((branch) => branch.then),
  ...(node.otherwise === undefined ? [] : [node.otherwise]),
]

/** The functions answering the first or the largest of their arguments. */
export const CHOOSING_FUNCTIONS: ReadonlySet<string> = new Set(['coalesce', 'least', 'greatest'])

/** The functions answering a day whatever they are given. */
const DAY_FUNCTIONS: ReadonlySet<string> = new Set(['add_days', 'date'])

/** The functions known to answer a number. */
const NUMBER_FUNCTIONS: ReadonlySet<string> = new Set([
  'days_between',
  'date_part_utc',
  'year',
  'month',
  'day',
  'hour',
  'minute',
  'second',
  'abs',
  'round',
  'floor',
  'ceil',
  'ceiling',
  'trunc',
  'mod',
  'length',
])

const kindOfCall = (call: NodeOf<'call'>, read: ReadKind): DateKind => {
  const name = call.name.toLowerCase()
  if (CHOOSING_FUNCTIONS.has(name)) return commonKind(call.args.map(read))
  if (DAY_FUNCTIONS.has(name)) return 'date'
  if (NUMBER_FUNCTIONS.has(name)) return 'other'
  if (name === 'if') return commonKind(ifParts(call.args).values.map(read))
  const [first] = call.args
  return name === 'nullif' && first !== undefined ? read(first) : undefined
}

/** A dated value plus or minus one that is not: a day moved by days, or a moment by an interval. */
const kindOfMoved = (dated: DateKind, by: DateKind): DateKind => {
  if (dated === 'date') return by === 'other' ? 'date' : 'timestamp'
  return by === 'span' ? dated : undefined
}

/** Two days apart are a number of days; two moments apart, an interval. */
const kindOfDistance = (first: DateKind, second: DateKind): DateKind =>
  first === 'date' && second === 'date' ? 'other' : 'span'

const kindOfSum = ({ operator, left, right }: NodeOf<'binary'>, read: ReadKind): DateKind => {
  const [first, second] = [read(left), read(right)]
  if (first === undefined || second === undefined) return undefined
  if (isDated(first) && isDated(second)) return kindOfDistance(first, second)
  if (isDated(first)) return kindOfMoved(first, second)
  if (isDated(second)) return operator === '+' ? kindOfMoved(second, first) : undefined
  return first === 'other' && second === 'other' ? 'other' : undefined
}

const untold = (): DateKind => undefined

/** The kinds of node whose value may be a date, or cannot be told; every other one is `other`. */
const KINDS: ByNodeKind<DateKind> = {
  interval: () => 'span',
  clock: (node) => (node.name === 'CURRENT_DATE' ? 'date' : 'instant'),
  cast: (node) => kindOfType(node.type),
  conditional: (node, read) => commonKind([read(node.then), read(node.otherwise)]),
  case: (node, read) => commonKind(valuesOfCase(node).map(read)),
  call: kindOfCall,
  binary: (node, read) =>
    node.operator === '+' || node.operator === '-' ? kindOfSum(node, read) : 'other',
  text: untold,
  blank: untold,
  cell: untold,
  subscript: untold,
}

/** What reads the kind of a node of a formula over `fields`, each given with the type it is stored as. */
export const dateKindReader = (fields: readonly FieldLike[]): ReadKind => {
  const ofField = new Map(fields.map((field) => [field.name.toLowerCase(), kindOfField(field)]))
  const read: ReadKind = (node) => {
    if (node.kind === 'reference') return ofField.get(node.name.toLowerCase())
    const told = answerFor(KINDS, node, read)
    return told === undefined ? 'other' : told.answer
  }
  return read
}
