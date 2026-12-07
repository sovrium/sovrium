/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/automations/:name/email` — the email trigger's relay.
 *
 * The operator's mail server posts each message it receives, unchanged, as
 * `message/rfc822`, with the trigger's token as a bearer. The refusals, in
 * their order, each before what follows it:
 *
 *  1. the instance's per-address ceiling (`API_IP_RATE_LIMIT`), middleware
 *     that answers `429` before this handler, as on every `/api/*` route;
 *  2. a request that does not carry a valid token for a live email relay —
 *     an undeclared automation, a webhook one, a disabled one, a missing or
 *     wrong bearer — answered one `404`, byte for byte, unless its address has
 *     spent its wrong-token budget, then `429` (`inbound-email-refusals.ts`).
 *     Nothing is read from the body, nothing is recorded, no run starts;
 *  3. an automation paused by an operator: `503` with `Retry-After`;
 *  4. a body not labelled `message/rfc822`: `415`;
 *  5. a body over `SOVRIUM_EMAIL_INBOUND_MAX_BYTES`, declared or streamed: `413`, the
 *     stream stopped at the limit;
 *  6. bytes that are not a message: `400`.
 *
 * Past them the message is accepted, `202`, started or skipped
 * (`receive-inbound-email.ts`), and its run goes on after the answer.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { loadPausedAutomationNames } from '@/application/use-cases/automations/paused-automation-names'
import { receiveInboundEmail } from '@/application/use-cases/automations/receive-inbound-email'
import {
  buildEnvLookup,
  resolveSecretInString,
} from '@/application/use-cases/automations/resolve-env-vars'
import { inboundEmailRelayResponseSchema } from '@/domain/models/api/automations/ingest/inbound-email'
import { triggerOfType } from '@/domain/models/app/automations/trigger-entries-service'
import { resolveInboundEmailBounds } from '@/domain/models/process-env/inbound-email'
import { getRequestRateLimitKey } from '@/presentation/api/middleware/client-ip'
import { constantTimeEqual } from '@/presentation/api/runtime/constant-time-equal'
import { readAtMost } from '@/presentation/api/runtime/request-body'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import {
  recordRelayRefusal,
  relayBudgetSpent,
  relayGuessesExhausted,
  relayNotAMessage,
  relayNotFound,
  relayPaused,
  relayTooLarge,
  relayUnsupportedMediaType,
} from './inbound-email-refusals'
import type { App } from '@/domain/models/app'
import type { EmailTrigger } from '@/domain/models/app/automations/trigger'
import type { Context } from 'hono'

type Automation = NonNullable<App['automations']>[number]

/** A live email relay, its token checked. */
interface OpenedRelay {
  readonly automation: Automation
  readonly trigger: EmailTrigger
}

const BEARER = 'Bearer '

/** The automation behind `name` when it is an enabled email relay; else nothing. */
const emailRelayOf = (app: App, name: string | undefined): OpenedRelay | undefined => {
  const automation = app.automations?.find((candidate) => candidate.name === name)
  if (automation === undefined || automation.enabled === false) return undefined
  const trigger = triggerOfType(automation, 'email')
  return trigger?.source.type === 'relay' ? { automation, trigger } : undefined
}

/** Whether the request's bearer is the relay's token, compared in constant time. */
const carriesToken = (c: Context, app: App, trigger: EmailTrigger): boolean => {
  const expected = resolveSecretInString(
    trigger.source.token,
    buildEnvLookup(app.env, requestEnv(c))
  )
  const header = c.req.header('Authorization') ?? ''
  if (expected === '' || !header.startsWith(BEARER)) return false
  return constantTimeEqual(header.slice(BEARER.length), expected)
}

/** The relay this request may open, or the refusal it is answered (`404`, or `429` past the budget). */
const openRelay = (c: Context, app: App): OpenedRelay | Response => {
  const relay = emailRelayOf(app, c.req.param('name'))
  if (relay !== undefined && carriesToken(c, app, relay.trigger)) return relay
  const address = getRequestRateLimitKey(c)
  const retryAfter = relayBudgetSpent(app, address)
  if (retryAfter !== undefined) return relayGuessesExhausted(c, retryAfter)
  recordRelayRefusal(app, address)
  return relayNotFound(c)
}

/** The media type of the request, without its parameters. */
const mediaTypeOf = (c: Context): string =>
  (c.req.header('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? ''

/** The body, read up to the operator's message bound; a `413` or `415` when it cannot be. */
const readMessage = (c: Context) =>
  Effect.gen(function* () {
    if (mediaTypeOf(c) !== 'message/rfc822') return relayUnsupportedMediaType(c)
    const limit = resolveInboundEmailBounds(yield* ProcessEnv).messageBytes
    if (Number(c.req.header('content-length') ?? '0') > limit) return relayTooLarge(c)
    // effect-promise: total -- a body the client stopped sending is read as an empty message.
    const bytes = yield* Effect.promise(() =>
      readAtMost(c.req.raw.body, limit).catch(() => new Uint8Array(0))
    )
    return bytes === undefined ? relayTooLarge(c) : bytes
  })

/** One relay request, gated, read and received. */
const relayResponse = (c: Context, app: App) =>
  Effect.gen(function* () {
    const relay = openRelay(c, app)
    if (relay instanceof Response) return relay
    const paused = yield* loadPausedAutomationNames
    if (paused.has(relay.automation.name)) return relayPaused(c)
    const bytes = yield* readMessage(c)
    if (bytes instanceof Response) return bytes
    const outcome = yield* receiveInboundEmail({ app, ...relay, bytes }).pipe(
      Effect.catchTag('InboundMailNotAMessage', () => Effect.void)
    )
    return outcome === undefined
      ? relayNotAMessage(c)
      : shapedJson(c, outcome, inboundEmailRelayResponseSchema, 202)
  })

export function handleInboundEmail(c: Context, app: App): Promise<Response> {
  return runHandlerEffect(c, answerFailures(c, relayResponse(c, app)))
}
