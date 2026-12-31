/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { classifyEgressFailure } from '@/infrastructure/egress/egress-failure'
import { blockedRequestFailure, requestFailure } from './http-failure'
import { logOutboundRefusal, type OutboundRequestSite } from './outbound-refusal-log'
import type { ActionOutcome } from './shared'
import type { OutboundFetchResult } from '@/application/ports/services/outbound-http'

/**
 * How the `http/search`, `http/readPage` and `http/readFeed` steps fail when their request
 * gets no answer or is refused by the outbound guard: the failure an `http`
 * step reports (its `error.code`, its retry decision, its rejection for a
 * script), with an error that names the step first.
 */

/** A failure whose error and `output.error.message` both say `reason`, after the step's label. */
const relabelled = (
  outcome: ActionOutcome,
  label: string,
  code: string,
  reason: string
): ActionOutcome => ({
  ...outcome,
  error: `${label}: ${reason}`,
  output: { error: { code, message: reason } },
})

/**
 * Sent and unanswered. A deadline reached is said as the bound itself, in
 * milliseconds; any other transport failure keeps the transport's own words.
 */
export const unansweredFailure = (
  label: string,
  cause: unknown,
  timeoutMs: number
): ActionOutcome => {
  const unanswered = requestFailure(cause)
  const code = classifyEgressFailure(cause)
  const reason =
    code === 'timeout'
      ? `no answer within the timeout (${String(timeoutMs)} ms), so the request was aborted`
      : (unanswered.error ?? 'the request failed')
  return relabelled(unanswered, label, code, reason)
}

/** Refused by the outbound guard: nothing was sent. Logged once, by host, against its step. */
export const refusedFailure = (
  label: string,
  refused: Extract<OutboundFetchResult, { ok: false }>,
  site: OutboundRequestSite
): Effect.Effect<ActionOutcome> =>
  logOutboundRefusal(refused, site).pipe(
    Effect.as(
      relabelled(
        blockedRequestFailure(refused.message, refused.reason),
        label,
        'blocked',
        `blocked by the outbound guard, ${refused.message}`
      )
    ),
    Effect.withSpan('automations.http-web-refused-request')
  )

/** The guard's refusals that say something of the network: answered as an unreachable host. */
const NETWORK_REFUSALS: ReadonlySet<string> = new Set(['private-host', 'localhost', 'link-local'])

/** The transport failures that say something of the network: answered as an unreachable host. */
const NETWORK_FAILURES: ReadonlySet<string> = new Set(['dns', 'connection'])

/**
 * One failure for a host a web read could not reach, naming it, whatever the
 * cause. Only its retry differs, unseen: a refusal of the guard fails the same
 * way on every try, a transport failure may not.
 */
const unreachable = (label: string, host: string, refused: boolean): ActionOutcome => ({
  status: 'failure',
  error: `${label}: ${host} could not be reached (a name that does not resolve, a host refusing the connection, or a private, loopback or blocked address)`,
  output: { error: { code: 'unreachable', message: `${host} could not be reached` } },
  ...(refused ? { retryable: false } : {}),
})

/**
 * The outcome of a web read (`http/readPage`, `http/readFeed`) when no answer
 * came back: a host it could not reach (a transport failure or a guard
 * refusal that says something of the network) in one message, so a failure
 * tells nothing of the network behind it, any other refusal or failure in
 * its own words.
 */
const unansweredOutcome = (input: {
  readonly label: string
  readonly host: string
  readonly timeoutMs: number
  readonly site: OutboundRequestSite
  readonly failure: { readonly cause: unknown } | Extract<OutboundFetchResult, { ok: false }>
}): Effect.Effect<ActionOutcome> => {
  const { label, failure } = input
  if ('cause' in failure) {
    return Effect.succeed(
      NETWORK_FAILURES.has(classifyEgressFailure(failure.cause))
        ? unreachable(label, input.host, false)
        : unansweredFailure(label, failure.cause, input.timeoutMs)
    )
  }
  if (!NETWORK_REFUSALS.has(failure.reason)) return refusedFailure(label, failure, input.site)
  // Logged as every refusal of the guard is, by host, against its step.
  return logOutboundRefusal(failure, input.site).pipe(
    Effect.as(unreachable(label, failure.host ?? input.host, true))
  )
}

export const unansweredWebRead = (
  input: Parameters<typeof unansweredOutcome>[0]
): Effect.Effect<ActionOutcome> =>
  unansweredOutcome(input).pipe(Effect.withSpan('automations.http-web-unanswered-read'))
