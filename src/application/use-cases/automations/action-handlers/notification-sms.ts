/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Clock, Effect } from 'effect'
import { HourlySendCounts } from '@/application/ports/services/hourly-send-counts'
import { OutboundHttp, outboundText } from '@/application/ports/services/outbound-http'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  smsBodyRefusal,
  smsGatewayRequest,
  smsMessageIdOf,
  smsRecipientsOf,
} from '@/domain/models/app/automations/actions/notification/sms-message-service'
import {
  DEFAULT_SMS_PER_HOUR,
  isAllowedSmsDestination,
  parseSmsAllowedCountryCodes,
  parseSmsGateway,
  parseSovriumAutomationSmsPerHour,
  SMS_ALLOWED_COUNTRY_CODES_VAR,
  SMS_GATEWAY_ANSWER_MAX_BYTES,
  SMS_GATEWAY_TIMEOUT_MS,
  SMS_GATEWAY_URL_VAR,
  SOVRIUM_AUTOMATION_SMS_PER_HOUR_VAR,
  type SmsGateway,
} from '@/domain/models/process-env/sms-gateway'
import { isKnownUnsent } from '@/infrastructure/egress/egress-failure'
import { reserveHourlySends } from '../hourly-send-ceiling'
import { typedOwnProp } from './document/run'
import { httpStatusFailure } from './http-failure'
import { refusedFailure, unansweredFailure } from './http-web-failure'
import { outboundRequestSite } from './outbound-refusal-log'
import { actionAttributes, stringProp } from './shared'
import type { ActionHandler, ActionOutcome, ActionRunContext, AutomationContext } from './shared'

/**
 * `notification/sms` — one text message per recipient of `to`, through the
 * SMS gateway the operator configures in the environment (`SMS_GATEWAY_*`).
 *
 * Everything is refused before anything is sent: the recipients and the text
 * (`sms-message-service.ts`), a missing gateway, a destination outside the
 * calling codes the operator lists (`SMS_ALLOWED_COUNTRY_CODES`, none when
 * unset), and the hourly ceiling of the automation
 * (`SOVRIUM_AUTOMATION_SMS_PER_HOUR`), which grants the whole step or none of
 * it: a text message is the step's whole effect, so half a batch would be a
 * silent partial failure. The ceiling is counted per server, from its start
 * (`HourlySendCounts`). A number written twice is texted, and counted, once.
 *
 * A message is the one effect a retry cannot undo, so the step is retried
 * (`retry`, the automation's own included) only when the gateway was never
 * reached: the name did not resolve, the connection was refused, the TLS
 * handshake failed, or the guard or the egress allow-list refused the address
 * (`isKnownUnsent`). Once the
 * request may have been written — a message accepted, a status answered, a
 * timeout, a connection lost on the way, a body unread after the status line —
 * the step fails saying how many of how many were sent and that it was not
 * retried, and a transport failure says the gateway may have taken it.
 *
 * Each message goes through the guarded egress like any `http` step — the
 * egress allow-list and proxy, the private-address rule and its two lifts —
 * with a 10 s abort, and a redirect is NOT followed: a gateway answering 3xx
 * fails the step naming the status, as any status outside 2xx does. The
 * credentials come from the environment only and travel in headers; no error,
 * output or span names a number, the text or a credential. The output is
 * `{ sent, ids }`.
 */

/** The abort deadline of one call to the gateway. */
const GATEWAY_TIMEOUT_MS = SMS_GATEWAY_TIMEOUT_MS

/** How much of the gateway's answer is read: a message resource or an error, both small. */
const GATEWAY_ANSWER_MAX_BYTES = SMS_GATEWAY_ANSWER_MAX_BYTES

const failed = (step: string, reason: string): ActionOutcome => ({
  status: 'failure',
  error: `notification/sms '${step}': ${reason}`,
})

/** The configured gateway, or why there is none (boot already refused a malformed one). */
const gatewayOf = (
  env: Readonly<Record<string, string | undefined>>
): { readonly gateway: SmsGateway } | { readonly refusal: string } => {
  try {
    const gateway = parseSmsGateway(env)
    return gateway === undefined
      ? { refusal: `no SMS gateway is configured; set ${SMS_GATEWAY_URL_VAR}` }
      : { gateway }
  } catch {
    return { refusal: `the SMS gateway settings are malformed; check ${SMS_GATEWAY_URL_VAR}` }
  }
}

/** The destinations the instance may text, or why none (boot already refused a malformed list). */
const destinationsOf = (env: Readonly<Record<string, string | undefined>>) => {
  try {
    return parseSmsAllowedCountryCodes(env)
  } catch {
    return undefined
  }
}

/** Why a recipient may not be texted from this instance, or `undefined` when all may. */
const destinationRefusal = (
  env: Readonly<Record<string, string | undefined>>,
  numbers: readonly string[]
): string | undefined => {
  const allowed = destinationsOf(env)
  if (allowed === undefined) {
    return `no destination is allowed to be texted; set ${SMS_ALLOWED_COUNTRY_CODES_VAR}`
  }
  const outside = numbers.findIndex((number) => !isAllowedSmsDestination(allowed, number))
  return outside === -1
    ? undefined
    : `recipient ${String(outside + 1)} is outside the calling codes ${SMS_ALLOWED_COUNTRY_CODES_VAR} allows; none was sent`
}

/** The automation's hourly ceiling; a malformed value (refused at boot) reads as the default. */
const ceilingOf = (env: Readonly<Record<string, string | undefined>>): number => {
  try {
    return parseSovriumAutomationSmsPerHour(env)
  } catch {
    return DEFAULT_SMS_PER_HOUR
  }
}

/**
 * Whether the gateway saw the request that stopped the step: `never` (nothing
 * was sent), `answered` (it answered a status), `unknown` (it may have taken
 * the message).
 */
type Reached = 'never' | 'answered' | 'unknown'

/** What is sent so far, and the outcome that stopped the rest when one did. */
interface Sending {
  readonly sent: number
  readonly ids: readonly string[]
  readonly stopped?: { readonly outcome: ActionOutcome; readonly reached: Reached }
}

/** Text one recipient: the gateway's id, or the outcome that fails the step. */
const sendOne = (input: {
  readonly gateway: SmsGateway
  readonly to: string
  readonly body: string
  readonly position: number
  readonly label: string
  readonly site: ReturnType<typeof outboundRequestSite>
}) =>
  Effect.gen(function* () {
    const { guardedFetch } = yield* OutboundHttp
    const request = smsGatewayRequest(input.gateway, input.to, input.body)
    const where = `${input.label} (recipient ${String(input.position)})`
    const sent = yield* Effect.result(
      guardedFetch(
        request.url,
        { method: 'POST', headers: request.headers, body: request.body },
        {
          timeoutMs: GATEWAY_TIMEOUT_MS,
          maxBodyBytes: GATEWAY_ANSWER_MAX_BYTES,
          bodyCarriesSecret: true,
          followRedirects: false,
        }
      )
    )
    if (sent._tag === 'Failure') {
      const { cause } = sent.failure
      const outcome = unansweredFailure(where, cause, GATEWAY_TIMEOUT_MS)
      return { stopped: { outcome, reached: isKnownUnsent(cause) ? 'never' : 'unknown' } } as const
    }
    if (!sent.success.ok) {
      const outcome = yield* refusedFailure(where, sent.success, input.site)
      return { stopped: { outcome, reached: 'never' } } as const
    }
    const { response } = sent.success
    if (!response.ok) {
      // The status, never the answer: the gateway's text may echo the message.
      const answered = httpStatusFailure(response.status, '', {
        response: { status: response.status },
      })
      const outcome = {
        ...answered,
        error: `${where}: the SMS gateway answered ${answered.error ?? ''}`,
      }
      return { stopped: { outcome, reached: 'answered' } } as const
    }
    return { id: smsMessageIdOf(outboundText(response)) } as const
  })

/** Text every recipient in order, stopping at the first one the gateway does not take. */
const sendAll = (
  input: Omit<Parameters<typeof sendOne>[0], 'to' | 'position'>,
  numbers: readonly string[]
) =>
  Effect.reduce(
    numbers,
    (): Sending => ({ sent: 0, ids: [] }),
    (sending, to, index) =>
      sending.stopped !== undefined
        ? Effect.succeed(sending)
        : sendOne({ ...input, to, position: index + 1 }).pipe(
            Effect.map((one): Sending =>
              'stopped' in one
                ? { ...sending, stopped: one.stopped }
                : {
                    sent: sending.sent + 1,
                    ids: one.id === undefined ? sending.ids : [...sending.ids, one.id],
                  }
            )
          )
  )

/**
 * The step's outcome once every message is sent or one failed. Only a step
 * that never reached the gateway is retried: after a message was accepted, or
 * once the gateway may have seen the request, a retry would text again the
 * recipients already reached.
 */
const settled = (sending: Sending, total: number): ActionOutcome => {
  const { stopped, sent } = sending
  if (stopped === undefined) {
    return { status: 'success', output: { sent, ids: sending.ids } }
  }
  const { outcome, reached } = stopped
  const error = outcome.error ?? 'the message was not sent'
  const counted = `${String(sent)} of ${String(total)} sent`
  if (sent === 0 && reached === 'never') return { ...outcome, error: `${error}; ${counted}` }
  const unsure = reached === 'unknown' ? '; the gateway may have taken that message' : ''
  return { ...outcome, error: `${error}${unsure}; ${counted}, not retried`, retryable: false }
}

/**
 * What the step texts, checked before anything is reserved or sent: the
 * distinct numbers, the text and the gateway, or the reason it sends none.
 */
const checkedMessage = (
  props: Readonly<Record<string, unknown>>,
  env: Readonly<Record<string, string | undefined>>,
  runContext: ActionRunContext | undefined
):
  | { readonly refusal: string }
  | {
      readonly numbers: readonly string[]
      readonly body: string
      readonly gateway: SmsGateway
    } => {
  const recipients = smsRecipientsOf(typedOwnProp(props, 'to', runContext))
  if (!recipients.ok) return { refusal: recipients.reason }
  const body = stringProp(props, 'body')
  const bodyRefusal = smsBodyRefusal(body)
  if (bodyRefusal !== undefined) return { refusal: bodyRefusal }
  // An unset gateway is named before an unset list of destinations.
  const gateway = gatewayOf(env)
  if ('refusal' in gateway) return gateway
  const outside = destinationRefusal(env, recipients.numbers)
  if (outside !== undefined) return { refusal: outside }
  return { numbers: [...new Set(recipients.numbers)], body, gateway: gateway.gateway }
}

const sms = (
  action: Readonly<Record<string, unknown>>,
  automation: AutomationContext,
  runContext: ActionRunContext | undefined
) =>
  Effect.gen(function* () {
    const step = String(action['name'] ?? '')
    const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
    const env = yield* ProcessEnv
    const message = checkedMessage(props, env, runContext)
    if ('refusal' in message) return failed(step, message.refusal)
    const { numbers, body } = message
    const ceiling = ceilingOf(env)
    const nowMs = yield* Clock.currentTimeMillis
    const wanted = numbers.length
    const { textMessages } = yield* HourlySendCounts
    const granted = yield* reserveHourlySends(textMessages, {
      automation: automation.name,
      wanted,
      ceiling,
      nowMs,
      whole: true,
    })
    if (granted < wanted) {
      return failed(
        step,
        `${String(wanted)} message(s) would pass this automation's ceiling of ${String(ceiling)} text messages per hour (${SOVRIUM_AUTOMATION_SMS_PER_HOUR_VAR}); none was sent`
      )
    }
    const label = `notification/sms '${step}'`
    const sending = yield* sendAll(
      {
        gateway: message.gateway,
        body,
        label,
        site: outboundRequestSite({ name: step }, automation, runContext),
      },
      numbers
    )
    return settled(sending, wanted)
  })

export const handleNotificationSms: ActionHandler = (action, _app, automation, runContext) =>
  sms(action, automation, runContext).pipe(
    Effect.withSpan('automations.handle-notification-sms', { attributes: actionAttributes(action) })
  )
