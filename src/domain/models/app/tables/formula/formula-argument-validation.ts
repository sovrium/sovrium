/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The checks a call's arguments get at load:
 * a literal, or a field of a fixed type, that a number argument cannot take
 * (sentence S2b); a pattern a formula cannot run (S7); a locale formulas do
 * not know (S8); a time zone that is not an IANA name (S8b). A mismatch only
 * known per row (a text field read as a number) is no refusal: it is a blank
 * at run time.
 */

import { hasNestedQuantifier, isRunnablePattern } from '@/domain/kernel/matching/pattern-shape'
import {
  parameterType,
  type CatalogueSignature,
  type ValueType,
} from './catalogue/catalogue-signature'
import {
  argumentTypeSentence,
  localeSentence,
  patternSentence,
  timeZoneSentence,
  type FormulaSubject,
} from './formula-sentences'
import type { FormulaNode } from './formula-tree'

/** The locales a formula knows: the languages the engine translates its own screens into. */
export const FORMULA_LOCALES: ReadonlySet<string> = new Set([
  'de',
  'en',
  'es',
  'fr',
  'it',
  'nl',
  'pt',
])

/** The static type of each field of the table, by lower-cased name. */
export type FieldTypes = ReadonlyMap<string, ValueType>

/** What a field of `type` holds, as a formula reads it; `any` when it varies. */
export const valueTypeOfField = (type: string, resultType?: string | undefined): ValueType => {
  if (type === 'formula') return valueTypeOfResult(resultType)
  if (NUMBER_FIELDS.has(type)) return 'number'
  if (type === 'checkbox') return 'boolean'
  if (type === 'date') return 'date'
  if (DATETIME_FIELDS.has(type)) return 'datetime'
  if (LIST_FIELDS.has(type)) return 'list'
  return TEXT_FIELDS.has(type) ? 'text' : 'any'
}

const NUMBER_FIELDS = new Set([
  'integer',
  'decimal',
  'currency',
  'percentage',
  'rating',
  'duration',
  'autonumber',
  'progress',
])
const DATETIME_FIELDS = new Set(['datetime', 'created-at', 'updated-at'])
const LIST_FIELDS = new Set(['multi-select', 'multiple-attachments'])
const TEXT_FIELDS = new Set([
  'single-line-text',
  'long-text',
  'email',
  'url',
  'phone-number',
  'single-select',
  'status',
])

const valueTypeOfResult = (resultType: string | undefined): ValueType => {
  if (resultType === undefined) return 'any'
  if (['number', 'integer', 'decimal', 'currency', 'percentage'].includes(resultType))
    return 'number'
  if (resultType === 'boolean') return 'boolean'
  if (resultType === 'date') return 'date'
  if (resultType === 'datetime' || resultType === 'timestamp') return 'datetime'
  return resultType === 'string' || resultType === 'text' ? 'text' : 'any'
}

interface ArgumentScope {
  readonly subject: FormulaSubject
  readonly fieldTypes: FieldTypes
}

/** The type a reference holds whatever the row: a field's of a fixed type. */
const referenceType = (
  node: Extract<FormulaNode, { readonly kind: 'reference' }>,
  fieldTypes: FieldTypes
): ValueType => {
  // A text field may hold a number on a given row: only known per row, never refused.
  const type = node.form === 'bare' ? fieldTypes.get(node.name.toLowerCase()) : undefined
  return type === undefined || type === 'text' ? 'any' : type
}

/** The type a node holds whatever the row: a literal's, or a field's of a fixed type. */
const staticTypeOf = (node: FormulaNode, fieldTypes: FieldTypes): ValueType | 'numeric-text' => {
  if (node.kind === 'number') return 'number'
  if (node.kind === 'boolean') return 'boolean'
  if (node.kind === 'reference') return referenceType(node, fieldTypes)
  if (node.kind !== 'text') return 'any'
  return node.value.trim() !== '' && Number.isFinite(Number(node.value)) ? 'numeric-text' : 'text'
}

/** The overload whose first argument's type fits best: a list for a list entry, else the first. */
export const chooseOverload = (
  fitting: readonly CatalogueSignature[],
  args: readonly FormulaNode[],
  scope: ArgumentScope
): CatalogueSignature => {
  const [first] = args
  const firstType = first === undefined ? 'any' : staticTypeOf(first, scope.fieldTypes)
  const byType =
    firstType === 'list'
      ? fitting.find((entry) => entry.params[0] === 'list')
      : fitting.find((entry) => entry.params[0] !== 'list')
  return byType ?? (fitting[0] as CatalogueSignature)
}

/** How sentence S2b names a type a number argument cannot take. */
const FOUND_WORDS: Readonly<Partial<Record<ValueType, string>>> = {
  text: 'text',
  date: 'date',
  datetime: 'date',
  list: 'list',
}

const typeProblem = (
  signature: CatalogueSignature,
  args: readonly FormulaNode[],
  scope: ArgumentScope
): string | undefined => {
  const name = signature.name.toUpperCase()
  const mismatch = args
    .map((argument, index) => ({
      expected: parameterType(signature, index),
      found: staticTypeOf(argument, scope.fieldTypes),
    }))
    .find(
      ({ expected, found }) =>
        expected === 'number' &&
        found !== 'numeric-text' &&
        FOUND_WORDS[found as ValueType] !== undefined
    )
  return mismatch === undefined
    ? undefined
    : argumentTypeSentence(
        scope.subject,
        name,
        FOUND_WORDS[mismatch.found as ValueType] ?? 'value',
        'number'
      )
}

const literalAt = (args: readonly FormulaNode[], index: number | undefined): string | undefined => {
  const argument = index === undefined ? undefined : args[index]
  return argument?.kind === 'text' ? argument.value : undefined
}

/** The IANA time zones of the binary's own time zone data. */
const IANA_ZONES: ReadonlySet<string> = new Set([
  'UTC',
  ...(typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []),
])

/**
 * A table formula's pattern is run by the database's own engine, whose cost
 * Sovrium does not bound: beside the shared check, a quantified group that
 * holds a quantifier is refused here, as it is nowhere the linear matcher runs.
 */
const patternProblem = (
  signature: CatalogueSignature,
  args: readonly FormulaNode[],
  scope: ArgumentScope
): string | undefined =>
  (signature.patternArguments ?? []).some((index) => {
    const pattern = literalAt(args, index)
    return pattern !== undefined && (!isRunnablePattern(pattern) || hasNestedQuantifier(pattern))
  })
    ? patternSentence(scope.subject, signature.name.toUpperCase())
    : undefined

const localeProblem = (
  signature: CatalogueSignature,
  args: readonly FormulaNode[],
  scope: ArgumentScope
): string | undefined => {
  const locale = literalAt(args, signature.localeArgument)
  return locale === undefined || FORMULA_LOCALES.has(locale)
    ? undefined
    : localeSentence(scope.subject, locale)
}

const zoneProblem = (
  signature: CatalogueSignature,
  args: readonly FormulaNode[],
  scope: ArgumentScope
): string | undefined => {
  const zone = literalAt(args, signature.zoneArgument)
  return zone === undefined || IANA_ZONES.has(zone)
    ? undefined
    : timeZoneSentence(scope.subject, zone)
}

/** The first problem with a call's arguments, in the order S2b, S7, S8, S8b. */
export const callArgumentProblem = (
  signature: CatalogueSignature,
  node: Extract<FormulaNode, { readonly kind: 'call' }>,
  scope: ArgumentScope
): string | undefined =>
  typeProblem(signature, node.args, scope) ??
  patternProblem(signature, node.args, scope) ??
  localeProblem(signature, node.args, scope) ??
  zoneProblem(signature, node.args, scope)
