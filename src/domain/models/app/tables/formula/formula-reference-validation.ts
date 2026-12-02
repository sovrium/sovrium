/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The resolver of a table formula's syntax tree: every reference names a field of the formula's own table (by name
 * in any letter case, or by label in braces, `prop()` or `field()`), every
 * call names a catalogue function with an arity and argument types it takes,
 * `current` stays inside a list function, and a `let` name inside the
 * expression that follows it. The first problem, in reading order, is
 * answered with its sentence; otherwise the fields the formula reads.
 */

import { catalogueEntriesFor, nearestSpelling } from './catalogue/catalogue-index'
import { arityText, fitsArity, type CatalogueSignature } from './catalogue/catalogue-signature'
import { callArgumentProblem, chooseOverload, type FieldTypes } from './formula-argument-validation'
import {
  aritySentence,
  cellReferenceSentence,
  currentOutsideListSentence,
  emailSentence,
  unknownFunctionSentence,
  type FormulaSubject,
} from './formula-sentences'
import { childrenOf, type FormulaNode } from './formula-tree'

/** A field of the formula's table, as the resolver reads it. */
export interface FormulaTableField {
  readonly name: string
  readonly type: string
  readonly label?: string | undefined
  readonly formula?: string | undefined
  readonly resultType?: string | undefined
}

/** Engine columns every table holds, which a formula may read by name. */
const ENGINE_COLUMNS: ReadonlySet<string> = new Set([
  'id',
  'created_at',
  'updated_at',
  'deleted_at',
])

/** The functions today's translator refuses by name, with today's sentence; kept unchanged. */
const TODAY_REFUSALS: ReadonlyMap<
  string,
  { readonly unlessArity?: number; readonly reason: string }
> = new Map([
  ['date_diff', { unlessArity: 3, reason: 'use days_between(a, b) for a number of days' }],
  ['date_sub', { reason: 'use add_days(d, -n) to move a date back' }],
  ['flatten', { reason: 'a record holds no nested list, so there is nothing to flatten' }],
])

/** An A1 cell name, as a spreadsheet writes it. */
const CELL_NAME = /^[A-Z]{1,3}[1-9]\d*$/

export interface ResolveScope {
  readonly subject: FormulaSubject
  readonly formula: string
  readonly fields: readonly FormulaTableField[]
  readonly fieldTypes: FieldTypes
  readonly inList: boolean
  readonly lets: ReadonlySet<string>
}

/** What resolving a node answers: the first refusal, or the fields it reads in reading order. */
export type Resolved =
  | { readonly ok: true; readonly reads: readonly string[] }
  | { readonly ok: false; readonly sentence: string }

const reading = (reads: readonly string[]): Resolved => ({ ok: true, reads })
const refusal = (sentence: string): Resolved => ({ ok: false, sentence })

/** The field a reference names: by name in any case, then (braces, prop, field) by label. */
export const fieldNamed = (
  fields: readonly FormulaTableField[],
  name: string,
  byLabel: boolean
): FormulaTableField | undefined => {
  const lowered = name.toLowerCase()
  return (
    fields.find((field) => field.name.toLowerCase() === lowered) ??
    (byLabel ? fields.find((field) => field.label?.toLowerCase() === lowered) : undefined)
  )
}

/** Resolve the nodes in order, stopping at the first refusal. */
const resolveAll = (nodes: readonly FormulaNode[], scope: ResolveScope): Resolved =>
  nodes.reduce<Resolved>((done, node) => {
    if (!done.ok) return done
    const next = resolveNode(node, scope)
    return next.ok ? reading([...done.reads, ...next.reads]) : next
  }, reading([]))

/** A name a scope gives a meaning: a `let` name, or the list element. `undefined` otherwise. */
const scopedName = (lowered: string, scope: ResolveScope): Resolved | undefined => {
  if (scope.lets.has(lowered)) return reading([])
  if (lowered !== 'current' && lowered !== 'index') return undefined
  if (scope.inList) return reading([])
  return lowered === 'current' ? refusal(currentOutsideListSentence(scope.subject)) : undefined
}

/** A name no field bears: an engine column, a cell, or an unknown field (today's sentence). */
const unknownName = (
  node: Extract<FormulaNode, { readonly kind: 'reference' }>,
  scope: ResolveScope
): Resolved => {
  const lowered = node.name.toLowerCase()
  if (ENGINE_COLUMNS.has(lowered)) return reading([])
  if (node.form === 'bare' && CELL_NAME.test(node.name)) {
    return refusal(cellReferenceSentence(scope.subject, node.name))
  }
  return refusal(
    `Invalid field reference: field '${lowered}' not found in formula '${scope.formula}'`
  )
}

const resolveReference = (
  node: Extract<FormulaNode, { readonly kind: 'reference' }>,
  scope: ResolveScope
): Resolved => {
  const scoped = node.form === 'bare' ? scopedName(node.name.toLowerCase(), scope) : undefined
  if (scoped !== undefined) return scoped
  const field = fieldNamed(scope.fields, node.name, node.form !== 'bare')
  return field === undefined ? unknownName(node, scope) : reading([field.name])
}

/** Today's refusal of a function no engine runs, unchanged. */
const todayRefusal = (scope: ResolveScope, name: string, count: number): Resolved | undefined => {
  const refused = TODAY_REFUSALS.get(name.toLowerCase())
  if (refused === undefined || refused.unlessArity === count) return undefined
  return refusal(
    `Formula field '${scope.subject.field}' calls ${name.toLowerCase()}(), which runs on neither SQLite nor PostgreSQL: ${refused.reason}`
  )
}

/** The arity of every overload of a spelling, as one range. */
const unionArity = (entries: readonly CatalogueSignature[]) => ({
  min: Math.min(...entries.map((entry) => entry.arity.min)),
  max: Math.max(...entries.map((entry) => entry.arity.max)),
})

/** The catalogue entry a call names with its arity, or the sentence refusing the call. */
const entryForCall = (
  node: Extract<FormulaNode, { readonly kind: 'call' }>,
  scope: ResolveScope
): CatalogueSignature | Resolved => {
  if (node.name.toLowerCase() === 'email') return refusal(emailSentence(scope.subject))
  const today = todayRefusal(scope, node.name, node.args.length)
  if (today !== undefined) return today
  const entries = catalogueEntriesFor(node.name)
  if (entries.length === 0) {
    return refusal(unknownFunctionSentence(scope.subject, node.name, nearestSpelling(node.name)))
  }
  const fitting = entries.filter((entry) => fitsArity(entry.arity, node.args.length))
  if (fitting.length === 0) {
    const spelled = node.name.toUpperCase()
    return refusal(
      aritySentence(scope.subject, spelled, node.args.length, arityText(unionArity(entries)))
    )
  }
  return chooseOverload(fitting, node.args, scope)
}

const isResolved = (value: CatalogueSignature | Resolved): value is Resolved => 'ok' in value

/** A list function's arguments: the list as usual, every other one with `current` in scope. */
const resolveListCall = (
  node: Extract<FormulaNode, { readonly kind: 'call' }>,
  scope: ResolveScope
): Resolved => {
  const [listArgument, ...rest] = node.args
  const head = listArgument === undefined ? reading([]) : resolveNode(listArgument, scope)
  if (!head.ok) return head
  const body = resolveAll(rest, { ...scope, inList: true })
  return body.ok ? reading([...head.reads, ...body.reads]) : body
}

const resolveCall = (
  node: Extract<FormulaNode, { readonly kind: 'call' }>,
  scope: ResolveScope
): Resolved => {
  const chosen = entryForCall(node, scope)
  if (isResolved(chosen)) return chosen
  const problem = callArgumentProblem(chosen, node, scope)
  if (problem !== undefined) return refusal(problem)
  const lowered = node.name.toLowerCase()
  if (lowered === 'let' || lowered === 'lets') return resolveLet(node, scope)
  return chosen.listFunction === true ? resolveListCall(node, scope) : resolveAll(node.args, scope)
}

/** `let(name, value, expression)` and `lets(a, 1, b, 2, expression)`: each name is visible after it. */
const resolveLet = (
  node: Extract<FormulaNode, { readonly kind: 'call' }>,
  scope: ResolveScope
): Resolved => {
  const pairs = node.args.slice(0, -1)
  const body = node.args.at(-1)
  const bound = pairs.reduce<{ readonly resolved: Resolved; readonly lets: ReadonlySet<string> }>(
    (state, argument, index) => {
      if (!state.resolved.ok) return state
      if (index % 2 === 0) {
        const name = argument.kind === 'reference' ? argument.name.toLowerCase() : ''
        return { ...state, lets: new Set([...state.lets, name]) }
      }
      const value = resolveNode(argument, { ...scope, lets: state.lets })
      return {
        ...state,
        resolved: value.ok ? reading([...state.resolved.reads, ...value.reads]) : value,
      }
    },
    { resolved: reading([]), lets: scope.lets }
  )
  if (!bound.resolved.ok || body === undefined) return bound.resolved
  const tail = resolveNode(body, { ...scope, lets: bound.lets })
  return tail.ok ? reading([...bound.resolved.reads, ...tail.reads]) : tail
}

/** Resolve one node and everything under it. */
export const resolveNode = (node: FormulaNode, scope: ResolveScope): Resolved => {
  if (node.kind === 'reference') return resolveReference(node, scope)
  if (node.kind === 'cell') return refusal(cellReferenceSentence(scope.subject, node.reference))
  if (node.kind === 'call') return resolveCall(node, scope)
  return resolveAll(childrenOf(node), scope)
}
