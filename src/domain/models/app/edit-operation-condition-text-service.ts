/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A condition a model wrote as words rather than as `{detail, is, value}`, read
 * only where each part has one reading: a value opening with a test ("before
 * today", "not Done", "empty"), and an `if` sent as text whose parts, joined by
 * "and", each name a detail of the kind of thing, a test and a value
 * (`Status != Done and Due on < today`). A part that does not resolve leaves the
 * whole unread, and "or" is never read: every condition must hold. These read
 * the model's call, never the person's sentence. Pure.
 */

import {
  kindOfType,
  optionValuesOf,
  resolveField,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import type { ConditionTest } from '@/domain/models/api/config'

/** One condition as the operations take it. */
export interface ConditionCall {
  readonly detail: string
  readonly is: ConditionTest
  readonly value?: string
}

/** The kinds whose values are in an order, so "before" and "after" mean something on them. */
const ORDERED_KINDS: ReadonlySet<string> = new Set([
  'date',
  'date-and-time',
  'number',
  'money',
  'percent',
])

/** Each test a value may open with, the first match taken; `ordered` tests read only on an ordered detail. */
const TESTS: ReadonlyArray<{
  readonly is: ConditionTest
  readonly pattern: RegExp
  readonly ordered?: boolean
}> = [
  { is: 'empty', pattern: /^(?:is\s+)?empty$/i },
  { is: 'filled', pattern: /^(?:is\s+)?filled$/i },
  { is: 'not-equal-to', pattern: /^(?:is\s+not\s+|not\s+|!=\s*|<>\s*)(.+)$/i },
  { is: 'before', pattern: /^(?:(?:is\s+)?before\s+|<\s*)(.+)$/i, ordered: true },
  { is: 'after', pattern: /^(?:(?:is\s+)?after\s+|>\s*)(.+)$/i, ordered: true },
  { is: 'equal-to', pattern: /^(?:is\s+|==?\s*)(.+)$/i },
]

/** A value with the quotes around it taken off: `'Done'` is Done. */
const unquoted = (value: string): string => {
  const trimmed = value.trim()
  const quoted = /^(["'\u2018\u2019\u201C\u201D])(.*)(["'\u2018\u2019\u201C\u201D])$/u.exec(trimmed)
  return (quoted?.[2] ?? trimmed).trim()
}

/** The option of `field` that `said` is, after an "is" or "=": "Not started" stays that option. */
const optionSaid = (field: FieldPart, said: string): string | undefined => {
  const value = unquoted(said.replace(/^(?:is\s+|==?\s*)/i, '')).toLowerCase()
  return optionValuesOf(field).find((option) => option.toLowerCase() === value)
}

/**
 * The test `said` opens with on `field`, and the value after it; `undefined`
 * when it opens with none. An option of the detail, as written, is that option.
 */
export const testAndValueOf = (
  field: FieldPart,
  said: string
): { readonly is: ConditionTest; readonly value?: string } | undefined => {
  const option = optionSaid(field, said)
  if (option !== undefined) return { is: 'equal-to', value: option }
  const ordered = ORDERED_KINDS.has(kindOfType(field.type) ?? '')
  const text = said.trim()
  return TESTS.flatMap(({ is, pattern, ordered: needsOrder }) => {
    if (needsOrder === true && !ordered) return []
    const match = pattern.exec(text)
    if (match === null) return []
    const value = match[1] === undefined ? undefined : unquoted(match[1])
    if (value === '') return []
    return [value === undefined ? { is } : { is, value }]
  })[0]
}

/** The symbols a test is written with, set apart so a detail's name ends before them. */
const SYMBOLS = /\s*(!=|<>|==|=|<|>)\s*/g

/** A part's rest opening with a test: a text condition always writes one. */
const OPENS_WITH_TEST = /^(?:is\b|not\b|before\b|after\b|empty$|filled$|!=|<>|=|<|>)/i

/** One part of a text condition: a detail of `entity`, the longest name first, its test and its value. */
const conditionOfPart = (entity: EntityPart, part: string): ConditionCall | undefined => {
  const words = part.replace(SYMBOLS, ' $1 ').trim().split(/\s+/)
  return (
    words
      .map((_, index) => words.length - 1 - index)
      // A name never holds a test's symbol: "Status !=" is no detail.
      .filter(
        (count) => count > 0 && words.slice(0, count).every((word) => /[\p{L}\p{N}]/u.test(word))
      )
      .flatMap((count) => {
        const field = resolveField(entity, words.slice(0, count).join(' '))
        const rest = words.slice(count).join(' ')
        const read =
          field === undefined || !OPENS_WITH_TEST.test(rest)
            ? undefined
            : testAndValueOf(field, rest)
        return field === undefined || read === undefined ? [] : [{ detail: field.display, ...read }]
      })[0]
  )
}

/** "or" between conditions, in English or in French: never read. */
const EITHER = /\s(?:or|ou)\s|\|\|/i

/** The joins between parts that all hold. */
const BOTH = /\s+(?:and|et)\s+|\s*&&\s*/i

/**
 * The conditions an `if` sent as text names, in the order written; `undefined`
 * when any part does not name a detail of `entity`, a test and a value, or the
 * text joins its parts with "or".
 */
export const conditionsOfText = (
  entity: EntityPart,
  text: string
): readonly ConditionCall[] | undefined => {
  if (EITHER.test(` ${text} `)) return undefined
  const parts = text.split(BOTH).map((part) => part.trim())
  if (parts.some((part) => part === '')) return undefined
  const read = parts.map((part) => conditionOfPart(entity, part))
  return read.every((condition) => condition !== undefined)
    ? (read as readonly ConditionCall[])
    : undefined
}
