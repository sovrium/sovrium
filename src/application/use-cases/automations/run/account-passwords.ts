/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The passwords a run opens accounts with, hidden wherever the run carries them.
 *
 * The step that opens the account runs with the real password, and so does a
 * later one that sends it on. What the run RECORDS reads `***`: in the step that
 * made the password up, the one that used it, those that passed it on, an
 * error, and the data that started the run.
 *
 * A password is known two ways: by the place the configuration takes it from
 * (`account-password-sources.ts`), and by the account a step, a script or an
 * agent opened with it, which the run's ledger notes. It is then hidden by its
 * VALUE: every text equal to it, and, from eight characters on, wherever a
 * longer text quotes it ({@link maskPasswords}).
 *
 * Steps never store it. A run that waits keeps it in its cursor
 * (`replaced-in-record.ts`), and the data that started a run keeps it until the
 * run completes, or once it failed, for a replay. Readers are shown `***` all
 * the while, and for the runs an earlier version recorded whole.
 */

import { mapStringsDeep } from '@/domain/kernel/config-parsing/map-strings-deep'
import { isPlainObject, isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { agentActionKey } from '@/domain/models/app/agents/agent-turn-service'
import { holdsUnkeptValue } from '@/domain/models/app/automations/replaced-values-service'
import { buildAutomationContext, lookupPath, type TriggerData } from '../resolve-trigger-data'
import { mayCarryPasswords, passwordPropsOf, passwordSourcesOf } from './account-password-sources'
import { CHOSEN_SECRET_NAMES, chosenSecretProps, SECRET_MASK } from './secret-props'
import { maskValues, type WriteOnlyInheritance } from './write-only-values'
import type { PasswordSources } from '@/application/ports/services/run-history-judge'
import type { App } from '@/domain/models/app'

type Outputs = Readonly<Record<string, unknown>>

/** The passwords a run carries. */
export type HeldPasswords = ReadonlySet<string>

/** Why a step that needs a password the run cannot read fails. */
export const PASSWORD_NOT_KEPT =
  'the password is not kept in the history: start the automation again'

/**
 * Whether `value` is the three stars a step reads in place of a value it may
 * not read. A password that merely contains them is a password.
 */
export const isMaskedPassword = (value: unknown): boolean => value === SECRET_MASK

/** The shortest password hidden inside a longer text; a shorter one is hidden alone. */
const QUOTED_LENGTH = 8

/**
 * Whether a password reads as a word: fewer than sixteen characters, all of one
 * kind (letters of one case, of the other, digits, anything else). It is hidden
 * in a text where it stands as a word of its own, never inside a longer one.
 */
const isPlainWord = (password: string): boolean =>
  password.length < 16 &&
  [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter((kind) => kind.test(password)).length < 2

/** How deep a run's data is read for a name. */
const MAX_DEPTH = 12

/** The texts `value` holds under one of `names`, at any depth. */
export const textsUnder = (
  value: unknown,
  names: ReadonlySet<string>,
  depth = 0
): readonly string[] => {
  if (depth > MAX_DEPTH) return []
  if (Array.isArray(value)) return value.flatMap((item) => textsUnder(item, names, depth + 1))
  if (!isRecord(value)) return []
  return Object.entries(value).flatMap(([key, held]) =>
    typeof held === 'string' ? (names.has(key) ? [held] : []) : textsUnder(held, names, depth + 1)
  )
}

const lastOf = (path: string): string => path.slice(path.lastIndexOf('.') + 1)

/** The step a path reads the output of, and the key under it; none for another root. */
const stepReadOf = (path: string, outputs: Outputs) => {
  const segments = path.split('.')
  const [step, ...rest] = segments[0] === 'steps' ? segments.slice(1) : segments
  if (step === undefined || !Object.hasOwn(outputs, step)) return undefined
  // `{{choose.result.password}}` and `{{choose.password}}` read one value.
  return { step, key: (rest[0] === 'result' ? rest.slice(1) : rest).join('.') }
}

/** What stands at `path` in a run: a loop's item is read by its name, wherever it came from. */
const textsAt = (path: string, triggerData: unknown, outputs: Outputs): readonly unknown[] => {
  const root = path.slice(0, path.indexOf('.'))
  if (root === 'trigger') {
    return isRecord(triggerData)
      ? [lookupPath(buildAutomationContext(triggerData as TriggerData), path)]
      : []
  }
  const read = stepReadOf(path, outputs)
  if (read !== undefined) {
    const output = outputs[read.step]
    return isRecord(output) ? [lookupPath(output, read.key)] : []
  }
  return root === 'steps' || root.startsWith('$')
    ? []
    : textsUnder([triggerData, outputs], new Set([lastOf(path)]))
}

/** The passwords among `values`: neither an empty text, nor what stands for one not kept. */
export const heldPasswords = (values: readonly unknown[]): HeldPasswords =>
  new Set(
    values.filter(
      (value): value is string =>
        typeof value === 'string' &&
        value !== '' &&
        !isMaskedPassword(value) &&
        !holdsUnkeptValue(value)
    )
  )

/** The passwords a call an agent makes opens accounts with: `action` is its tool, `args` what it wrote. */
export const passwordsOfCall = (
  action: string,
  args: Readonly<Record<string, unknown>>
): HeldPasswords =>
  heldPasswords(chosenSecretProps(agentActionKey(action)).map((prop) => args[prop]))

/**
 * The passwords a run under way carries: those its configuration takes from
 * what started it and from what its steps answered so far (`outputs`), and
 * those accounts were opened with, in it or in a run it called (`ledger`).
 */
export const passwordsOfRun = (
  app: App,
  run: {
    readonly automationName: string
    readonly triggerData: unknown
    readonly outputs: Outputs
    readonly ledger?: Partial<Pick<WriteOnlyInheritance, 'called'>> | undefined
  }
): HeldPasswords => {
  const sources = passwordSourcesOf(app, run.automationName)
  return heldPasswords([
    ...sources.paths.flatMap((path) => textsAt(path, run.triggerData, run.outputs)),
    ...(run.ledger?.called?.passwords() ?? []),
  ])
}

/** A step as a run keeps it: its own row, or one a path or a loop ran, inside its container's. */
export interface KeptStep {
  readonly name: string
  readonly input?: unknown
  readonly output?: unknown
  readonly error?: unknown
  readonly logs?: unknown
  readonly nested?: unknown
}

const isKeptStep = (step: unknown): step is KeptStep =>
  isRecord(step) && typeof step['name'] === 'string'

/** The steps `nested` holds, its paths' and its items', at every depth. */
const stepsWithin = (nested: unknown): readonly KeptStep[] => {
  if (!isRecord(nested)) return []
  const groups = [nested['paths'], nested['iterations']].flatMap((held) =>
    Array.isArray(held) ? (held as readonly unknown[]) : []
  )
  return groups.flatMap((group) => {
    const steps = isRecord(group) && Array.isArray(group['steps']) ? group['steps'] : []
    return (steps as readonly unknown[]).flatMap((step) =>
      isKeptStep(step) ? [step, ...stepsWithin(step)] : []
    )
  })
}

/** `steps` and every step they ran inside them. */
export const keptStepsOf = (steps: readonly KeptStep[]): readonly KeptStep[] =>
  steps.flatMap((step) => [step, ...stepsWithin(step.nested)])

/**
 * The passwords a RECORDED run still shows, by the `sources` its configurations
 * name: those it was started with, and those the steps of an earlier version
 * kept, in the props of the step that opened the account or in what the one that
 * made the password up answered. A run whose automation no configuration
 * declares is read by the argument's name.
 */
export const passwordsOfRecordedRun = (
  sources: PasswordSources,
  run: {
    readonly triggerData: unknown
    readonly steps: readonly KeptStep[]
    /** Those its row lists: an account was opened with each, whoever opened it. */
    readonly sentPasswords?: readonly string[] | undefined
  }
): HeldPasswords => {
  const listed = run.sentPasswords ?? []
  if (!mayCarryPasswords(sources)) return heldPasswords(listed)
  const steps = keptStepsOf(run.steps)
  const outputs = Object.fromEntries(steps.map((step) => [step.name, step.output]))
  return heldPasswords([
    ...listed,
    ...sources.paths.flatMap((path) => textsAt(path, run.triggerData, outputs)),
    ...steps.flatMap(({ name, input }) =>
      isRecord(input) ? passwordPropsOf(sources, name).map((prop) => input[prop]) : []
    ),
    ...(sources.known ? [] : textsUnder(run.triggerData, CHOSEN_SECRET_NAMES)),
  ])
}

/** `value` with every text, or number, equal to a password masked. */
const maskEqual = (value: unknown, held: HeldPasswords): unknown => {
  if (typeof value === 'string') return held.has(value) ? SECRET_MASK : value
  if (typeof value === 'number') {
    const digits = String(value)
    return digits.length >= QUOTED_LENGTH && held.has(digits) ? SECRET_MASK : value
  }
  if (Array.isArray(value)) return value.map((item) => maskEqual(item, held))
  if (!isPlainObject(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [key, maskEqual(inner, held)])
  )
}

/** The passwords of `held` hidden inside a longer text too. */
export const quotedPasswords = (held: HeldPasswords): readonly string[] =>
  [...held].filter((password) => password.length >= QUOTED_LENGTH)

/** A pattern, for the `u` flag, matching any of `texts` as it is spelled, the longest first. */
export const anyOf = (texts: readonly string[]): string => {
  const alternatives = texts
    .toSorted((a, b) => b.length - a.length)
    .map((text) => text.replace(/[$()*+./?[\\\]^{|}]/g, '\\$&'))
  return `(?:${alternatives.join('|')})`
}

/** `value` with each of `words` masked where it stands as a word of its own. */
const maskWords = (value: unknown, words: readonly string[]): unknown => {
  if (words.length === 0) return value
  const standing = new RegExp(`(?<![\\p{L}\\p{N}])${anyOf(words)}(?![\\p{L}\\p{N}])`, 'gu')
  return mapStringsDeep(value, (text) => text.replace(standing, SECRET_MASK))
}

/**
 * `value`, something a run records or shows, with the passwords it carries
 * masked: any text equal to one, a password of eight characters or more
 * wherever a text quotes it, and one that reads as a plain word where it stands
 * as a word of its own.
 */
export const maskPasswords = <T>(value: T, held: HeldPasswords): T => {
  if (held.size === 0) return value
  const quoted = quotedPasswords(held)
  const words = quoted.filter(isPlainWord)
  const anywhere = quoted.filter((password) => !isPlainWord(password))
  return maskWords(maskValues(maskEqual(value, held), anywhere), words) as T
}
