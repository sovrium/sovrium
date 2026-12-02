/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a reader who does not read every run is shown of a run, on every road
 * she takes to it: its detail, its lists, and the requests it asks her to sign.
 *
 * An admin reads every run whole. Anyone else reads a run only as its
 * hand-starter or a named approver (`run-access.ts`); a run she started by
 * hand read as her, so she sees every value of it — but each person a record
 * step expanded reaches her with its address masked, as it reaches every
 * reader who is not an admin (`run-person-address-mask.ts`), and so does each
 * person in the trigger data of a run she did not start; the journal lines of
 * a health or a logs step reach an admin only (`run-admin-only-output.ts`).
 * Every other
 * reader is shown a value the run captured or produced only as far as it
 * stays within what she may read (`run-step-reach.ts`):
 *
 *  - its trigger data, unless it is withheld from her — and then every step's
 *    output, logs and error with it, since data flows forward;
 *  - each step's output, logs and error up to the first step whose reach
 *    exceeds hers, and none from there on; step names, statuses and timings
 *    stay, so a failed step still reads `failed`;
 *  - the run's own error, unless any step's error is withheld;
 *  - a request's message, judged by what fed it: it reads `null` unless she
 *    may read every value its template reads (or every step up to it).
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { startedByHandBy } from '@/application/use-cases/automations/run-access'
import {
  adminOnlyLinesOfSteps,
  stepWithoutAdminOnlyLines,
  textWithoutAdminOnlyLines,
} from '@/application/use-cases/automations/run-admin-only-output'
import {
  stepWithMaskedAddresses,
  triggerDataWithMaskedAddresses,
} from '@/application/use-cases/automations/run-person-address-mask'
import { getUserAccessRoles, getUserGroups } from '@/application/use-cases/tables/user-groups'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles/role'
import { flattenActions, type StepAction } from '@/domain/models/app/automations/step-read-service'
import { templateFeed } from '@/domain/models/app/automations/template-feed-service'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { runErrorWithClientError, stepsWithClientErrors } from './run-client-error'
import { nestedWithClientErrors, publishedNestedSteps, withheldStep } from './run-nested-steps'
import { visibleStepCount, type JudgedRun, type JudgedStep } from './run-step-reach'
import type { Reader } from './run-record-reach'
import type {
  PersistedRun,
  PersistedStep,
} from '@/application/ports/repositories/automations/automation-run-repository'
import type { App } from '@/domain/models/app'
import type { DomainServices } from '@/infrastructure/logging/request-effect'
import type { Context } from 'hono'

/** Who reads a run: whoever started it or reads every run, as `access` says. */
interface RunAccess {
  readonly readsEveryRun: boolean
  readonly run: Pick<PersistedRun, 'startedByHand' | 'triggeredByUserId' | 'relay'>
}

/**
 * The caller of this request as a run's reader: one who sees it whole (an
 * admin-equivalent), the person who started it by hand (every value — it read
 * as her — with each person's address masked), nobody signed in, or a reader
 * whose reach each captured value is judged by.
 */
type RunCaller = 'whole' | 'starter' | 'nobody' | Reader

const callerOfRun = (c: Context, app: App, access: RunAccess) =>
  Effect.gen(function* (): Effect.fn.Return<
    RunCaller,
    Effect.Error<ReturnType<typeof getUserRole>>,
    DomainServices
  > {
    if (access.readsEveryRun) return 'whole'
    const userId = getSessionContext(c)?.userId
    if (userId === undefined) return 'nobody'
    const [role, groups, accessRoles] = yield* Effect.all([
      getUserRole(userId, app),
      getUserGroups(userId),
      getUserAccessRoles(userId),
    ])
    const startedItByHand = startedByHandBy(access.run, userId)
    if (isAdminEquivalent(role, app)) return 'whole'
    if (startedItByHand) return 'starter'
    return { role, groups, accessRoles, userId }
  })

/** A judged run whose steps also carry what they ran in a path or a loop, raw. */
type ReadRun = Omit<JudgedRun, 'steps'> & {
  readonly steps: ReadonlyArray<
    JudgedStep & {
      readonly nested?: unknown
      readonly error?: string | null
      readonly clientError?: string | null
    }
  >
}

/** A persisted run and its steps as the judgement reads them. */
export const judgedRunOf = (run: PersistedRun, steps: readonly PersistedStep[]): ReadRun => ({
  automationName: run.automationName,
  triggerName: run.triggerName,
  triggerData: run.triggerData,
  relay: run.relay,
  valuesErasedAt: run.valuesErasedAt,
  steps: steps.map((step) => ({
    name: step.actionName,
    status: step.status,
    output: step.output,
    reads: step.reads,
    nested: step.nested,
    error: step.error,
    clientError: step.clientError,
  })),
})

/** A nested step keeps no timings of its own; the lines it carries need none. */
const NO_TIMINGS = { startedAt: null, completedAt: null } as const

/**
 * Every journal and log line the run's health and logs steps carry, nested
 * ones included — what is painted over wherever a non-admin reads the run.
 */
const adminOnlyLinesOfRun = (app: App, judged: ReadRun): readonly string[] =>
  adminOnlyLinesOfSteps(
    app,
    judged.automationName,
    judged.steps.map((step) => ({
      name: step.name,
      output: step.output,
      ...publishedNestedSteps(step.nested, NO_TIMINGS),
    }))
  )

/** `body` with its own error as a non-admin reads it: each admin-only line painted over. */
const withRunErrorPainted = <B extends { readonly error?: string | null }>(
  body: B,
  lines: readonly string[]
): B =>
  typeof body.error === 'string'
    ? { ...body, error: textWithoutAdminOnlyLines(body.error, lines) }
    : body

/** What a reader is shown of one run: its trigger data, and how many leading steps whole. */
interface Verdict {
  readonly triggerVisible: boolean
  readonly visibleSteps: number
  readonly stepCount: number
}

/** The verdict for `caller` on `judged`: everything for a whole reader or a starter, nothing for nobody. */
const verdictFor = (
  app: App,
  caller: RunCaller,
  judged: JudgedRun
): Effect.Effect<Verdict, never, DomainServices> => {
  const stepCount = judged.steps.length
  if (caller === 'whole' || caller === 'starter') {
    return Effect.succeed({ triggerVisible: true, visibleSteps: stepCount, stepCount })
  }
  if (caller === 'nobody') {
    return Effect.succeed({ triggerVisible: false, visibleSteps: 0, stepCount })
  }
  return Effect.map(visibleStepCount({ app, reader: caller, run: judged }), (seen) => ({
    ...seen,
    stepCount,
  }))
}

/**
 * The trigger data a reader is shown: none past her reach; her own input when
 * she started the run by hand; otherwise each person it carries — a record
 * trigger's expanded `user` field, a comment's author, its thread and the
 * people it mentions — with the address masked.
 */
const triggerDataFor = (
  app: App,
  input: { readonly caller: RunCaller; readonly verdict: Verdict; readonly judged: JudgedRun },
  triggerData: unknown
): unknown => {
  const { caller, verdict, judged } = input
  if (!verdict.triggerVisible) return null
  if (caller === 'starter') return triggerData
  return triggerDataWithMaskedAddresses(app, judged.automationName, triggerData)
}

/** True when every value of the run reaches the reader: her run error is shown. */
const isWhole = (verdict: Verdict): boolean =>
  verdict.triggerVisible && verdict.visibleSteps >= verdict.stepCount

/**
 * The runs of a list as the signed-in caller of this request may see them:
 * each one's trigger data and own error judged as {@link runDetailAsSeenByCaller}
 * judges them.
 */
export const runsAsSeenByCaller = <
  R extends { readonly triggerData?: unknown; readonly error?: string | null },
>(
  c: Context,
  app: App,
  input: {
    readonly readsEveryRun: boolean
    readonly runs: ReadonlyArray<readonly [RunAccess['run'], R, ReadRun]>
  }
) =>
  Effect.forEach(
    input.runs,
    ([run, body, judged]) =>
      Effect.gen(function* () {
        const caller = yield* callerOfRun(c, app, { readsEveryRun: input.readsEveryRun, run })
        if (caller === 'whole') return body
        // A listed run carries no step output, but its own error may quote a line.
        const painted = withRunErrorPainted(
          runErrorWithClientError(body, judged.steps),
          adminOnlyLinesOfRun(app, judged)
        )
        // A starter's own trigger input is hers.
        if (caller === 'starter') return painted
        const verdict = yield* verdictFor(app, caller, judged)
        return {
          ...painted,
          triggerData: triggerDataFor(app, { caller, verdict, judged }, body.triggerData),
          ...(isWhole(verdict) ? {} : { error: null }),
        }
      }),
    { concurrency: 'unbounded' }
  )

/** A run detail body: what triggered it, its own error and its steps. */
interface RunDetailLike<T> {
  readonly triggerData?: unknown
  readonly error?: string | null
  readonly steps: ReadonlyArray<T>
}

/**
 * A run's detail as the signed-in caller of this request may see it: whole for
 * a caller who reads every run (an admin); every value for the person who
 * started it by hand; otherwise its trigger data, each step's output, logs and
 * error, and its own error withheld past her reach. Anyone but an admin reads
 * each expanded person with the address masked (see the module header).
 */
export const runDetailAsSeenByCaller = <
  T extends Parameters<typeof stepWithMaskedAddresses>[2] & {
    readonly logs?: unknown
    readonly error?: string | null
  },
  D extends RunDetailLike<T>,
>(
  c: Context,
  app: App,
  input: { readonly access: RunAccess; readonly detail: D; readonly judged: ReadRun }
) =>
  Effect.gen(function* () {
    const { access, detail, judged } = input
    const caller = yield* callerOfRun(c, app, access)
    if (caller === 'whole') return detail
    const verdict = yield* verdictFor(app, caller, judged)
    const lines = adminOnlyLinesOfRun(app, judged)
    const painted = stepsWithClientErrors(detail.steps, judged.steps).map((step, index) =>
      nestedWithClientErrors(step, judged.steps[index]?.nested)
    )
    const steps = painted.map((step, index) =>
      index < verdict.visibleSteps
        ? stepWithoutAdminOnlyLines(
            app,
            judged.automationName,
            stepWithMaskedAddresses(app, judged.automationName, step),
            lines
          )
        : withheldStep(step)
    )
    return {
      ...withRunErrorPainted(runErrorWithClientError(detail, judged.steps), lines),
      steps,
      triggerData: triggerDataFor(app, { caller, verdict, judged }, detail.triggerData),
      ...(isWhole(verdict) ? {} : { error: null }),
    }
  })

/** A request to sign as the approvals list reads it: the run it pauses, and its step. */
interface ApprovalLike {
  readonly runId: string
  readonly stepIndex: number
  readonly message: string | null
}

/** The run a request pauses, with its access and its steps, or `undefined`. */
const loadRequestRun = (runId: string) =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const run = yield* repo.findById(runId)
    if (run === undefined) return undefined
    return { run, judged: judgedRunOf(run, yield* repo.findStepsByRunId(runId)) }
  }).pipe(
    // effect-swallow: fails closed, a run that cannot be read shows no message
    Effect.catchCause(() => Effect.undefined)
  )

/**
 * True when every value the request step's authored message reads stays within
 * the reader's verdict: the trigger, when it reads it, is shown to her, and
 * every step it reads by name ran before the request and is among the leading
 * steps she sees. A message whose reads cannot be named ({@link templateFeed}
 * `unknown`), or a step that is not a declared request, proves nothing.
 */
const messageFedWithinReach = (
  app: App,
  judged: JudgedRun,
  stepIndex: number,
  verdict: Verdict
): boolean => {
  const request = requestTemplateOf(app, judged, stepIndex)
  if (request === undefined) return false
  const feed = templateFeed(request.template, request.stepNames)
  if (feed.kind === 'unknown' || (feed.trigger && !verdict.triggerVisible)) return false
  return [...feed.steps].every((name) => {
    const index = judged.steps.findIndex((each) => each.name === name)
    return index >= 0 && index < stepIndex && index < verdict.visibleSteps
  })
}

/** The authored message of the request step at `stepIndex`, with every declared step name. */
const requestTemplateOf = (
  app: App,
  judged: JudgedRun,
  stepIndex: number
): { readonly template: string; readonly stepNames: ReadonlySet<string> } | undefined => {
  const automation = app.automations?.find((each) => each.name === judged.automationName)
  const step = judged.steps[stepIndex]
  if (automation === undefined || step === undefined) return undefined
  const actions = flattenActions((automation.actions ?? []) as ReadonlyArray<StepAction>)
  const action = actions.find((each) => each.name === step.name)
  const template = action?.props?.['message']
  if (action?.type !== 'approval' || typeof template !== 'string') return undefined
  const stepNames = new Set(actions.flatMap((each) => (each.name === undefined ? [] : [each.name])))
  return { template, stepNames }
}

/**
 * The requests of the approvals list as the signed-in caller may read them:
 * each message — rendered from what its run carries — is shown when she may
 * read every value its template reads, or every step up to the request; it
 * reads `null` otherwise. A step beyond her reach that the message does not
 * read (an agent's review before a literal sign-off question) keeps nothing
 * from her.
 */
export const approvalsAsSeenByCaller = <A extends ApprovalLike>(
  c: Context,
  app: App,
  input: { readonly readsEveryRun: boolean; readonly approvals: ReadonlyArray<A> }
) =>
  Effect.forEach(
    input.approvals,
    (approval) =>
      Effect.gen(function* () {
        if (input.readsEveryRun || approval.message === null) return approval
        const loaded = yield* loadRequestRun(approval.runId)
        if (loaded === undefined) return { ...approval, message: null }
        const caller = yield* callerOfRun(c, app, { readsEveryRun: false, run: loaded.run })
        if (caller === 'whole') return approval
        // A message rendered from a journal line reaches an admin only.
        const lines = adminOnlyLinesOfRun(app, loaded.judged)
        const seen = { ...approval, message: textWithoutAdminOnlyLines(approval.message, lines) }
        if (caller === 'starter') return seen
        const verdict = yield* verdictFor(app, caller, loaded.judged)
        const shown =
          verdict.visibleSteps > approval.stepIndex ||
          messageFedWithinReach(app, loaded.judged, approval.stepIndex, verdict)
        return shown ? seen : { ...approval, message: null }
      }),
    { concurrency: 'unbounded' }
  )
