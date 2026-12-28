/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A recorded run as its readers are shown it: every password it opened an
 * account with masked, in the data that started it, its error and its steps
 * (`run/account-passwords.ts`), and, until it said which value that was, all that
 * started it (`run/unsaid-run.ts`). A run recorded by this version keeps one in the
 * data that started it, while it may still need it, and lists it beside; one an
 * earlier version recorded keeps it wherever it stood. The rows are never
 * rewritten here.
 *
 * Every reader asks the judge of the app's runs (`RunHistoryJudge`) once, and
 * reads each row through it. {@link runMasksOf} is the one place that says what a run
 * hides, whatever reads it: a page, a list, a raw table, a search, an email, an answer.
 */

import { Effect } from 'effect'
import {
  AutomationRunRepository,
  type AutomationRunDatabaseError,
  type PersistedRun,
  type PersistedStep,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { RunHistoryJudge, type RunJudge } from '@/application/ports/services/run-history-judge'
import { coerceTimestampToMs } from '@/domain/kernel/time/time-series-bucketing'
import { withReplacedMarked } from '@/domain/models/app/automations/replaced-values-service'
import { RELAY_MAX_HOPS } from '@/domain/models/app/automations/run-relay-service'
import {
  readWithheld,
  wordOf,
  type RunWord,
} from '@/domain/models/app/automations/run-withheld-values-service'
import { logError } from '@/infrastructure/logging/logger'
import { mayCarryPasswords } from './run/account-password-sources'
import { maskStoredNested } from './run/nested-step-record'
import { maskAmong, starterOf, type RunInHand } from './run/started-run'
import { failureToldIn } from './run/told-failure'
import {
  hidesNothing,
  isUnfollowed,
  isUnjudged,
  maskHanded,
  maskShown,
  maskStartingData,
  maskStepPart,
  mayHoldPassword,
  saidMask,
  withNestedAnswersHidden,
  type JudgedRun,
  type RunMask,
} from './run/unsaid-run'
import type { KeptStep } from './run/account-passwords'
import type { App } from '@/domain/models/app'

/** A moment as a row holds it, whichever the database. */
export type StoredTime = Readonly<Date> | string | number | null | undefined

export type RecordedRun = Pick<PersistedRun, 'automationName' | 'triggerData' | 'sentPasswords'> &
  RunWord & {
    /** The raw column, which holds both, of a row read as it is stored. */
    readonly handedValues?: unknown
    /** The run's id and status, of one that has a row. */
    readonly id?: string
    readonly status?: string | null
    readonly error: unknown
    /** The raw column that names the run that started it. */
    readonly relay: unknown
    readonly startedAt?: StoredTime
    readonly createdAt?: StoredTime
    readonly completedAt?: StoredTime
  }

/** The judge of the runs of `app`. */
export const judgeOf = Effect.fn('automations.judge-of')(function* (app: App) {
  return yield* (yield* RunHistoryJudge).judgeOf(app)
})

/** When a run started, as well as its row tells. */
const ranAtOf = ({ startedAt, createdAt, completedAt }: RecordedRun): number | undefined => {
  const said = startedAt ?? createdAt ?? completedAt
  if (said === null || said === undefined) return undefined
  const at = coerceTimestampToMs(said)
  return Number.isNaN(at) ? undefined : at
}

/** A recorded run as it is judged. */
export const judgedRunOf = (run: RecordedRun): JudgedRun => {
  const column = readWithheld(run.handedValues)
  return {
    automationName: run.automationName,
    triggerData: run.triggerData,
    word: wordOf({ ...column, ...wordOf(run) }),
    ranAt: ranAtOf(run),
    sentPasswords: run.sentPasswords ?? column.sentPasswords,
    error: run.error,
  }
}

const valuesOf = ({ actionName, input, output, error, logs, nested }: PersistedStep): KeptStep => ({
  name: actionName,
  input,
  output,
  error,
  logs,
  nested,
})

/** A run row, its trigger data and its error with what `mask` hides masked. */
export const maskedRunRow = <R extends { readonly triggerData: unknown; readonly error: unknown }>(
  run: R,
  mask: RunMask
): R => ({
  ...run,
  triggerData: maskStartingData(run.triggerData, mask),
  error: maskShown(run.error, mask),
})

const maskedStep = (step: PersistedStep, mask: RunMask): PersistedStep => {
  const { actionName } = step
  const nested = maskStoredNested(step.nested, (held) => maskShown(held, mask))
  return {
    ...step,
    input: maskShown(step.input, mask),
    output: maskStepPart(actionName, 'answer', step.output, mask),
    error: maskStepPart(actionName, 'error', step.error, mask),
    clientError: maskStepPart(actionName, 'error', step.clientError, mask),
    logs: maskStepPart(actionName, 'logs', step.logs, mask),
    nested: withNestedAnswersHidden(actionName, nested, mask),
  }
}

/** A run to be read, with its steps when the reader holds them. */
export interface RunToRead {
  readonly run: RecordedRun
  readonly steps?: readonly KeptStep[] | undefined
  /** Whether a text it made is looked for on its row, its steps included (`judgedByRow`). */
  readonly compared?: boolean
}

/** A run whose steps are not in hand yet. */
interface RunFound extends Omit<RunInHand, 'steps'> {
  readonly id: string | undefined
  readonly steps: readonly KeptStep[] | undefined
  readonly compared: boolean
}

const foundRun = ({ run, steps, compared = false }: RunToRead): RunFound => ({
  ...judgedRunOf(run),
  id: run.id,
  status: run.status ?? undefined,
  relay: run.relay,
  steps,
  compared,
})

/** `read`, or `fallback` when the history cannot be read, which is logged. */
const readOr = <A, B>(
  read: (
    repo: typeof AutomationRunRepository.Service
  ) => Effect.Effect<A, AutomationRunDatabaseError>,
  fallback: B
) =>
  AutomationRunRepository.use(read).pipe(
    Effect.tapError((cause) =>
      Effect.sync(() => {
        logError('[automations] the history could not be read to say what a run hides', cause)
      })
    ),
    // effect-swallow: logged above; a run nothing could be read of has every text hidden.
    Effect.orElseSucceed(() => fallback)
  )

/**
 * The runs that led to `last`, added to `found`: each hop back is one read, whatever the
 * number of runs, and an app where no run may have held a password makes none.
 */
const withStarters = (
  judge: RunJudge,
  found: ReadonlyMap<string, RunFound>,
  last: readonly RunFound[],
  hops: number
): Effect.Effect<ReadonlyMap<string, RunFound>, never, AutomationRunRepository> =>
  Effect.gen(function* () {
    const named = last.flatMap((run) => starterOf(judge, run) ?? [])
    const wanted = [...new Set(named)].filter((id) => !found.has(id))
    if (wanted.length === 0 || hops === 0) return found
    const rows = yield* readOr((repo) => repo.findRunsByIds(wanted), [])
    const read = rows.map((run) => foundRun({ run }))
    const added = new Map([...found, ...rows.map((row, at) => [row.id, read[at]!] as const)])
    return yield* withStarters(judge, added, read, hops - 1)
  }).pipe(Effect.withSpan('automations.runs-with-starters'))

/**
 * Whether what a run hides, or what it handed on, is read from its steps: one of its
 * configurations names the places its passwords come from, or it may have made one up.
 * Not for a run nothing judges: every text of it is hidden.
 */
const readsItsSteps = (judge: RunJudge, run: RunFound, startedOne: boolean): boolean =>
  run.id !== undefined &&
  run.steps === undefined &&
  !isUnjudged(judge, run) &&
  (mayCarryPasswords(judge.sourcesOf(run.automationName)) ||
    ((startedOne || run.compared) && mayHoldPassword(judge, run)) ||
    (run.word.follows === undefined && isUnfollowed(judge, run)))

/** The steps of the runs `ids`, by run, in one read; `undefined` when they cannot be read. */
const stepsOfRuns = (ids: readonly string[]) =>
  ids.length === 0
    ? Effect.succeed(new Map<string, readonly KeptStep[]>())
    : Effect.map(
        readOr((repo) => repo.findStepsByRunIds(ids), undefined),
        (steps) =>
          steps === undefined
            ? undefined
            : new Map(
                [...Map.groupBy(steps, ({ runId }) => runId)].map(([id, its]) => [
                  id,
                  its.map(valuesOf),
                ])
              )
      )

/**
 * What each of `reads` hides from its readers, in their order: what its own row and its
 * configurations say (`run/unsaid-run.ts`), and what the runs that led to it hide
 * (`run/started-run.ts`). Every reader of a run, of its error, or of a text one of its
 * steps wrote elsewhere goes through here.
 */
export const runMasksOf = Effect.fn('automations.run-masks-of')(function* (
  judge: RunJudge,
  reads: readonly RunToRead[]
) {
  return (yield* judgedRuns(judge, reads)).map(({ mask }) => mask)
})

/** Each of `reads` with what it was judged from, and what it hides ({@link runMasksOf}). */
export const judgedRuns = Effect.fn('automations.judged-runs')(function* (
  judge: RunJudge,
  reads: readonly RunToRead[]
) {
  const runs = reads.map(foundRun)
  const own = new Map(runs.flatMap((run) => (run.id === undefined ? [] : [[run.id, run] as const])))
  const found = yield* withStarters(judge, own, runs, RELAY_MAX_HOPS)
  const starters = new Set(
    [...found.values(), ...runs].flatMap((run) => starterOf(judge, run) ?? [])
  )
  const lacking = [...found].flatMap(([id, run]) =>
    readsItsSteps(judge, run, starters.has(id)) ? [id] : []
  )
  const steps = yield* stepsOfRuns(lacking)
  const lacks = new Set(lacking)
  const inHand = (run: RunFound): RunInHand => ({
    ...run,
    steps: run.steps ?? steps?.get(run.id ?? '') ?? [],
    unread: steps === undefined && run.id !== undefined && lacks.has(run.id),
  })
  const all = new Map([...found].map(([id, run]) => [id, inHand(run)]))
  return runs.map((run) => {
    const held = inHand(run)
    return { run: held, mask: maskAmong(judge, held, all) }
  })
})

/** What one run hides, read with its steps when the reader holds them. */
export const runMaskOf = Effect.fn('automations.run-mask-of')(function* (
  judge: RunJudge,
  run: RecordedRun,
  steps?: readonly KeptStep[]
) {
  const [mask] = yield* runMasksOf(judge, [{ run, steps }])
  return mask ?? saidMask(new Set())
})

/**
 * A recorded run, and what its steps answered (`held`), as a run that goes on from them, a
 * replay or its own next segment, takes them: a failure an earlier version handed it whole
 * reads as the run it tells, so that no step sends it on. A `***` there is a value the history
 * did not keep, as in a stored answer: it is marked so, and a step that reads it does not run.
 */
export const toGoOnFrom = <R extends RecordedRun, H>(
  app: App,
  run: R,
  held: H
): Effect.Effect<
  { readonly run: R; readonly held: H },
  never,
  AutomationRunRepository | RunHistoryJudge
> =>
  Effect.gen(function* () {
    const early = judgedRunOf(run).word.follows === undefined
    if (!early || failureToldIn(run.triggerData) === undefined) return { run, held }
    const { tells, handed } = yield* runMaskOf(yield* judgeOf(app), run)
    if (tells === undefined) return { run, held }
    const shown = maskHanded(run.triggerData, { ...saidMask(new Set()), tells, handed })
    const triggerData = withReplacedMarked(run.triggerData, shown)
    return { run: { ...run, triggerData }, held: withReplacedMarked(held, maskShown(held, tells)) }
  }).pipe(Effect.withSpan('automations.to-go-on-from'))

/** `steps`, as a run's steps are judged. */
export const keptValuesOf = (steps: readonly PersistedStep[]): readonly KeptStep[] =>
  steps.map(valuesOf)

/** A run and its steps, what it hides masked in both. */
export const withPasswordsMasked = <R extends RecordedRun>(
  judge: RunJudge,
  run: R,
  steps: readonly PersistedStep[]
): Effect.Effect<
  { readonly run: R; readonly steps: readonly PersistedStep[] },
  never,
  AutomationRunRepository
> =>
  Effect.map(
    allWithPasswordsMasked(judge, [{ run, steps }]),
    ([masked]) => masked ?? { run, steps }
  ).pipe(Effect.withSpan('automations.with-passwords-masked'))

/** {@link withPasswordsMasked} for a list of runs, each read with its steps, in their order. */
export const allWithPasswordsMasked = <R extends RecordedRun>(
  judge: RunJudge,
  reads: ReadonlyArray<{ readonly run: R; readonly steps: readonly PersistedStep[] }>
): Effect.Effect<
  ReadonlyArray<{ readonly run: R; readonly steps: readonly PersistedStep[] }>,
  never,
  AutomationRunRepository
> =>
  Effect.map(
    runMasksOf(
      judge,
      reads.map(({ run, steps }) => ({ run, steps: keptValuesOf(steps) }))
    ),
    (masks) =>
      reads.map(({ run, steps }, at) => {
        const mask = masks[at]
        return mask === undefined || hidesNothing(mask)
          ? { run, steps }
          : { run: maskedRunRow(run, mask), steps: steps.map((step) => maskedStep(step, mask)) }
      })
  ).pipe(Effect.withSpan('automations.all-with-passwords-masked'))

/** A failure told away from its run: which run, and the error it, or one of its steps, ended on. */
export interface ToldFailure {
  readonly id: string
  readonly error: string | null
}

/**
 * The error of a run, or of one of its steps, as the run's own page shows it, for
 * whoever tells it elsewhere: an email, a summary, another page. An error whose
 * run cannot be read is not told.
 */
export const shownRunError = Effect.fn('automations.shown-run-error')(function* (
  app: App,
  { id, error }: ToldFailure
) {
  if (error === null) return error
  const run = yield* readOr((repo) => repo.findById(id), undefined)
  if (run === undefined) return null
  return maskShown(error, yield* runMaskOf(yield* judgeOf(app), run))
})
