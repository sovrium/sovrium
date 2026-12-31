/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { childrenOf, nodesOf } from '@/domain/models/app/tables/formula/formula-tree'
import { ifParts, type NodeOf } from './formula-date-kinds'
import type { FormulaNode } from '@/domain/models/app/tables/formula/formula-tree'

/**
 * Whether PostgreSQL may drop a part of a formula before it asks whether the
 * rest is immutable. It simplifies an expression over its constants first, so
 * `CASE WHEN true THEN 1 ELSE EXTRACT(YEAR FROM booked_at) END` is the number
 * 1 to it, and a generated column it accepts.
 */

const isConstant = (node: FormulaNode): boolean =>
  nodesOf(node).every((each) => each.kind !== 'reference' && each.kind !== 'clock')

/** The functions that do not answer NULL as soon as one argument is NULL. */
const NULL_TOLERANT_FUNCTIONS: ReadonlySet<string> = new Set([
  'coalesce',
  'least',
  'greatest',
  'if',
  'concat',
  'concat_ws',
  'format',
])

/** The functions whose answer over constants other than NULL is never NULL. */
const NEVER_NULL_FUNCTIONS: ReadonlySet<string> = new Set([
  'chr',
  'upper',
  'lower',
  'trim',
  'replace',
  'repeat',
  'substr',
  'length',
  'date',
])

const mayBeNull = (constant: FormulaNode): boolean =>
  nodesOf(constant).some((each) =>
    each.kind === 'call'
      ? !NEVER_NULL_FUNCTIONS.has(each.name.toLowerCase())
      : each.kind === 'blank' || each.kind === 'case' || each.kind === 'substring'
  )

/** Whether one of `nodes` is a constant that is, or may be, NULL. */
const hasNullConstant = (nodes: readonly FormulaNode[]): boolean =>
  nodes.some((node) => isConstant(node) && mayBeNull(node))

/** A constant condition, a constant a `COALESCE` stops at, or a NULL argument. */
const settlesCall = (call: NodeOf<'call'>): boolean => {
  const name = call.name.toLowerCase()
  if (name === 'if') return ifParts(call.args).tests.some(isConstant)
  if (name === 'coalesce') return call.args.slice(0, -1).some(isConstant)
  return !NULL_TOLERANT_FUNCTIONS.has(name) && hasNullConstant(call.args)
}

/** A `CASE` one of whose tests compares nothing but constants. */
const settlesCase = (node: NodeOf<'case'>): boolean =>
  (node.subject === undefined || isConstant(node.subject)) &&
  node.branches.some((branch) => isConstant(branch.when))

/** An `IN` or a `BETWEEN` compares one by one: two constants settle one comparison, and so the whole. */
const settlesComparisons = ([operand, ...others]: readonly FormulaNode[]): boolean =>
  operand !== undefined && isConstant(operand) && others.some(isConstant)

const isLogical = (node: NodeOf<'binary'>): boolean =>
  node.operator === 'and' || node.operator === 'or'

/** Whether a constant right under `node` settles its value, or that of a part of it. */
const isSettled = (node: FormulaNode): boolean => {
  const children = childrenOf(node)
  if (node.kind === 'conditional') return isConstant(node.test)
  if (node.kind === 'case') return settlesCase(node)
  if (node.kind === 'call') return settlesCall(node)
  if (node.kind === 'is-null') return false
  if (node.kind === 'binary' && isLogical(node)) return children.some(isConstant)
  const compares = node.kind === 'in' || node.kind === 'between'
  return (compares && settlesComparisons(children)) || hasNullConstant(children)
}

/** Whether a constant may let PostgreSQL drop a part of the formula `nodes` make up. */
export const mayFoldAway = (nodes: readonly FormulaNode[]): boolean => nodes.some(isSettled)
