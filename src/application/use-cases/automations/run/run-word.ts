/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a run says, on its own row, of the passwords of the accounts it may open.
 *
 * At its start, whether its configuration follows each of them back to the data
 * that started it (`unfollowed-accounts.ts`). When it does not, the run learns
 * the password as an account action takes it. It says so at its end, provided
 * one was taken and no step that can open an account failed, nor was left out by
 * a failure: a value such a step was to open an account with is known to nobody.
 *
 * The word lives beside the values the row withholds (`run-withheld-values-service.ts`).
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { wordOf, type RunWord } from '@/domain/models/app/automations/run-withheld-values-service'
import { hasRunEnded } from '@/domain/models/app/automations/trigger/trigger-history-service'
import { heldPasswords, textsUnder, type HeldPasswords } from './account-passwords'
import { accountStepsOf, opensUnfollowedAccounts, type AccountSteps } from './unfollowed-accounts'
import type { EngineRunStatus } from './run-status'
import type { ExecutedStep } from './types'
import type { CalledWriteOnlyValues, WriteOnlyInheritance } from './write-only-values'
import type { App } from '@/domain/models/app'

/** What a configuration says of the accounts one of its automations opens. */
interface Opening {
  readonly follows: boolean
  readonly steps: AccountSteps
}

/** Read once per automation and configuration: every run of it asks, at its start and its end. */
const openings = new WeakMap<App, ReadonlyMap<string, Opening>>()

const openingOf = (app: App, name: string): Opening => {
  const read = openings.get(app)
  const known = read?.get(name)
  if (known !== undefined) return known
  const opening = {
    follows: !opensUnfollowedAccounts(app, name),
    steps: accountStepsOf(app, name),
  }
  // eslint-disable-next-line functional/no-expression-statements -- memoization of a pure function over an immutable input is referentially transparent
  openings.set(app, new Map([...(read ?? []), [name, opening]]))
  return opening
}

type Holding = Partial<Pick<WriteOnlyInheritance, 'called' | 'before'>> | undefined

/**
 * Whether the configuration follows the passwords of a run. A run once found not
 * to be followed stays so, whatever its configuration says when it goes on; one
 * an earlier version started says nothing, and its readers judge it.
 */
const followsOf = (app: App, name: string, before: RunWord | undefined): boolean | undefined => {
  if (before !== undefined && before.follows !== true) return before.follows
  return openingOf(app, name).follows
}

/** What a run of the automation `name` says as its row is first written. */
export const wordAtStart = (app: App, name: string, holding: Holding): RunWord =>
  wordOf({ ...holding?.before, follows: followsOf(app, name, holding?.before) })

/** Every step `step` ran inside it, itself first. */
const withNested = (step: ExecutedStep): readonly ExecutedStep[] => [
  step,
  ...groupsOf(step).flatMap((group) => group.flatMap(withNested)),
]

const groupsOf = (step: ExecutedStep): ReadonlyArray<readonly ExecutedStep[]> =>
  [...(step.paths ?? []), ...(step.iterations ?? [])].map((group) => group.steps)

/** Whether a failure in one path, or one item, of `step` left out a step that opens an account. */
const leavesOut = (step: ExecutedStep, opening: AccountSteps): boolean => {
  const within = opening.within.get(step.name) ?? []
  return groupsOf(step).some((group) => {
    const ran = group.flatMap(withNested)
    return (
      ran.some(({ status }) => status === 'failure') &&
      within.some((name) => !ran.some((one) => one.name === name && one.status === 'success'))
    )
  })
}

const ENDED_BADLY: ReadonlySet<EngineRunStatus> = new Set(['failure', 'timed-out', 'exhausted'])

/** The steps a failure left out: the skipped ones, but those a replay passed over at the start. */
const leftOut = (steps: readonly ExecutedStep[]): readonly ExecutedStep[] => {
  const first = steps.findIndex(({ status }) => status !== 'skipped')
  return steps.slice(Math.max(first, 0)).filter(({ status }) => status === 'skipped')
}

/** Whether a step that can open an account failed, or was left out. */
const missesAccount = (
  opening: AccountSteps,
  { status, steps }: { readonly status: EngineRunStatus; readonly steps: readonly ExecutedStep[] }
): boolean => {
  if (opening.names.size === 0) return false
  if (status === 'cancelled') return true
  const ran = steps.flatMap(withNested)
  return (
    ran.some((step) => step.status === 'failure' && opening.names.has(step.name)) ||
    ran.some((step) => leavesOut(step, opening)) ||
    (ENDED_BADLY.has(status) && leftOut(steps).some(({ name }) => opening.names.has(name)))
  )
}

/** Whether an account action took a password in the run, in this segment or before. */
const tookOne = (holding: Holding): boolean =>
  holding?.before?.took === true || holding?.called?.tookPassword?.() === true

/** What a run says as it ends or pauses, given what it said before. */
export const wordAtEnd = (
  app: App,
  name: string,
  ran: {
    readonly holding: Holding
    readonly status: EngineRunStatus
    readonly steps: readonly ExecutedStep[]
    /** Whether what its steps answered is known: a run closed without it was cut short. */
    readonly whole: boolean
  }
): RunWord => {
  const before = ran.holding?.before
  const follows = followsOf(app, name, before)
  if (follows !== false) return wordOf({ follows })
  const took = tookOne(ran.holding)
  const missed = before?.missed === true || missesAccount(openingOf(app, name).steps, ran)
  const said = took && !missed && ran.whole && hasRunEnded(ran.status)
  return wordOf({ follows, took, missed, said })
}

/**
 * What a replay starts from saying: what `original` said of the steps the replay
 * passes over. Nothing when it was given other data than the original was sent.
 */
export const wordOfReplay = (
  app: App,
  name: string,
  original: {
    readonly word: RunWord
    /** Whether the original is read as one whose passwords nothing follows. */
    readonly unfollowed: boolean
    /** The steps the replay passes over, those that ran others inside marked so. */
    readonly passedOver: ReadonlyArray<{ readonly name: string; readonly ranOthers: boolean }>
  }
): RunWord => {
  const { word, unfollowed, passedOver } = original
  const { names } = openingOf(app, name).steps
  const early = word.follows === undefined
  const missed =
    unfollowed &&
    word.said !== true &&
    passedOver.some((step) => names.has(step.name) && (early || step.ranOthers))
  return wordOf({ follows: !unfollowed, took: unfollowed && word.took === true, missed })
}

/** `parent`, the ledger of a chain, noting which of its runs an account action took a password in. */
export const ledgerOfRun = (parent: CalledWriteOnlyValues): CalledWriteOnlyValues => {
  // One flag per run is the point: the ledger itself serves the whole chain.
  const taken = new Set<true>()
  return {
    ...parent,
    recordPassword: (password) => {
      // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- the run's own flag; see above
      taken.add(true)
      parent.recordPassword(password)
    },
    tookPassword: () => taken.size > 0,
  }
}

/** The names a text of `held` stands under, anywhere in `data`. */
const namesOf = (data: unknown, held: ReadonlySet<string>): readonly string[] => {
  if (Array.isArray(data)) return data.flatMap((item) => namesOf(item, held))
  if (!isRecord(data)) return []
  return Object.entries(data).flatMap(([name, value]) =>
    typeof value === 'string' ? (held.has(value) ? [name] : []) : namesOf(value, held)
  )
}

/**
 * `held`, the passwords of a run, with every other text the data that started it
 * holds under the same names, when its configuration does not follow them: the
 * password sent for a person the run passed over is hidden with the others.
 */
export const withNamesakes = (
  app: App,
  name: string,
  run: {
    readonly holding: Holding
    readonly triggerData: unknown
    readonly held: HeldPasswords
  }
): HeldPasswords => {
  const { holding, triggerData, held } = run
  if (held.size === 0 || followsOf(app, name, holding?.before) !== false) return held
  const names = new Set(namesOf(triggerData, held))
  return new Set([...held, ...heldPasswords(textsUnder(triggerData, names))])
}
