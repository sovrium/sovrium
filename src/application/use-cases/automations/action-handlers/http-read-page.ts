/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Schema, Struct } from 'effect'
import { OutboundHttp } from '@/application/ports/services/outbound-http'
import { HttpReadPageActionSchema } from '@/domain/models/app/automations/actions/http'
import { readPageBytes } from '@/domain/models/app/automations/actions/http/page-read-service'
import { decodedHandler } from './decoded-handler'
import { httpStatusFailure } from './http-failure'
import { unansweredWebRead } from './http-web-failure'
import { outboundRequestSite } from './outbound-refusal-log'
import { actionAttributes } from './shared'
import type { ActionOutcome } from './shared'
import type { OutboundResponse } from '@/application/ports/services/outbound-http'

/**
 * `http/readPage` — a web page fetched through the guarded egress and
 * answered as `{ url, status, title, text }`.
 *
 * The page is requested like an `http/get`, through the same guard: the
 * egress allow-list and proxy, the private-address rule, every redirect (at
 * most five) judged before it is followed, and ONE abort deadline of
 * `timeout` for the whole read, every hop and the body included. Its address
 * usually comes from run data, so the global private-outbound lift
 * (`SOVRIUM_ALLOW_PRIVATE_OUTBOUND`) does not apply: only a host and port
 * `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists may be private or loopback. A
 * host the step cannot reach fails with one message, whatever the cause (a
 * name that does not resolve, an address the private rule refuses, a host
 * refusing the connection), so a failure tells nothing of the network behind
 * it; the egress allow-list's refusal keeps its own. The body is read
 * no further than `maxBytes` of its DECODED bytes (`fetch` inflates a
 * compressed answer as it streams, and the cap counts what comes out), and a
 * page past it fails the step: a partial reading must not pass for the page.
 *
 * No request to the app's own origin is answered in process: a page is read
 * as a visitor would, over the network. A refusal names the step and the
 * bound, the status or the type, and never quotes the page.
 */

/** The default size a page may reach: 1 MiB. */
const DEFAULT_PAGE_MAX_BYTES = 1_048_576

/** The default abort deadline: 15 s. */
const DEFAULT_PAGE_TIMEOUT_MS = 15_000

/**
 * The step's settings as dispatched: the schema's `maxBytes` and `timeout`,
 * and the filled-in `url`, which a whole template may fill with a value of
 * another type (refused below as not text).
 */
const HttpReadPageSettings = Schema.Struct({
  type: HttpReadPageActionSchema.fields.type,
  operator: HttpReadPageActionSchema.fields.operator,
  props: HttpReadPageActionSchema.fields.props.mapFields(
    Struct.assign({ url: Schema.optional(Schema.Unknown) })
  ),
})

const failed = (step: string, reason: string): ActionOutcome => ({
  status: 'failure',
  error: `http/readPage '${step}': ${reason}`,
})

/** The step's outcome from the final answer. */
const answeredPage = (
  step: string,
  response: OutboundResponse,
  maxBytes: number
): ActionOutcome => {
  if (!response.ok) {
    // The status, never the page: a 404 page is the server's text.
    // Under `response`, as an http step keeps it: a top-level `status` would hide the step's own.
    const answered = httpStatusFailure(response.status, '', {
      response: { status: response.status },
    })
    return {
      ...answered,
      error: `http/readPage '${step}': the page answered ${answered.error ?? ''}`,
    }
  }
  if (response.truncated) {
    return failed(step, `the page is larger than maxBytes (${String(maxBytes)} bytes)`)
  }
  const read = readPageBytes(response.body, response.headers.get('content-type'))
  if (!read.ok) return failed(step, read.reason)
  return {
    status: 'success',
    output: { url: response.url, status: response.status, title: read.title, text: read.text },
  }
}

export const handleHttpReadPage = decodedHandler(
  HttpReadPageSettings,
  (action, _app, automation, runContext) =>
    Effect.gen(function* () {
      const { props } = action
      if (typeof props.url !== 'string' || props.url.trim() === '') {
        return failed(action.name, 'the url is empty or not text')
      }
      const maxBytes = props.maxBytes ?? DEFAULT_PAGE_MAX_BYTES
      const timeoutMs = props.timeout ?? DEFAULT_PAGE_TIMEOUT_MS
      const { guardedFetch } = yield* OutboundHttp
      const url = props.url.trim()
      const sent = yield* Effect.result(
        guardedFetch(
          url,
          {
            method: 'GET',
            headers: {
              Accept: 'text/html, application/xhtml+xml, text/plain;q=0.9',
            },
          },
          { timeoutMs, maxBodyBytes: maxBytes, wholeDeadline: true, listedPrivateHostsOnly: true }
        )
      )
      const unanswered = {
        label: `http/readPage '${action.name}'`,
        host: URL.parse(url)?.hostname ?? 'the page',
        timeoutMs,
        site: outboundRequestSite(action, automation, runContext),
      }
      if (sent._tag === 'Failure') {
        return yield* unansweredWebRead({ ...unanswered, failure: { cause: sent.failure.cause } })
      }
      if (sent.success.ok) return answeredPage(action.name, sent.success.response, maxBytes)
      return yield* unansweredWebRead({ ...unanswered, failure: sent.success })
    }).pipe(
      Effect.withSpan('automations.handle-http-read-page', { attributes: actionAttributes(action) })
    )
)
