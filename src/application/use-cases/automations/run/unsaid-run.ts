/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the readers of a recorded run are shown `***` for.
 *
 * Always the passwords it carried. And, for a run that may have opened an account
 * with a password nothing names, until it says which value that was, every text
 * and number that started it, but an email address said to be one, wherever the
 * run shows it. A run says it on its own row (`run-word.ts`). One an earlier
 * version recorded says nothing: the configurations of the app do
 * (`run-judge.ts`), and what a script, an agent or a called automation answered
 * in it is hidden too, since the password may have been made up there.
 *
 * Nothing says it of a run whose row does not hold what started it, when one of its
 * automation may have opened an account: every text of it is hidden (`keeps`). And a
 * run another run started hides what that one hides (`tells`, `started-run.ts`).
 */

import { mapStringsDeep } from '@/domain/kernel/config-parsing/map-strings-deep'
import { isPlainObject, isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { CONFIDENTIAL_WITHHELD_NOTE } from '@/domain/models/app/automations/confidential-run-service'
import { holdsStartingData } from '@/domain/models/app/automations/stored-trigger-body-service'
import {
  answeredTextsOf,
  shownAddressesOf,
  startingTextsOf,
  textsOf,
  withAnswerHidden,
  withStartingDataHidden,
  withStartingTextsHidden,
  withTextsHidden,
  type StartingPlaces,
} from '@/domain/models/app/automations/unsaid-starting-data-service'
import { mayCarryPasswords } from './account-password-sources'
import {
  anyOf,
  heldPasswords,
  keptStepsOf,
  maskPasswords,
  passwordsOfRecordedRun,
  quotedPasswords,
  type HeldPasswords,
  type KeptStep,
} from './account-passwords'
import { withHanded } from './handed-by-run'
import type { PastRuns, RunJudge } from '@/application/ports/services/run-history-judge'
import type { RunWord } from '@/domain/models/app/automations/run-withheld-values-service'

/** What a run hides from its readers. */
export interface RunMask {
  /** The passwords it carried, as far as its row and its configurations tell. */
  readonly passwords: HeldPasswords
  /** What it hides everywhere it is read: its passwords, and what stands for them while unsaid. */
  readonly hidden: HeldPasswords
  /** How the data that started it is shown while it has not said its password; none once it has. */
  readonly unsaid?: {
    readonly places: StartingPlaces
    /** The passwords an account is known to have been opened with. */
    readonly taken: HeldPasswords
    /** The email addresses it shows wherever they stand. */
    readonly addresses: ReadonlySet<string>
  }
  /** The steps whose answer is hidden whole; `undefined` when none is. */
  readonly answers?: Pick<PastRuns, 'answering' | 'declared' | 'unknown'>
  /** The only texts it shows: set when its row does not hold what started it, which nothing judges. */
  readonly keeps?: ReadonlySet<string>
  /** What the run that started it hides, in what it was handed and wherever it says it again. */
  readonly tells?: RunMask
  /** The only texts it shows of what it was handed: set when nothing judges the others. */
  readonly handed?: ReadonlySet<string>
}

/** A recorded run, as far as what it hides is read from it. */
export interface JudgedRun {
  readonly automationName: string
  readonly triggerData: unknown
  readonly word: RunWord
  /** When it started, in epoch milliseconds, when its row says. */
  readonly ranAt: number | undefined
  readonly sentPasswords?: readonly string[] | undefined
  /** The error on its row, or the one it is about to store there. */
  readonly error?: unknown
}

/** What a run that has not said its password was started with, and carried. */
interface UnsaidRun {
  readonly passwords: HeldPasswords
  readonly triggerData: unknown
  readonly sentPasswords?: readonly string[] | undefined
}

/** What a run that carried `passwords` hides once it said them, or when it has none to say. */
export const saidMask = (passwords: HeldPasswords): RunMask => ({ passwords, hidden: passwords })

const unsaidOf = (run: UnsaidRun, places: StartingPlaces) => ({
  places,
  taken: heldPasswords(run.sentPasswords ?? []),
  addresses: new Set(
    [...shownAddressesOf(run.triggerData, places)].filter((shown) => !run.passwords.has(shown))
  ),
})

/**
 * What a run of this version hides until it says its passwords. A short value is
 * left where a step answers it: it is as likely a word of the step's own.
 */
const unsaidMask = (run: UnsaidRun, places: StartingPlaces): RunMask => ({
  passwords: run.passwords,
  hidden: new Set([
    ...run.passwords,
    ...quotedPasswords(heldPasswords(startingTextsOf(run.triggerData, places))),
  ]),
  unsaid: unsaidOf(run, places),
})

/** Whether `answers` hides what the step `name` answered: one no configuration names may be a script. */
const hidesAnswerOf = (answers: RunMask['answers'], name: unknown): boolean =>
  answers !== undefined &&
  (answers.unknown || answers.answering.has(String(name)) || !answers.declared.has(String(name)))

/** Whether the error the step `name` ended on is one it wrote itself: the engine writes the others. */
const wroteItsError = (answers: RunMask['answers'], name: unknown): boolean =>
  answers?.answering.has(String(name)) === true

/** What a run an earlier version recorded, and `past` holds concerned, hides. */
export const pastMask = (
  run: UnsaidRun & { readonly steps: readonly KeptStep[] },
  past: PastRuns
): RunMask => {
  const unsaid = unsaidOf(run, past.places)
  const answered = keptStepsOf(run.steps)
    .filter(({ name }) => hidesAnswerOf(past, name))
    .flatMap(({ name, output, logs, error }) => [
      ...answeredTextsOf(output, unsaid.addresses),
      ...textsOf([logs, wroteItsError(past, name) ? error : undefined]),
    ])
    .filter((text) => !unsaid.addresses.has(text))
  return {
    passwords: run.passwords,
    hidden: new Set([
      ...run.passwords,
      ...heldPasswords([...startingTextsOf(run.triggerData, past.places), ...answered]),
    ]),
    unsaid,
    answers: past,
  }
}

/**
 * Whether the passwords of a run are followed by no configuration: as its row
 * says, or, for one an earlier version recorded, as the configurations do.
 */
export const isUnfollowed = (
  judge: RunJudge,
  { automationName, word, ranAt }: Pick<JudgedRun, 'automationName' | 'word' | 'ranAt'>
): boolean =>
  word.follows === undefined ? judge.pastRunsOf(automationName, ranAt).concerned : !word.follows

/** Whether a run may have opened an account, or handed a password on: it did not when all say no. */
export const mayHoldPassword = (
  judge: RunJudge,
  { automationName, ranAt }: Pick<JudgedRun, 'automationName' | 'ranAt'>
): boolean =>
  mayCarryPasswords(judge.sourcesOf(automationName)) ||
  judge.pastRunsOf(automationName, ranAt).concerned

/** Whether nothing judges the texts of a run: its row does not hold the data they came from. */
export const isUnjudged = (judge: RunJudge, run: JudgedRun): boolean =>
  !holdsStartingData(run.triggerData) && mayHoldPassword(judge, run)

/**
 * The texts a run nothing judges still shows: what a confidential run says in place of its
 * error, and the error of a run of this version whose trigger keeps no starting data, which
 * was stored with all it hides hidden (`ending-run.ts`).
 */
export const keptBy = ({ triggerData, word, error }: JudgedRun): ReadonlySet<string> =>
  new Set([
    CONFIDENTIAL_WITHHELD_NOTE,
    ...(!isRecord(triggerData) && word.follows !== undefined && typeof error === 'string'
      ? [error]
      : []),
  ])

/** What a recorded run hides, whatever version recorded it. */
export const maskOfRun = (judge: RunJudge, run: JudgedRun, steps: readonly KeptStep[]): RunMask => {
  const { automationName, triggerData, word, ranAt, sentPasswords } = run
  const sources = judge.sourcesOf(automationName)
  const passwords = passwordsOfRecordedRun(sources, { triggerData, sentPasswords, steps })
  if (isUnjudged(judge, run)) return { ...saidMask(passwords), keeps: keptBy(run) }
  if (word.said === true || !isUnfollowed(judge, run)) return saidMask(passwords)
  const unsaid = { passwords, triggerData, sentPasswords }
  return word.follows === false
    ? unsaidMask(unsaid, judge.placesOf(automationName))
    : pastMask({ ...unsaid, steps }, judge.pastRunsOf(automationName, ranAt))
}

export const hidesNothing = (mask: RunMask): boolean =>
  mask.hidden.size === 0 &&
  [mask.unsaid, mask.keeps, mask.tells, mask.handed].every((one) => one === undefined)

/**
 * The data that started a run, as its readers are shown it. While the run has
 * not said its password, an address is shown by its name and its place alone:
 * one that happens to be a password under another name too reads the same, so
 * that nobody learns it is.
 */
const maskOwnStartingData = <T>(triggerData: T, mask: RunMask): T =>
  mask.unsaid === undefined
    ? maskPasswords(triggerData, mask.passwords)
    : (withStartingTextsHidden(
        maskPasswords(triggerData, mask.unsaid.taken),
        mask.unsaid.places
      ) as T)

/** {@link maskOwnStartingData}, and what another run handed it as that one reads. */
export const maskStartingData = <T>(triggerData: T, mask: RunMask): T => {
  if (mask.keeps !== undefined) return withStartingDataHidden(triggerData) as T
  return maskOwnStartingData(maskHanded(triggerData, mask), mask)
}

/** What the run that started one handed it, as that run reads; the rest as it is. */
export const maskHanded = <T>(triggerData: T, { tells, handed }: RunMask): T =>
  tells === undefined && handed === undefined
    ? triggerData
    : withHanded(triggerData, (value) => {
        const shown = handed === undefined ? value : withTextsHidden(value, handed)
        return tells === undefined ? shown : maskShown(shown, tells)
      })

/** A part of an address, a company's name for one, that is hidden everywhere but in the address. */
const isWithin = (addresses: readonly string[], text: string): boolean =>
  !/^\d+$/.test(text) && addresses.some((address) => address.includes(text))

/** `text` with `hidden` masked around each of `addresses`, which it goes on showing. */
const maskAround = (text: string, addresses: readonly string[], hidden: HeldPasswords): string => {
  const standing = new RegExp(
    `((?<![\\p{L}\\p{N}._%+-])${anyOf(addresses)}(?![\\p{L}\\p{N}-]))`,
    'gu'
  )
  return text
    .split(standing)
    .map((part, at) => (at % 2 === 1 ? part : maskPasswords(part, hidden)))
    .join('')
}

/**
 * Anything else a run shows, an error for one: its sentence stays, and an
 * address the starting data shows reads the same.
 */
const maskOwn = <T>(value: T, mask: RunMask): T => {
  const addresses = [...(mask.unsaid?.addresses ?? [])]
  const within = [...mask.hidden].filter(
    (text) => !mask.passwords.has(text) && isWithin(addresses, text)
  )
  if (within.length === 0) return maskPasswords(value, mask.hidden)
  const inside = new Set(within)
  const others = new Set([...mask.hidden].filter((text) => !inside.has(text)))
  return mapStringsDeep(maskPasswords(value, others), (text) =>
    maskAround(text, addresses, inside)
  ) as T
}

/** {@link maskOwn}, and what the run that started it hides, back to the first of them. */
export const maskShown = <T>(value: T, mask: RunMask): T => {
  if (mask.keeps !== undefined) return withTextsHidden(value, mask.keeps) as T
  const own = maskOwn(value, mask)
  return mask.tells === undefined ? own : maskShown(own, mask.tells)
}

/** A part of what a step recorded: its answer, the lines it logged, the error it ended on, the rest. */
export type StepPart = 'answer' | 'logs' | 'error' | 'other'

/** What a script, an agent or a called automation answered: an address said to be one is shown. */
export const maskAnswer = <T>(value: T, mask: RunMask): T =>
  withAnswerHidden(maskShown(value, mask), mask.unsaid?.addresses ?? new Set()) as T

/** The lines a step logged, each with its level and nothing else. */
const maskLogs = (logs: unknown): unknown => {
  const masked = withTextsHidden(logs)
  return Array.isArray(logs) && Array.isArray(masked)
    ? masked.map((line: unknown, at) => {
        const was: unknown = logs[at]
        return isPlainObject(line) && isPlainObject(was) && 'level' in was
          ? { ...line, level: was['level'] }
          : line
      })
    : masked
}

/**
 * One part of the step `name`, as its readers are shown it. The error of a step
 * nothing is known of keeps its sentence: the engine writes most of them.
 */
export const maskStepPart = <T>(name: unknown, part: StepPart, value: T, mask: RunMask): T => {
  if (mask.keeps !== undefined) {
    return part === 'logs' ? (maskLogs(value) as T) : maskShown(value, mask)
  }
  if (part === 'error') {
    return wroteItsError(mask.answers, name)
      ? (withTextsHidden(value) as T)
      : maskShown(value, mask)
  }
  if (part === 'other' || !hidesAnswerOf(mask.answers, name)) return maskShown(value, mask)
  return part === 'logs' ? (maskLogs(value) as T) : maskAnswer(value, mask)
}

const NESTED_PARTS: Readonly<Record<string, StepPart>> = {
  output: 'answer',
  logs: 'logs',
  error: 'error',
  clientError: 'error',
}

const hiddenStep = (step: unknown, mask: RunMask): unknown => {
  if (!isPlainObject(step)) return step
  const shown = Object.entries(step).map(([key, value]) => {
    const part = NESTED_PARTS[key]
    return [key, part === undefined ? value : maskStepPart(step['name'], part, value, mask)]
  })
  return withNestedAnswersHidden(step['name'], Object.fromEntries(shown), mask)
}

/** The paths, or the items, of a path or a loop, each step in them as {@link hiddenStep}. */
const hiddenGroups = (groups: unknown, mask: RunMask): unknown =>
  Array.isArray(groups)
    ? groups.map((group: unknown) =>
        isRecord(group) && Array.isArray(group['steps'])
          ? { ...group, steps: group['steps'].map((step: unknown) => hiddenStep(step, mask)) }
          : group
      )
    : groups

/**
 * What the step `name` ran inside it, or what its attempts show (`nested`), already
 * masked as any text is, with what each step {@link RunMask.answers} names answered
 * hidden whole.
 */
export const withNestedAnswersHidden = (name: unknown, nested: unknown, mask: RunMask): unknown => {
  if (mask.answers === undefined || !isPlainObject(nested)) return nested
  return Object.fromEntries(
    Object.entries(nested).map(([key, held]) => {
      if (key === 'attemptClientErrors') return [key, maskStepPart(name, 'error', held, mask)]
      return [key, key === 'paths' || key === 'iterations' ? hiddenGroups(held, mask) : held]
    })
  )
}
