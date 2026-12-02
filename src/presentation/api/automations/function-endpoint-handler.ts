/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Fiber, Option } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { loadPausedAutomationNames } from '@/application/use-cases/automations/paused-automation-names'
import { buildEnvLookup } from '@/application/use-cases/automations/resolve-env-vars'
import { ApiErrorCode } from '@/domain/models/api/error'
import { isAutomationOperationallyEnabled } from '@/domain/models/app/automations/automation-operational-state'
import { FUNCTION_ENDPOINT_PREFIX } from '@/domain/models/app/automations/trigger/webhook-function-validation'
import { triggerOfType } from '@/domain/models/app/automations/trigger-entries-service'
import { presentsApiKeyOnly } from '@/presentation/api/middleware/request-credential'
import { FUNCTION_RUN_DEADLINE_MS } from '@/presentation/api/middleware/route-deadlines'
import { errorBody } from '@/presentation/api/runtime/auth-helpers'
import { answerFailures, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import { corsHeadersFor, preflightHeadersFor, withFunctionHeaders } from './function-endpoint-cors'
import { CANCELLABLE_RUN_STATUSES, closeCancelledRun } from './run-cancellation'
import {
  functionCallCeiling,
  functionEndpointBusy,
  holdFunctionCall,
  refuseFullQueue,
} from './webhook-admission'
import { runWebhookAuth } from './webhook-auth'
import { readWebhookBody } from './webhook-body'
import { resolveWebhookCaller, sessionWebhookRefuses } from './webhook-caller'
import { dispatchSync, type DispatchInput } from './webhook-dispatch'
import {
  buildTriggerData,
  queryToRecord,
  readRawBody,
  runDedupGate,
  runRateLimitGate,
  validateBodyAndQuery,
  type GateContext,
} from './webhook-handler'
import { allowedMethodsFor, isMethod, type Trigger } from './webhook-methods'
import { webhookMethodNotAllowed, webhookNotFound, webhookUnauthorized } from './webhook-refusals'
import { webhookActsAsSystem } from './webhook-sync-response'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * A function endpoint: a webhook trigger declaring `path`, served at
 * `/fn/<path>` and nowhere else.
 *
 * Every refusal comes before the run: a caller its `auth` does not admit is
 * answered exactly as an unknown path, a paused or switched-off automation is
 * (`404`), a wrong shared secret `401`, an undeclared method `405` (only once
 * the caller is admitted, so a closed endpoint never confirms it exists), a
 * body over 1 MB `413` (the route's body limit, `function-endpoint-routes.ts`).
 * The run executes in this request and the caller waits for its answer; a run
 * still going after {@link FUNCTION_RUN_DEADLINE_MS} is cancelled through the
 * same road as a cancel request, which aborts its steps, and answered `504`.
 * The deadline is declared in the route-deadline table (`route-deadlines.ts`),
 * which is what keeps the listener's idle guard from answering first.
 */

type WebhookTrigger = Extract<Trigger, { type: 'webhook' }>

interface FunctionEndpoint {
  readonly name: string
  readonly trigger: WebhookTrigger
}

/**
 * The enabled function endpoint served at `requestPath`, or `undefined`. One
 * without `auth` is never served: the app validation refuses it, and a config
 * that bypassed the validation fails closed here.
 */
export const findFunctionEndpoint = (
  app: App,
  requestPath: string,
  pausedNames: ReadonlySet<string>
): FunctionEndpoint | undefined => {
  if (!requestPath.startsWith(`${FUNCTION_ENDPOINT_PREFIX}/`)) return undefined
  const path = requestPath.slice(FUNCTION_ENDPOINT_PREFIX.length + 1)
  const automation = (app.automations ?? []).find(
    (candidate) => triggerOfType(candidate, 'webhook')?.path === path
  )
  if (automation === undefined) return undefined
  if (!isAutomationOperationallyEnabled(automation, pausedNames)) return undefined
  const trigger = triggerOfType(automation, 'webhook')
  if (trigger?.auth === undefined) return undefined
  return { name: automation.name, trigger }
}

/** The answer of a run cancelled at its deadline. */
const functionTimedOut = (c: Context): Response =>
  c.json(
    errorBody({
      error: 'timeout',
      message: 'The function did not answer within 30 seconds; its run was cancelled',
      code: ApiErrorCode.GATEWAY_TIMEOUT,
    }),
    504
  )

type GateResult =
  | { readonly status: 'pass'; readonly ctx: GateContext }
  | { readonly status: 'reject'; readonly response: Response }

const reject = (response: Response) => ({ status: 'reject' as const, response })

/** The caller, the auth and the method: the refusals that judge who asks, and how. */
const admitCaller = (c: Context, app: App, trigger: WebhookTrigger) =>
  Effect.gen(function* () {
    const caller = yield* resolveWebhookCaller(c, app, trigger)
    if (sessionWebhookRefuses(trigger, app, caller)) return reject(webhookNotFound(c))
    const requested = c.req.method.toUpperCase()
    const raw = yield* readRawBody(c, isMethod(requested) ? requested : 'POST')
    const envLookup = buildEnvLookup(app.env, process.env)
    if (!runWebhookAuth(c, trigger, raw.text, envLookup).ok) return reject(webhookUnauthorized(c))
    const allowed = allowedMethodsFor(trigger)
    if (!isMethod(requested) || !allowed.includes(requested)) {
      return reject(webhookMethodNotAllowed(c, requested, allowed))
    }
    return { status: 'admitted' as const, caller, raw, envLookup, method: requested }
  })

/** The caller, the auth, the method, the budgets, the body: every refusal before the run. */
const runFunctionGates = (c: Context, app: App, endpoint: FunctionEndpoint) =>
  Effect.gen(function* () {
    const { name, trigger } = endpoint
    const admitted = yield* admitCaller(c, app, trigger)
    if (admitted.status === 'reject') return admitted
    const { caller, raw, envLookup, method } = admitted
    const limited = runRateLimitGate(c, name, trigger) ?? (yield* refuseFullQueue(c, name))
    if (limited !== undefined) return reject(limited)
    // effect-promise: total -- readWebhookBody never rejects.
    const body = yield* Effect.promise(() =>
      readWebhookBody(raw.bytes, raw.text, c.req.header('content-type'))
    )
    const queryRecord = queryToRecord(c)
    const invalid = validateBodyAndQuery({ trigger, body, queryRecord }, c)
    if (invalid !== undefined) return reject(invalid)
    const duplicate = yield* runDedupGate(c, { name, trigger, method, body, queryRecord })
    if (duplicate !== undefined) return reject(duplicate)
    const ctx: GateContext = { name, trigger, method, body, envLookup, queryRecord, caller }
    return { status: 'pass', ctx } satisfies GateResult
  })

/**
 * Cancel the run `runId` that outlived its deadline, through the cancel
 * request's own road. A cancel that fails is logged with its cause and the
 * caller still gets its `504`: the deadline has passed either way.
 */
const cancelOverdueRun = (app: App, runId: string) =>
  Effect.gen(function* () {
    // Stop the step in flight at once, before the run is read: a step whose own
    // timeout falls at the same moment must not finish the run first.
    yield* (yield* AutomationScheduler).signalCancellation(runId)
    const repo = yield* AutomationRunRepository
    const run = yield* repo.findById(runId)
    if (run === undefined || !CANCELLABLE_RUN_STATUSES.has(run.status)) return
    yield* closeCancelledRun(app, runId, run)
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.logError('a function run past its deadline could not be cancelled', cause)
    ),
    // Swallowed on purpose: the answer is the 504 whether or not the cancel landed.
    Effect.ignoreCause
  )

/** Run the function and wait for its answer, up to the deadline. */
const answerWithinDeadline = (
  c: Context,
  app: App,
  input: DispatchInput & { readonly trigger: WebhookTrigger }
) =>
  Effect.gen(function* () {
    const progress: { runId?: string } = {}
    const bridge = yield* AutomationFiberBridge
    const fiber = yield* Effect.forkDetach(
      bridge.trackBackground(
        dispatchSync(c, {
          ...input,
          onPersisted: (runId) => {
            progress.runId = runId
          },
        })
      )
    )
    const answered = yield* Fiber.join(fiber).pipe(Effect.timeoutOption(FUNCTION_RUN_DEADLINE_MS))
    if (Option.isSome(answered)) return answered.value
    if (progress.runId === undefined) yield* Fiber.interrupt(fiber)
    else yield* cancelOverdueRun(app, progress.runId)
    return functionTimedOut(c)
  })

/** Answer one request to `/fn/*`, the preflight included. */
const functionResponse = (c: Context, app: App) =>
  Effect.gen(function* () {
    const pausedNames = yield* loadPausedAutomationNames
    const endpoint = findFunctionEndpoint(app, c.req.path, pausedNames)
    if (endpoint === undefined) return webhookNotFound(c)
    const origin = c.req.header('origin')
    if (c.req.method === 'OPTIONS') {
      const preflight = preflightHeadersFor(
        endpoint.trigger,
        origin,
        c.req.header('access-control-request-headers')
      )
      return preflight === undefined ? webhookNotFound(c) : c.body(null, 204, { ...preflight })
    }
    const cors = corsHeadersFor(endpoint.trigger, origin)
    const gate = yield* runFunctionGates(c, app, endpoint)
    if (gate.status === 'reject') {
      // A 404 stays identical to an unknown path's: no CORS header names the endpoint.
      return gate.response.status === 404 ? gate.response : withFunctionHeaders(gate.response, cors)
    }
    const { ctx } = gate
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const held = yield* holdFunctionCall(c.req.path, functionCallCeiling(app, ctx.name))
        if (!held) return withFunctionHeaders(functionEndpointBusy(c), cors)
        const answer = yield* answerWithinDeadline(c, app, {
          name: ctx.name,
          app,
          trigger: ctx.trigger,
          triggerData: buildTriggerData(c, ctx),
          ...(ctx.caller !== undefined ? { userId: ctx.caller.id } : {}),
          actsAsSystem: webhookActsAsSystem(ctx.trigger, presentsApiKeyOnly(c)),
        })
        return withFunctionHeaders(answer, cors)
      })
    )
  })

/** `/fn/*`: every method, the preflight included. Errors leave through the sanitiser. */
export function handleFunctionEndpoint(c: Context, app: App): Promise<Response> {
  return runHandlerEffect(c, answerFailures(c, functionResponse(c, app)))
}
