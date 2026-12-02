/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The load-time check of a table's formulas,
 * in the order the sentences are owed: the length before the text is read
 * (S4a); what cannot be read or is outside the vocabulary (S6, S3); the depth
 * (S4b); every reference and call (S1, S2, S2b, S3, S7, S8, S8b, S9, S12 and
 * the unchanged unknown-field sentence); the number of fields read (S4c); and,
 * across the table, formulas that read each other in a circle (S5).
 *
 * Not wired yet: `sovrium validate` and the boot keep today's checks until
 * the switch.
 */

import { valueTypeOfField } from './formula-argument-validation'
import { FORMULA_LIMITS } from './formula-limits'
import { parseFormula, type ParseFailure } from './formula-parser'
import { resolveNode, type FormulaTableField } from './formula-reference-validation'
import {
  circleSentence,
  closedVocabularySentence,
  tooDeepSentence,
  tooLongSentence,
  tooWideSentence,
  unreadableSentence,
  type FormulaSubject,
} from './formula-sentences'
import { depthOf, type FormulaNode } from './formula-tree'

export type { FormulaTableField } from './formula-reference-validation'

/** A formula that loads: its tree and the fields it reads, in reading order, each once. */
export type FormulaCheck =
  | { readonly ok: true; readonly tree: FormulaNode; readonly reads: readonly string[] }
  | { readonly ok: false; readonly sentence: string }

const failureSentence = (subject: FormulaSubject, failure: ParseFailure): string => {
  switch (failure.kind) {
    case 'vocabulary':
      return closedVocabularySentence(subject, failure.token)
    case 'nesting':
      return tooDeepSentence(subject, failure.nesting, FORMULA_LIMITS.depth)
    case 'unreadable':
      return unreadableSentence(subject, failure.at, failure.what)
  }
}

/** Check one formula field of a table. */
export const checkFormula = (input: {
  readonly table: string
  readonly field: string
  readonly formula: string
  readonly fields: readonly FormulaTableField[]
}): FormulaCheck => {
  const subject: FormulaSubject = { field: input.field, table: input.table }
  const { length } = [...input.formula]
  if (length > FORMULA_LIMITS.textCharacters) {
    return { ok: false, sentence: tooLongSentence(subject, length, FORMULA_LIMITS.textCharacters) }
  }
  const fieldNames = new Set(input.fields.map((field) => field.name.toLowerCase()))
  const parsed = parseFormula(input.formula, { fieldNames })
  if (!parsed.ok) return { ok: false, sentence: failureSentence(subject, parsed.failure) }
  const depth = depthOf(parsed.tree)
  if (depth > FORMULA_LIMITS.depth) {
    return { ok: false, sentence: tooDeepSentence(subject, depth, FORMULA_LIMITS.depth) }
  }
  const fieldTypes = new Map(
    input.fields.map(
      (field) => [field.name.toLowerCase(), valueTypeOfField(field.type, field.resultType)] as const
    )
  )
  const resolved = resolveNode(parsed.tree, {
    subject,
    formula: input.formula,
    fields: input.fields,
    fieldTypes,
    inList: false,
    lets: new Set(),
  })
  if (!resolved.ok) return resolved
  const reads = [...new Set(resolved.reads)]
  if (reads.length > FORMULA_LIMITS.fieldsRead) {
    return {
      ok: false,
      sentence: tooWideSentence(subject, reads.length, FORMULA_LIMITS.fieldsRead),
    }
  }
  return { ok: true, tree: parsed.tree, reads }
}

/**
 * The first circle the formula fields of the table close, if any (sentence
 * S5): the references followed in reading order, from each formula in the
 * table's order, each formula visited ONCE (a formula already walked closes no
 * new circle), then the circle turned to start at its first field in the
 * table's order.
 */
const firstCircle = (
  order: readonly string[],
  reads: ReadonlyMap<string, readonly string[]>
): readonly string[] | undefined => {
  const walked = new Set<string>()
  const visit = (name: string, path: readonly string[]): readonly string[] | undefined => {
    const onPath = path.indexOf(name)
    if (onPath !== -1) return path.slice(onPath)
    if (walked.has(name)) return undefined
    // eslint-disable-next-line functional/no-expression-statements, functional/immutable-data -- the walk's own marks, local to one check: each formula visited once
    walked.add(name)
    const deeper = [...path, name]
    return (reads.get(name) ?? [])
      .filter((next) => reads.has(next))
      .reduce<readonly string[] | undefined>(
        (circle, next) => circle ?? visit(next, deeper),
        undefined
      )
  }
  const circle = order.reduce<readonly string[] | undefined>(
    (found, name) => found ?? visit(name, []),
    undefined
  )
  if (circle === undefined) return undefined
  const first = order.findIndex((name) => circle.includes(name))
  const at = circle.indexOf(order[first] ?? '')
  const turned = [...circle.slice(at), ...circle.slice(0, at)]
  return [...turned, turned[0] ?? '']
}

/**
 * Check every formula field of a table: the first refusal in the table's
 * order, then the first circle. `undefined` when every formula loads.
 */
export const checkTableFormulas = (
  table: string,
  fields: readonly FormulaTableField[]
): string | undefined => {
  const formulas = fields.filter(
    (field): field is FormulaTableField & { readonly formula: string } =>
      field.type === 'formula' && typeof field.formula === 'string'
  )
  const checks = formulas.map((field) => ({
    field: field.name,
    check: checkFormula({ table, field: field.name, formula: field.formula, fields }),
  }))
  const refused = checks.find(({ check }) => !check.ok)
  if (refused !== undefined && !refused.check.ok) return refused.check.sentence
  const reads = new Map(
    checks.map(({ field, check }) => [field, check.ok ? check.reads : []] as const)
  )
  const circle = firstCircle(
    formulas.map((field) => field.name),
    reads
  )
  return circle === undefined ? undefined : circleSentence(table, circle)
}
