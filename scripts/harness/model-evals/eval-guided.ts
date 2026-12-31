/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The person in the `builder` context: what the desktop builder does around
 * its model that changes what the person reads, played by a script.
 *
 * - **Choices** (DEC-1978, `assist-choices.ts`). An operation refusing a call
 *   with `choices` pauses the request on the builder's question; the model is
 *   not asked until the person answers. The scripted person taps the choice
 *   the scenario means ({@link tapFor}): the builder then makes that call
 *   itself, and the answer to the model's own call says what the person chose,
 *   the call made for it and what that call answered (DEC-2126: no call is
 *   written in the model's name), on a fresh step budget and reminder, as
 *   `resumeAssistTurn` does. When no choice is the one meant, the person
 *   answers with words, and their only words are the request: the model reads
 *   them as the answer to the call it made.
 * - **Nothing changed** (CLI-ASSIST-085, amended by DEC-1981 point 7). A
 *   request that changed nothing once an operation refused ends with the
 *   builder's own sentence BEFORE the model's words, which the builder held
 *   until the request ended; read from its record of changes, never from the
 *   model.
 *
 * The words are the product's, imported (`answerAfterTaps`,
 * `CHOICE_QUESTION_WORDS`, `NOTHING_CHANGED_WORDS`), save the answer to a
 * question in words, which `assist-session.ts` writes inline: it is pinned
 * here by {@link PERSON_SAYS_PREFIX} and a unit test that reads that file.
 */

import {
  CHOICE_QUESTION_WORDS,
  NOTHING_CHANGED_WORDS,
  answerAfterTaps,
} from '@/cli/commands/assist-choices'
import { isReadOnlyTool } from './eval-builder'
import { isReferenceCalls, type EvalScenario } from './eval-scenario'

/** One reading of a refused call, as the operation offers it. */
export interface OfferedChoice {
  readonly label: string
  readonly call: { readonly name: string; readonly args: Readonly<Record<string, unknown>> }
}

/** How a held call is answered when the person answers the question in words: `assist-session.ts`. */
export const PERSON_SAYS_PREFIX = 'Not made. The person says: '

/** The most questions the person answers in one request; past them they leave it on the question. */
export const PERSON_ANSWERS_MAX = 3

const asRecord = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

/** An operation's answer as an object, or `undefined` when it is not JSON. @total */
const answerOf = (text: string): Readonly<Record<string, unknown>> | undefined => {
  try {
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null ? asRecord(parsed) : undefined
  } catch {
    // effect-swallow: an answer that is not JSON is no operation's answer
    return undefined
  }
}

/** The choices a refusal offers, or none. */
export const choicesIn = (text: string): ReadonlyArray<OfferedChoice> => {
  const answer = answerOf(text)
  if (answer?.['status'] !== 'refused' || !Array.isArray(answer['choices'])) return []
  return answer['choices'].flatMap((raw: unknown) => {
    const choice = asRecord(raw)
    const call = asRecord(choice['call'])
    return typeof choice['label'] === 'string' && typeof call['name'] === 'string'
      ? [{ label: choice['label'], call: { name: call['name'], args: asRecord(call['args']) } }]
      : []
  })
}

/** Whether an operation answered `refused` (the builder's `toolsNotingRefusals`). */
export const isRefusal = (text: string): boolean => answerOf(text)?.['status'] === 'refused'

/** Whether a call changed the app, as the builder records a change (`answerResult`). */
export const madeAChange = (name: string, text: string): boolean => {
  const answer = answerOf(text)
  return (
    !isReadOnlyTool(name) &&
    answer?.['status'] === 'done' &&
    Array.isArray(answer['changed']) &&
    answer['changed'].length > 0
  )
}

const same = (a: unknown, b: unknown): boolean =>
  typeof a === 'string' && typeof b === 'string'
    ? a.trim().toLowerCase() === b.trim().toLowerCase()
    : a === b

/**
 * How many values a choice's arguments share with a reference call's, or
 * `undefined` when one differs: keys only one side has are not compared,
 * lists element by element.
 */
const agreement = (choice: unknown, reference: unknown): number | undefined => {
  if (Array.isArray(choice) && Array.isArray(reference)) {
    return choice.reduce<number | undefined>((sum, item, index) => {
      if (sum === undefined || index >= reference.length) return sum
      const part = agreement(item, reference[index])
      return part === undefined ? undefined : sum + part
    }, 0)
  }
  if (typeof choice === 'object' && choice !== null && typeof reference === 'object') {
    const theirs = asRecord(reference)
    return Object.entries(asRecord(choice)).reduce<number | undefined>((sum, [key, value]) => {
      if (sum === undefined || !(key in theirs)) return sum
      const part = agreement(value, theirs[key])
      return part === undefined ? undefined : sum + part
    }, 0)
  }
  return same(choice, reference) ? 1 : undefined
}

/**
 * The choice the scripted person taps: the one whose label matches the
 * scenario's `chooses`, when it says; otherwise the one whose call the
 * reference names (the same operation, no argument differing from the
 * reference's, the most agreeing). `undefined` when none is meant.
 */
export const tapFor = (
  scenario: Pick<EvalScenario, 'chooses' | 'reference'>,
  choices: ReadonlyArray<OfferedChoice>
): OfferedChoice | undefined => {
  if (scenario.chooses !== undefined) {
    // eslint-disable-next-line sovrium/no-dynamic-regexp -- the pattern is a scenario file's own literal, never input
    const meant = new RegExp(scenario.chooses, 'iu')
    return choices.find((choice) => meant.test(choice.label))
  }
  const { reference } = scenario
  if (!isReferenceCalls(reference)) return undefined
  const scored = choices.flatMap((choice) =>
    reference.calls
      .filter((call) => call.operation === choice.call.name)
      .flatMap((call) => {
        const score = agreement(choice.call.args, call.arguments)
        return score === undefined ? [] : [{ choice, score }]
      })
  )
  return scored.reduce<{ choice: OfferedChoice; score: number } | undefined>(
    (best, each) => (best === undefined || each.score > best.score ? each : best),
    undefined
  )?.choice
}

/** The scripted person of one scenario, in the window's language. */
export interface ScriptedPerson {
  /** The choice they tap among those offered, if any is the one they mean. */
  readonly tap: (choices: ReadonlyArray<OfferedChoice>) => OfferedChoice | undefined
  /** What they type when no choice is meant: their request again. */
  readonly words: string
  /** The builder's question over the choices: what they read when they leave it unanswered. */
  readonly question: string
  /** The builder's own sentence, said first, when a request changed nothing once an operation refused. */
  readonly nothingChanged: string
}

export const scriptedPerson = (
  scenario: Pick<EvalScenario, 'chooses' | 'reference' | 'request'>,
  locale: 'en' | 'fr'
): ScriptedPerson => ({
  tap: (choices) => tapFor(scenario, choices),
  words: scenario.request,
  question: CHOICE_QUESTION_WORDS[locale],
  nothingChanged: NOTHING_CHANGED_WORDS[locale],
})

/** A choice the scripted person tapped, and the call made for it. */
export interface MadeTap {
  readonly label: string
  readonly name: string
  readonly args: Readonly<Record<string, unknown>>
}

/** The held call's answer once the person tapped, in the builder's own words, `content` ending it. */
export const answerOfTaps = (taps: ReadonlyArray<MadeTap>, content: string): string =>
  answerAfterTaps(
    taps.map(({ label, name, args }) => ({ label, call: { id: 'held', name, arguments: args } })),
    'held',
    content
  )

/** The held call's answer once the person answered in words. */
export const saidWords = (words: string): string => `${PERSON_SAYS_PREFIX}${words}`

/**
 * What the person reads at the end when the builder adds its sentence: the
 * sentence FIRST, then the model's words it held (DEC-1981 point 7,
 * CLI-ASSIST-085 amended), so a false claim never reads before it.
 */
export const withNothingChanged = (finalText: string, sentence: string): string =>
  finalText.trim().length === 0 ? sentence : `${sentence}\n\n${finalText.trim()}`
