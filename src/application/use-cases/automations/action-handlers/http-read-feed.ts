/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Schema, Struct } from 'effect'
import { OutboundHttp } from '@/application/ports/services/outbound-http'
import { HttpReadFeedActionSchema } from '@/domain/models/app/automations/actions/http'
import { readFeedBytes } from '@/domain/models/app/automations/actions/http/feed-read-service'
import { resolveAutomationMaxStepOutputBytes } from '@/domain/models/process-env/automation-run-ceilings'
import { decodedHandler } from './decoded-handler'
import { httpStatusFailure } from './http-failure'
import { unansweredWebRead } from './http-web-failure'
import { outboundRequestSite } from './outbound-refusal-log'
import { actionAttributes, runEnvOf } from './shared'
import type { ActionOutcome } from './shared'
import type { OutboundResponse } from '@/application/ports/services/outbound-http'

/**
 * `http/readFeed` — an RSS or Atom feed fetched through the guarded egress and
 * answered as `{ url, title, link, count, items, truncated? }`, each item
 * `{ id, title, link, published, updated, summary, author }`.
 *
 * Outbound exactly as `http/readPage`: the egress allow-list and proxy, the
 * private-address rule judged on every hop (at most five redirects), ONE
 * abort deadline of `timeout` for the whole read, body included, and the
 * global private-outbound lift (`SOVRIUM_ALLOW_PRIVATE_OUTBOUND`) not applied
 * (a feed address usually comes from run data): only a host and port
 * `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists may be private. The request
 * carries no credential. A host the step cannot reach fails with one message,
 * whatever the cause. The body is read no further than `maxBytes` of its
 * DECODED bytes, and a feed past it fails the step. The XML is read under
 * `data/parseXml`'s rules (`feed-read-service.ts`): a DOCTYPE is refused,
 * nothing is expanded, and a link in the feed is data, never fetched.
 *
 * A refusal names the step and the bound, the status or the type, and never
 * quotes the feed.
 */

/** The default size a feed may reach: 1 MiB. */
const DEFAULT_FEED_MAX_BYTES = 1_048_576

/** The default number of items answered. */
const DEFAULT_FEED_MAX_ITEMS = 100

/** The default abort deadline: 15 s. */
const DEFAULT_FEED_TIMEOUT_MS = 15_000

/**
 * The step's settings as dispatched: the schema's bounds, and the filled-in
 * `url`, which a whole template may fill with a value of another type
 * (refused below as not text).
 */
const HttpReadFeedSettings = Schema.Struct({
  type: HttpReadFeedActionSchema.fields.type,
  operator: HttpReadFeedActionSchema.fields.operator,
  props: HttpReadFeedActionSchema.fields.props.mapFields(
    Struct.assign({ url: Schema.optional(Schema.Unknown) })
  ),
})

const failed = (step: string, reason: string): ActionOutcome => ({
  status: 'failure',
  error: `http/readFeed '${step}': ${reason}`,
})

/** The step's outcome from the final answer. */
const answeredFeed = (
  step: string,
  response: OutboundResponse,
  bounds: { readonly maxBytes: number; readonly maxItems: number; readonly maxOutputBytes: number }
): ActionOutcome => {
  if (!response.ok) {
    // The status, never the body: an error page is the server's text.
    const answered = httpStatusFailure(response.status, '', {
      response: { status: response.status },
    })
    return {
      ...answered,
      error: `http/readFeed '${step}': the feed answered ${answered.error ?? ''}`,
    }
  }
  if (response.truncated) {
    return failed(step, `the feed is larger than maxBytes (${String(bounds.maxBytes)} bytes)`)
  }
  const read = readFeedBytes(response.body, response.headers.get('content-type'), {
    ...bounds,
    url: response.url,
  })
  if (!read.ok) return failed(step, read.reason)
  return {
    status: 'success',
    output: {
      url: response.url,
      title: read.title,
      link: read.link,
      count: read.items.length,
      items: read.items,
      ...(read.truncated ? { truncated: true } : {}),
    },
  }
}

export const handleHttpReadFeed = decodedHandler(
  HttpReadFeedSettings,
  (action, _app, automation, runContext) =>
    Effect.gen(function* () {
      const { props } = action
      if (typeof props.url !== 'string' || props.url.trim() === '') {
        return failed(action.name, 'the url is empty or not text')
      }
      const maxBytes = props.maxBytes ?? DEFAULT_FEED_MAX_BYTES
      const timeoutMs = props.timeout ?? DEFAULT_FEED_TIMEOUT_MS
      const { guardedFetch } = yield* OutboundHttp
      const url = props.url.trim()
      const sent = yield* Effect.result(
        guardedFetch(
          url,
          {
            method: 'GET',
            headers: {
              Accept:
                'application/rss+xml, application/atom+xml, application/rdf+xml, application/xml;q=0.9, text/xml;q=0.9',
            },
          },
          { timeoutMs, maxBodyBytes: maxBytes, wholeDeadline: true, listedPrivateHostsOnly: true }
        )
      )
      const unanswered = {
        label: `http/readFeed '${action.name}'`,
        host: URL.parse(url)?.hostname ?? 'the feed',
        timeoutMs,
        site: outboundRequestSite(action, automation, runContext),
      }
      if (sent._tag === 'Failure') {
        return yield* unansweredWebRead({ ...unanswered, failure: { cause: sent.failure.cause } })
      }
      if (!sent.success.ok)
        return yield* unansweredWebRead({ ...unanswered, failure: sent.success })
      return answeredFeed(action.name, sent.success.response, {
        maxBytes,
        maxItems: props.maxItems ?? DEFAULT_FEED_MAX_ITEMS,
        maxOutputBytes: resolveAutomationMaxStepOutputBytes(yield* runEnvOf(runContext)),
      })
    }).pipe(
      Effect.withSpan('automations.handle-http-read-feed', { attributes: actionAttributes(action) })
    )
)
