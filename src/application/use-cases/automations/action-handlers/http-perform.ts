/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  AppSelfDispatch,
  type SelfDispatchMark,
} from '@/application/ports/services/app-self-dispatch'
import { MessageRun } from '@/application/ports/services/message-run'
import { OutboundHttp, outboundText } from '@/application/ports/services/outbound-http'
import { issuedCookieTokens } from '@/domain/kernel/sanitize/set-cookie-tokens'
import { parseJsonResponseBody } from '@/domain/kernel/url/json-response-body'
import { DEFAULT_MAX_CALL_DEPTH } from './automation'
import { blockedRequestFailure, httpStatusFailure, requestFailure } from './http-failure'
import { logOutboundRefusal, type OutboundRequestSite } from './outbound-refusal-log'
import type { ActionOutcome } from './shared'
import type { OutboundFetchResult } from '@/application/ports/services/outbound-http'
import type { RunReads } from '@/domain/models/app/automations/run-record-refs-service'

/**
 * The hard cap on a captured response body, in BYTES: the body is read up to
 * it and the rest is never downloaded, so a misbehaving upstream can neither
 * swell run-history memory nor hold the run open with an answer that never
 * ends. Hitting it is reported as `truncated` — past the cap the JSON parse of
 * the mutilated text fails, so no structured `body` is exposed, and nothing
 * else would distinguish that from an endpoint that genuinely returned nothing
 * (a wide Google Sheets `values.get` can pass the cap).
 */
const RESPONSE_BODY_CAP = 65_536

/** The services an outbound request of a step needs: the guarded egress, and the app's own origin. */
export type EgressRequirements = OutboundHttp | AppSelfDispatch

/** A request to the app's own origin one level past the limit: refused before its run starts. */
const selfCallTooDeep = (): ActionOutcome => {
  const error = `an http request to the app's own address exceeded the maximum call depth (${String(DEFAULT_MAX_CALL_DEPTH)})`
  return {
    status: 'failure',
    error,
    output: { dispatch: 'in-process', error: { code: 'blocked', message: error } },
    retryable: false,
    rejection: { code: 'blocked-host' },
  }
}

/** The outcome of a request answered in process says so (`dispatch`), success or failure. */
const answeredInProcess = (outcome: ActionOutcome): ActionOutcome => ({
  ...outcome,
  output: { ...outcome.output, dispatch: 'in-process' },
})

/**
 * What a request to the app's own origin tells the handler, on its `env`: the
 * depth of the run it may start, the asking run's record-event depth, the run
 * that asked, the chain's write-only ledger, which the run it starts shares
 * as an `automation:call` callee does, and the values the asking run holds
 * masked, which the run it starts masks in its own records.
 */
const selfDispatchMarkOf = (
  site: OutboundRequestSite,
  callDepth: number,
  fedReads: RunReads | undefined
): SelfDispatchMark => ({
  callDepth,
  // The run's own record-event depth: a record the request writes counts as
  // this run's write, one level deeper (never read from the step's headers).
  recordEventDepth: site.recordEventDepth ?? 0,
  caller: {
    automation: site.automation.name,
    runId: site.automation.runId,
    through: site.through ?? 0,
  },
  ledger: site.automation.writeOnly?.called,
  // What the run holds masked, handed to the run it starts so its records mask it too.
  ...(site.handed === undefined ? {} : { handed: site.handed() }),
  // What the run had read when it asked: the run the request starts is indexed against it.
  ...(fedReads === undefined ? {} : { fedReads }),
})

/**
 * What the asking run had read when it asked, resolved to refs before the
 * request is sent: the run it starts may outlast the runs those reads name.
 */
const fedReadsOf = (site: OutboundRequestSite): Effect.Effect<RunReads | undefined> => {
  const { fedReads } = site
  if (fedReads === undefined) return Effect.undefined
  // effect-promise: total -- the resolver answers the reads in memory on any failed read.
  return Effect.promise(fedReads)
}

/**
 * An answer of the app's own origin as the run may record it: no `set-cookie`,
 * and every session token it issued noted in the run's write-only ledger, so
 * the history masks it by value (in the body a sign-in answer carries it in,
 * too) while later steps still read it. Any other address's answer is never
 * passed here: it is recorded as received.
 */
const withoutOwnSession = (
  sent: OutboundFetchResult,
  site: OutboundRequestSite
): Effect.Effect<OutboundFetchResult> =>
  Effect.sync(() => {
    if (!sent.ok) return sent
    const { headers } = sent.response
    const tokens = issuedCookieTokens(headers.getSetCookie())
    // eslint-disable-next-line functional/no-expression-statements -- the chain's ledger (`write-only-values.ts`)
    if (tokens.length > 0) site.automation.writeOnly?.called.record(tokens)
    const kept = new Headers(
      [...headers.entries()].filter(([name]) => name.toLowerCase() !== 'set-cookie')
    )
    return { ...sent, response: { ...sent.response, headers: kept } }
  })

/** One `http/*` request, as the handler built it. */
export interface HttpRequestInput {
  readonly url: string
  readonly method: string
  readonly headers: Record<string, string>
  readonly body?: string | undefined
  readonly timeoutMs: number
  readonly credentialHeaders?: readonly string[] | undefined
  /** Where a refusal of the outbound guard is logged against. */
  readonly site: OutboundRequestSite
}

/** A sent request's answer as the step's outcome: `response`, plus a parsed `body` for JSON. */
const answeredOutcome = (sent: Extract<OutboundFetchResult, { ok: true }>): ActionOutcome => {
  const { response } = sent
  const { truncated } = response
  const body = outboundText(response)
  const responseHeaders: Readonly<Record<string, string>> = Object.fromEntries(
    response.headers.entries()
  )
  // `truncated` is emitted only when true: the envelope of an under-cap
  // response is its status, headers and body alone.
  const responseEnvelope = {
    status: response.status,
    headers: responseHeaders,
    body,
    ...(truncated ? { truncated: true } : {}),
  }
  // Expose a STRUCTURED, JSON-parsed `body` ALONGSIDE the raw-text
  // `response.body` so a later step can read a field via
  // `{{steps.X.body.<key>}}`. The raw text is at `{{steps.X.response.body}}`
  // either way. Non-JSON responses leave `parsedBody` undefined → only the
  // raw envelope is exposed.
  const parsedBody = parseJsonResponseBody(body, responseHeaders)
  const parsedBodyField = parsedBody !== undefined ? { body: parsedBody } : {}
  if (!response.ok) {
    return httpStatusFailure(response.status, body, {
      response: responseEnvelope,
      ...parsedBodyField,
    })
  }
  return { status: 'success', output: { response: responseEnvelope, ...parsedBodyField } }
}

/**
 * Perform an outbound HTTP request and surface the response as `output` so
 * subsequent steps can read it via `context.steps.<name>.response.{status,
 * headers, body}`. Used by every `http/*` operator.
 *
 * `body` is the already-serialised payload; callers (e.g. the POST handler)
 * own the encoding + Content-Type decision so this helper stays
 * method-agnostic.
 *
 * A request to the app's own origin (exactly `BASE_URL`'s) is answered in
 * process, through every check an outside request meets, one level of call
 * depth deeper; its output says `dispatch: 'in-process'`. Any other address
 * is sent through the guarded egress, unchanged.
 *
 * A refusal of the outbound guard fails the step with `error.code: 'blocked'`
 * and is logged once, at warning level, against the step it was made for.
 */
export const performHttpWithResponseOutput = (
  input: HttpRequestInput
): Effect.Effect<ActionOutcome, never, EgressRequirements> =>
  Effect.gen(function* () {
    const { url, method, headers, body: requestBody, timeoutMs, credentialHeaders } = input
    const selfDispatch = yield* AppSelfDispatch
    const own = selfDispatch.isOwnOrigin(url)
    const callDepth = (input.site.callDepth ?? 0) + 1
    if (own && callDepth > DEFAULT_MAX_CALL_DEPTH) return selfCallTooDeep()
    const { guardedFetch } = yield* OutboundHttp
    const init = { method, headers, ...(requestBody !== undefined ? { body: requestBody } : {}) }
    const limits = {
      timeoutMs,
      maxBodyBytes: RESPONSE_BODY_CAP,
      credentialHeaders: credentialHeaders ?? [],
    }
    // SSRF guard on the URL AND on every redirect hop: a misconfigured or
    // hostile target can't steer the http/* action handler to internal services.
    const outcome = yield* (
      own
        ? selfDispatch.send(url, init, {
            ...limits,
            mark: {
              ...selfDispatchMarkOf(input.site, callDepth, yield* fedReadsOf(input.site)),
              messageRunId: yield* MessageRun,
            },
          })
        : guardedFetch(url, init, limits)
    ).pipe(
      Effect.matchEffect({
        // Sent and unanswered: a timeout, an unresolved host, a refused or
        // reset connection, an untrusted certificate (`error.code`).
        onFailure: (failure) => Effect.succeed(requestFailure(failure.cause)),
        onSuccess: (sent) =>
          own
            ? withoutOwnSession(sent, input.site).pipe(
                Effect.flatMap((kept) => settledOutcome(kept, input.site))
              )
            : settledOutcome(sent, input.site),
      })
    )
    return own ? answeredInProcess(outcome) : outcome
  }).pipe(Effect.withSpan('automations.perform-http-request'))

/** The step's outcome from the answer, or from the refusal of the outbound guard. */
const settledOutcome = (
  sent: OutboundFetchResult,
  site: OutboundRequestSite
): Effect.Effect<ActionOutcome> => {
  if (sent.ok) return Effect.succeed(answeredOutcome(sent))
  // A refusal of the outbound guard: nothing was sent (`error.code: 'blocked'`).
  return logOutboundRefusal(sent, site).pipe(
    Effect.as(blockedRequestFailure(sent.message, sent.reason))
  )
}
