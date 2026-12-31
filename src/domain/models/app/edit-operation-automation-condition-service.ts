/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The conditions of an automation: which ones it can read, and how they are
 * written on the record that starts it or on the records it acts on; and the
 * value it sets a detail to. Pure.
 */

import { canonicalJson } from '@/domain/kernel/format/canonical-json'
import { comparisonsOf, type ResolvedCondition } from './edit-operation-condition-filter-service'
import {
  choicesGiven,
  isPerson,
  readingOf,
  valueSaid,
  type DetailReading,
  type ReadValue,
} from './edit-operation-detail-value-service'
import {
  detailWords,
  exampleHeld,
  filledWithoutAnyone,
  heldValue,
  type SaidValue,
} from './edit-operation-held-value-service'
import { listWords, refuse, type EditPlan } from './edit-operation-plan-service'
import { toRecordsApiOperator } from './pages/data-filter-api-service'
import type { FieldPart } from './edit-operation-app-parts-service'
import type { SaidDays } from './edit-operation-day-words-service'

type Step = Readonly<Record<string, unknown>>

/** A value as a template reads it: "today" is today's date. */
const templated = <V>(value: V): V | string => (value === 'today' ? '{{today}}' : value)

/**
 * The conditions as an automation is written with them, each on what `fieldOf`
 * names its detail by.
 */
export const automationConditionsOf = (
  conditions: readonly ResolvedCondition[],
  fieldOf: (field: FieldPart) => string
): readonly Step[] =>
  conditions.flatMap((condition) =>
    comparisonsOf(condition).map(({ operator, value }) => ({
      field: fieldOf(condition.field),
      operator: toRecordsApiOperator(operator),
      ...(value === undefined ? {} : { value }),
    }))
  )

/**
 * What the condition of a record trigger names a detail by: its stored name,
 * which reads the value the record holds, a number as a number. The choices of
 * a detail taking several are a list there, equal to no choice, so that one is
 * named by the reference that reads them as text: one choice is that choice.
 */
export const namedInTrigger = ({ name, type, given }: FieldPart): string =>
  (given.type ?? type) === 'multi-select' ? `{{trigger.data.record.${name}}}` : name

/** An automation as it reads, a condition written by a reference the same as one by a stored name. */
export const canonicalAutomation = (automation: unknown): string =>
  canonicalJson(automation).replaceAll(
    /"field":"\{\{\s*trigger\.data\.record\.(\w+)\s*\}\}"/g,
    '"field":"$1"'
  )

/**
 * The conditions an automation can read, or the refusal of the one on a
 * person: it runs by itself, so nobody is signed in to be "me".
 */
export const readableConditions = (
  conditions: readonly ResolvedCondition[]
): readonly ResolvedCondition[] | EditPlan => {
  const unread = conditions.find(({ field, value }) => value !== undefined && isPerson(field))
  if (unread === undefined) return conditions
  return refuse(
    'invalid-arguments',
    `An automation runs by itself, so nobody is "me" in it: test only whether ${unread.field.display} is "empty" or "filled", or use add_page or add_summary to show each person their own. Nothing was changed.`
  )
}

/** Whether an automation can set a date to these days: today, or one day as written. */
const isSetDay = ({ words, first, isOne }: SaidDays): boolean =>
  isOne && (words === 'today' || first === words)

/** A value an automation sets, as it is written and as it is said back. */
interface ValueToSet {
  readonly written: SaidValue | readonly SaidValue[]
  readonly words: string
}

/** The readings no words fit: who or what they lead to is not known by its name. */
const NEVER_SAID: ReadonlySet<DetailReading> = new Set(['person', 'link', 'other'])

/** The number or the code a linked record is kept under. */
const RECORD_KEY = /^(?:\d+|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i

/** `said` as `field` holds it, or `undefined` when it cannot. */
const settable = (field: FieldPart, said: string): SaidValue | undefined => {
  if (exampleHeld(field) !== undefined && !isPerson(field)) return heldValue(field, said)
  const reading = readingOf(field)
  if (reading === 'link' && RECORD_KEY.test(said.trim())) return said.trim()
  return NEVER_SAID.has(reading) ? undefined : heldValue(field, said)
}

/** `value` as it is said back. */
const wordsOf = (value: SaidValue): string =>
  typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value)

/** The refusal of a value `field` cannot hold: its choices, or one it would take. */
const cannotSet = (field: FieldPart, said: string): EditPlan => {
  const choices = choicesGiven(field)
  if (choices.length > 0)
    return refuse(
      'invalid-arguments',
      `"${said}" is not a choice of ${field.display}: its choices are ${listWords(choices)}. Nothing was changed.`,
      choices
    )
  const words = detailWords(field)
  const held = isPerson(field) ? undefined : exampleHeld(field)
  const holds =
    held === undefined || 'days' in held ? '' : `. It holds a value such as ${wordsOf(held.value)}`
  const why = words === undefined ? '' : `: it is ${words}${holds}`
  return refuse(
    'invalid-arguments',
    `An automation cannot set ${field.display} to "${said}"${why}. Nothing was changed.`
  )
}

/** Whether `field` is a day or a moment. */
const isDated = (field: FieldPart): boolean =>
  readingOf(field) === 'date' || readingOf(field) === 'moment'

/** Why nothing said is written in `field`: nobody writes it, or a day that is none. */
const neverSet = (field: FieldPart, read: ReadValue | undefined): EditPlan | undefined => {
  const why = filledWithoutAnyone(field)
  if (why !== undefined)
    return refuse(
      'invalid-arguments',
      `${field.display} is ${why}, so an automation cannot set it. Nothing was changed.`
    )
  const isReadable = read !== undefined && (read.days === undefined || isSetDay(read.days))
  return isDated(field) && !isReadable
    ? refuse(
        'invalid-arguments',
        `An automation sets ${field.display} to "today" or to a date as 2026-01-31, and to no other day. Nothing was changed.`
      )
    : undefined
}

/**
 * What an automation writes in `field` for the value said. A date is set to
 * today or to a day as written: any other day would be stored as its words. A
 * value in braces is not judged: what it holds is known only when it runs.
 */
export const valueToSet = (field: FieldPart, said: string): ValueToSet | EditPlan => {
  const read = valueSaid(field, said)
  const never = neverSet(field, read)
  if (never !== undefined) return never
  if (isDated(field) || said.includes('{')) {
    const value = read?.value ?? said
    return { written: templated(value), words: wordsOf(value) }
  }
  const value = settable(field, said)
  if (value === undefined) return cannotSet(field, said)
  // A detail taking several choices holds a list, of this one alone.
  return {
    written: field.type === 'multi-select' ? [value] : templated(value),
    words: wordsOf(value),
  }
}
