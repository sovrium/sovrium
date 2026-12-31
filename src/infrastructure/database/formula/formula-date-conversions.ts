/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { parseFormula } from '@/domain/models/app/tables/formula/formula-parser'
import { nodesOf } from '@/domain/models/app/tables/formula/formula-tree'
import { mayFoldAway } from './formula-constant-folding'
import {
  answerFor,
  CHOOSING_FUNCTIONS,
  dateKindReader,
  ifParts,
  isDated,
  kindOfField,
  kindOfType,
  valuesOfCase,
  type ByNodeKind,
  type DateKind,
  type NodeOf,
  type ReadKind,
} from './formula-date-kinds'
import type { BinaryOperator, FormulaNode } from '@/domain/models/app/tables/formula/formula-tree'

/**
 * Whether a formula converts a date that an EXPRESSION gives, in a way
 * PostgreSQL computes through the session's settings and therefore refuses in
 * a generated column: `CAST(COALESCE(due, met) AS TEXT)`,
 * `'Write on ' || add_days(due, -7)`, or a `date` set beside a stamp
 * (`COALESCE(due, added_on)`, `due > added_on`), which PostgreSQL reads as an
 * instant at midnight of the session's zone.
 *
 * `formula-postgres-stability.ts` recognises the same conversions written
 * directly on a field name; this one reads the formula's tree.
 *
 * It answers `true` only for what PostgreSQL refuses (measured on PostgreSQL
 * 16, both ways), because a formula that starts today must keep its generated
 * column. Whatever it cannot tell is left as it is: a formula the parser does
 * not read, a function it does not know, an interval read as text, and a
 * constant that lets PostgreSQL drop the conversion before looking at it.
 */

type FieldLike = { readonly name: string; readonly type: string }

/** Whether an instant meets a value with no zone, which PostgreSQL converts through the session's. */
const mixesZones = (kinds: readonly DateKind[]): boolean =>
  kinds.includes('instant') && (kinds.includes('date') || kinds.includes('timestamp'))

/** Whether `operand` is compared, one by one, with a value on the other side of the zone. */
const comparesAcrossZones = (
  operand: FormulaNode,
  others: readonly FormulaNode[],
  read: ReadKind
): boolean => others.some((other) => mixesZones([read(operand), read(other)]))

const TEXT_TYPE = /^(?:text|varchar|char|character|bpchar)\b/

/** A date to text, or a cast into or out of a zone. */
const isSessionCast = (node: NodeOf<'cast'>, read: ReadKind): boolean => {
  const from = read(node.operand)
  if (!isDated(from)) return false
  return TEXT_TYPE.test(node.type) || (from === 'instant') !== (kindOfType(node.type) === 'instant')
}

const COMPARISONS: ReadonlySet<BinaryOperator> = new Set(['=', '!=', '<', '<=', '>', '>='])

const isSessionBinary = (node: NodeOf<'binary'>, read: ReadKind): boolean => {
  const kinds = [read(node.left), read(node.right)]
  if (node.operator === '||') return kinds.some(isDated)
  if (COMPARISONS.has(node.operator)) return mixesZones(kinds)
  if (node.operator !== '+' && node.operator !== '-') return false
  return mixesZones(kinds) || (kinds.includes('instant') && kinds.includes('span'))
}

const isSessionCall = (call: NodeOf<'call'>, read: ReadKind): boolean => {
  const name = call.name.toLowerCase()
  if (name === 'if') return mixesZones(ifParts(call.args).values.map(read))
  const kinds = call.args.map(read)
  if (name === 'date') return kinds[0] === 'instant'
  if (name === 'date_part') return kinds[1] === 'instant'
  return (CHOOSING_FUNCTIONS.has(name) || name === 'nullif') && mixesZones(kinds)
}

const isSessionCase = (node: NodeOf<'case'>, read: ReadKind): boolean => {
  const tests = node.branches.map((branch) => branch.when)
  return (
    mixesZones(valuesOfCase(node).map(read)) ||
    (node.subject !== undefined && comparesAcrossZones(node.subject, tests, read))
  )
}

/** Whether PostgreSQL computes a node itself, its operands aside, through the session's settings. */
const READS_SESSION: ByNodeKind<boolean> = {
  cast: isSessionCast,
  binary: isSessionBinary,
  call: isSessionCall,
  case: isSessionCase,
  conditional: (node, read) => mixesZones([read(node.then), read(node.otherwise)]),
  extract: (node, read) => read(node.operand) === 'instant',
  between: (node, read) => comparesAcrossZones(node.operand, [node.low, node.high], read),
  in: (node, read) => comparesAcrossZones(node.operand, node.list, read),
}

/** Whether the formula names a field holding a date or a moment at all. */
const namesDatedField = (formula: string, fields: readonly FieldLike[]): boolean => {
  const text = formula.toLowerCase()
  return fields.some(
    (field) => isDated(kindOfField(field)) && text.includes(field.name.toLowerCase())
  )
}

/**
 * Whether a formula converts a date some expression gives through the
 * session's settings, which PostgreSQL refuses in a generated column.
 * `fields` are given with the type each is stored as.
 */
export const formulaConvertsComputedDate = (
  formula: string,
  fields: readonly FieldLike[]
): boolean => {
  if (!namesDatedField(formula, fields)) return false
  const fieldNames = new Set(fields.map((field) => field.name.toLowerCase()))
  const parsed = parseFormula(formula, { fieldNames })
  if (!parsed.ok) return false
  const nodes = nodesOf(parsed.tree)
  const read = dateKindReader(fields)
  return (
    nodes.some((node) => answerFor(READS_SESSION, node, read)?.answer === true) &&
    !mayFoldAway(nodes)
  )
}
