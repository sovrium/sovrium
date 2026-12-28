/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, type Result } from 'effect'
import { selfDispatchMark } from '@/application/ports/services/app-self-dispatch'
import { TemplateEngine } from '@/application/ports/services/template-engine'
import { asOperatorsStart } from '@/application/use-cases/automations/run/run-organization-reach'
import { writeOnlyValuesOfRun } from '@/application/use-cases/automations/run/write-only-values'
import {
  runWebhookAutomation,
  type RunAutomationError,
  type RunAutomationResult,
} from '@/application/use-cases/automations/run-automation'
import { webhookAcceptedResponseSchema } from '@/domain/models/api/automations/automations'
import { logError } from '@/infrastructure/logging/logger'
import { provideDomain } from '@/infrastructure/logging/request-effect'
import { presentsApiKeyOnly } from '@/presentation/api/middleware/request-credential'
import { shapedJson } from '@/presentation/api/runtime/run-effect'
import { runWithinAnswerBudget } from '@/presentation/api/runtime/run-within-answer-budget'
import { selfCallOf } from '@/presentation/api/runtime/self-call'
import { webhookNotFound, webhookRegistrySeedFailure } from './webhook-refusals'
import { answerWebhook } from './webhook-revalidation'
import { buildSyncResponse } from './webhook-sync-response'
import { webhookJson } from './webhook-wire-json'
import type { Trigger } from './webhook-methods'
import type { TriggerData } from '@/application/use-cases/automations/resolve-trigger-data'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

type WebhookTrigger = Extract<Trigger, { type: 'webhook' }>

/**
 * Note in the calling chain's ledger every write-only value the self-called
 * run read, revealed values included, once it has answered: the caller's
 * history and answers mask them by value, whatever name they travel under.
 */
export const noteInCallerLedger = (
  c: Context,
  app: App,
  name: string,
  result: RunAutomationResult
) => {
  selfDispatchMark(c.env)?.ledger?.record(writeOnlyValuesOfRun(app, name, result.actions))
}

/**
 * The answer of a run refused before it started. The door already answered a
 * missing or non-webhook automation 404, so a failure here is the lazy registry
 * seed (a 500, so dashboards and paging read an outage, not a miss) or a race
 * with a pause, answered as the unknown name it now is.
 */
const startRefusal = (c: Context, failure: RunAutomationError): Response =>
  failure._tag === 'AutomationRegistrySeedError'
    ? webhookRegistrySeedFailure(c)
    : webhookNotFound(c)

export interface DispatchInput {
  readonly name: string
  readonly app: App
  readonly triggerData: TriggerData
  readonly userId?: string
  /** Decided once at the door, for either dispatcher (`webhookActsAsSystem`). */
  readonly actsAsSystem: boolean
  /** The admitted call proved the webhook's secret (`webhookProvesSecret`): the operator's own start. */
  readonly provesSecret: boolean
  /** Told the run's id once its row lands, so a caller can cancel it (`dispatchSync` only). */
  readonly onPersisted?: (runId: string) => void
  /** The operational pauses the door already read for this request (`webhook-handler.ts`). */
  readonly pausedNames?: ReadonlySet<string>
}

/** The pauses the door read, for the run to reuse rather than read again. */
const pausedNamesOf = (input: DispatchInput) =>
  input.pausedNames === undefined ? {} : { pausedNames: input.pausedNames }

/** `run`, begun by the operator when the call proved the webhook's secret. */
const asCalled =
  ({ provesSecret }: DispatchInput) =>
  <A, E, R>(run: Effect.Effect<A, E, R>) =>
    provesSecret ? asOperatorsStart(run) : run

/** What admission tells an answer given at once: the run's row, or that it has none. */
export interface QueueSignals {
  readonly onPersisted: (runId: string) => void
  readonly onUnrecorded: () => void
}

/** A run's settled outcome, as the answer given at once reads it. */
type Settled = Result.Result<RunAutomationResult, RunAutomationError>

/**
 * Start a run and answer as soon as admission says where it stands: `202`
 * naming its row (the id the cancel endpoint finds), or a start failure when it
 * has none. The run goes on after the answer; `ended` reads its end.
 */
export const answerOnceQueued = async (
  c: Context,
  start: (signals: QueueSignals) => Promise<Settled>,
  ended: (run: RunAutomationResult) => void = () => undefined
): Promise<Response> => {
  let answer: ((response: Response) => void) | undefined
  const answered = new Promise<Response>((resolve) => {
    answer = resolve
  })
  const answerOnce = (response: () => Response) => {
    if (answer === undefined) return
    answer(response())
    answer = undefined
  }
  start({
    // Surface as BOTH `id` (the sync response's key) AND `runId` (the runs API's).
    onPersisted: (runId) => answerOnce(() => webhookJson(c, { id: runId, runId }, 202)),
    onUnrecorded: () => answerOnce(() => webhookRegistrySeedFailure(c)),
  }).then(
    (res) => {
      if (res._tag === 'Failure') logError('[automation] async webhook run failed', res.failure)
      else ended(res.success)
      // Settled before admission said anything: it never queued, so nothing is accepted.
      answerOnce(() =>
        res._tag === 'Failure' ? startRefusal(c, res.failure) : webhookRegistrySeedFailure(c)
      )
    },
    (err) => {
      logError('[automation] async webhook run rejected', err)
      answerOnce(() => webhookRegistrySeedFailure(c))
    }
  )
  return answered
}

export const dispatchAsync = (c: Context, input: DispatchInput): Promise<Response> =>
  answerOnceQueued(
    c,
    (signals) =>
      Effect.runPromise(
        Effect.result(
          provideDomain(
            c,
            runWebhookAutomation({
              name: input.name,
              app: input.app,
              triggerData: input.triggerData,
              ...(input.userId !== undefined ? { userId: input.userId } : {}),
              actsAsSystem: input.actsAsSystem,
              ...selfCallOf(c),
              ...pausedNamesOf(input),
              ...signals,
            }).pipe(asCalled(input))
          )
        )
      ),
    (run) => noteInCallerLedger(c, input.app, input.name, run)
  )

export const dispatchSync = (
  c: Context,
  input: DispatchInput & { readonly trigger: WebhookTrigger },
  run: typeof runWebhookAutomation = runWebhookAutomation
) =>
  Effect.gen(function* () {
    const heard = { unrecorded: false }
    const result = yield* Effect.result(
      run({
        name: input.name,
        app: input.app,
        triggerData: input.triggerData,
        ...(input.userId !== undefined ? { userId: input.userId } : {}),
        actsAsSystem: input.actsAsSystem,
        ...selfCallOf(c, { answered: true }),
        ...pausedNamesOf(input),
        ...(input.onPersisted !== undefined ? { onPersisted: input.onPersisted } : {}),
        // The caller waits for the run and retries a failure: a run with no row never starts.
        onUnrecorded: () => {
          heard.unrecorded = true
        },
      }).pipe(asCalled(input))
    )
    if (heard.unrecorded) return webhookRegistrySeedFailure(c)
    if (result._tag === 'Success') noteInCallerLedger(c, input.app, input.name, result.success)
    return yield* answerOutcome(c, input, result)
  })

/**
 * A synchronous webhook's answer within the run answer budget: the run's own
 * answer when it ends in time; else `202` with its id and status (`queued` while
 * it still waits for a slot), and the run goes on in the background, its writes kept.
 */
export const dispatchWithinBudget = (
  c: Context,
  input: DispatchInput & { readonly trigger: WebhookTrigger }
) =>
  Effect.gen(function* () {
    const run = yield* runWithinAnswerBudget((progress) =>
      Effect.result(
        runWebhookAutomation({
          name: input.name,
          app: input.app,
          triggerData: input.triggerData,
          ...(input.userId !== undefined ? { userId: input.userId } : {}),
          actsAsSystem: input.actsAsSystem,
          ...selfCallOf(c, { answered: true }),
          ...pausedNamesOf(input),
          onPersisted: progress.persisted,
          onAdmitted: progress.admitted,
          onUnrecorded: progress.unrecorded,
          callerStillWaits: progress.callerStillWaits,
        }).pipe(
          asCalled(input),
          Effect.tap((ran) => Effect.sync(() => noteInCallerLedger(c, input.app, input.name, ran)))
        )
      )
    )
    if (run._tag === 'Ended') return yield* answerOutcome(c, input, run.outcome)
    // A run that could not be recorded never started: a start failure, never a 202.
    if (run._tag === 'Unrecorded') return webhookRegistrySeedFailure(c)
    const { runId, status } = run.accepted
    return shapedJson(c, { id: runId, runId, status }, webhookAcceptedResponseSchema, 202)
  })

/** The answer of a run's outcome: a failure to start, a held start, or the run's own answer. */
const answerOutcome = (
  c: Context,
  input: DispatchInput & { readonly trigger: WebhookTrigger },
  result: Result.Result<RunAutomationResult, RunAutomationError>
) =>
  Effect.gen(function* () {
    if (result._tag === 'Failure') {
      if (result.failure._tag === 'AutomationRegistrySeedError') {
        logError('[automation] webhook dispatch failed: registry seed error', result.failure)
      }
      return startRefusal(c, result.failure)
    }
    // A start flood protection held answers its run, never the run's own response.
    return result.success.status === 'held'
      ? webhookJson(c, { id: result.success.runId, status: 'held' }, 202)
      : yield* answerRun(c, input, result.success)
  })

/** The answer of a run that ran: its configured response, a failure answered 500. */
const answerRun = (
  c: Context,
  input: DispatchInput & { readonly trigger: WebhookTrigger },
  result: RunAutomationResult
) =>
  Effect.gen(function* () {
    const answer = buildSyncResponse({
      app: input.app,
      automationName: input.name,
      trigger: input.trigger,
      result,
      triggerData: input.triggerData,
      templates: yield* TemplateEngine,
      apiKeyOnly: presentsApiKeyOnly(c),
    })
    // A failed or exhausted run answers 500: the side effects the caller expected
    // did not happen, and monitoring reads automation health off HTTP status. Not
    // when the operator set `trigger.response.status`, nor when an error
    // `flow/stop` ended the run — the automation chose that failure and answer.
    const cfg = input.trigger.response
    const operatorOverrodeStatus = cfg?.status !== undefined || cfg?.statusCode !== undefined
    const chosen = operatorOverrodeStatus || result.stopped === true
    const failed = ['failure', 'exhausted'].includes(result.status)
    // A pull revalidates a declared 2xx answer with its ETag (`webhook-revalidation.ts`).
    return answerWebhook(c, { ...answer, status: failed && !chosen ? 500 : answer.status })
  })
