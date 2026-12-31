/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A page's automation press once the gate has admitted it and its idempotency
 * key has not answered it (`routes.ts`, `handleFormAction`): the run starts
 * with the input the press sent, once the record it names (`press`), if any,
 * is judged.
 */

import { Effect, Schema } from 'effect'
import { runPagePressedAutomation } from '@/application/use-cases/automations/run-page-pressed-automation'
import {
  pressReferenceSchema,
  pressResponseSchema,
  type PressReference,
} from '@/domain/models/api/automations/automations'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { pressDisabledResponse } from '@/presentation/api/runtime/press-disabled-response'
import { respondWith, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import {
  answerRunWithinBudget,
  type RunProgress,
} from '@/presentation/api/runtime/run-within-answer-budget'
import { selfCallOf } from '@/presentation/api/runtime/self-call'
import { triggerResponseAsSeenByCaller } from './trigger-response-body'
import { noteInCallerLedger } from './webhook-dispatch'
import type { PageActionAdmission } from './page-action-gate'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * The record a row action or a record-bound button names (`press`), or
 * `undefined` when the body names none. A reference that does not read as one
 * is `'malformed'`, answered as an unknown name: it can name no control.
 */
const pressOf = (body: object) => {
  const sent = (body as { readonly press?: unknown }).press
  if (sent === undefined) return undefined
  const decoded = Schema.decodeUnknownOption(pressReferenceSchema)(sent)
  return decoded._tag === 'Some' ? decoded.value : 'malformed'
}

/** What {@link pressedRun} starts: the admitted press, its input and the record it names. */
interface PressedRunInput {
  readonly name: string
  readonly admitted: PageActionAdmission
  readonly triggerData: { readonly body: object; readonly input: object }
  readonly reference: PressReference | undefined
}

/**
 * The run a press starts. One a request the app sent to itself asked for
 * records the asking run, is indexed against what it had read, and hands it the
 * refs of the answer it keeps, as the trigger route does; the asking chain's
 * ledger then notes every write-only value the run read.
 */
const pressedRun = (c: Context, app: App, input: PressedRunInput, progress: RunProgress) =>
  runPagePressedAutomation({
    automation: input.admitted.automation,
    userId: input.admitted.userId,
    app,
    triggerData: input.triggerData,
    ...(input.reference === undefined ? {} : { press: input.reference }),
    onPersisted: progress.persisted,
    onAdmitted: progress.admitted,
    onUnrecorded: progress.unrecorded,
    ...selfCallOf(c, { answered: true }),
  }).pipe(
    Effect.tap((run) =>
      Effect.sync(() => {
        if (run !== undefined) noteInCallerLedger(c, app, input.name, run)
      })
    )
  )

/** A press past the gate: the automation started with the input it was sent. */
export async function startPagePress(
  c: Context,
  app: App,
  press: { readonly name: string; readonly admitted: PageActionAdmission; readonly body: object }
): Promise<Response> {
  const { name, admitted } = press
  const inputData = (press.body as { inputData?: Record<string, unknown> }).inputData ?? {}
  // The payload is exposed at BOTH `trigger.data.body.X` (the form/webhook shape)
  // AND `trigger.input.X` (the manual-trigger input shape a `manual` run reads).
  const triggerData = { body: inputData, input: inputData }
  const reference = pressOf(press.body)
  if (reference === 'malformed') return notFound(c, 'Automation not found')
  // A press naming no record runs only through a control the server does not
  // judge: when every one the caller can reach is judged, it answers as unknown.
  // One naming a record names the control it was made on, which some page draws her.
  const reached =
    reference === undefined
      ? admitted.reachesUnjudged()
      : admitted.reachesControl(reference.control)
  if (!reached) return notFound(c, 'Automation not found')
  // A paused or switched-off automation is refused like an unknown name; a
  // signed-in presser (the session the gate judged) is recorded as the starter.
  // A run still queued or running when the request's budget runs out is
  // answered `202` with its id, and goes on in the background.
  return runHandlerEffect(
    c,
    answerRunWithinBudget(
      c,
      (progress) =>
        Effect.result(pressedRun(c, app, { name, admitted, triggerData, reference }, progress)),
      (result) => {
        if (result._tag === 'Failure') {
          const { failure } = result
          return Effect.succeed(
            failure._tag === 'AutomationPressDisabled'
              ? pressDisabledResponse(c, failure.message)
              : notFound(c, 'Automation not found')
          )
        }
        if (result.success === undefined) {
          return Effect.succeed(
            c.json({ success: false, message: 'Automation dispatch failed' }, 500)
          )
        }
        const started = {
          automationName: name,
          result: result.success,
          outputPathsNamed: admitted.outputPathsNamed,
        }
        return respondWith(c, triggerResponseAsSeenByCaller(c, app, started), pressResponseSchema)
      }
    )
  )
}
