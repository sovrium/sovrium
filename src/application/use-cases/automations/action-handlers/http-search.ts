/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Schema, Struct } from 'effect'
import { OutboundHttp, outboundText } from '@/application/ports/services/outbound-http'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { HttpSearchActionSchema } from '@/domain/models/app/automations/actions/http'
import {
  DEFAULT_SEARCH_LIMIT,
  searchQueryRefusal,
  searchResultsOf,
} from '@/domain/models/app/automations/actions/http/search-results-service'
import {
  parseSovriumSearchUrl,
  SOVRIUM_SEARCH_URL_VAR,
} from '@/domain/models/process-env/search-service'
import { decodedHandler } from './decoded-handler'
import { httpStatusFailure } from './http-failure'
import { refusedFailure, unansweredFailure } from './http-web-failure'
import { outboundRequestSite } from './outbound-refusal-log'
import { actionAttributes } from './shared'
import type { ActionOutcome } from './shared'

/**
 * `http/search` — the query sent to the search service the operator names in
 * `SOVRIUM_SEARCH_URL` (`GET <url>/search?q=…&format=json`), its results
 * answered as `{ results: [{ title, url, snippet }], count }`.
 *
 * The service is reached through the guarded egress like any `http` step,
 * with no exemption: the egress allow-list and proxy, the private-address
 * rule and its two lifts, every redirect judged. The call is aborted after
 * {@link SEARCH_TIMEOUT_MS} and its answer read no further than
 * {@link SEARCH_ANSWER_MAX_BYTES}. A refusal names the step and the bound, the
 * status or the variable, and never quotes the query or the answer.
 */

/** The abort deadline of one call to the search service. */
const SEARCH_TIMEOUT_MS = 10_000

/** How much of the service's answer is read: 1 MiB. */
const SEARCH_ANSWER_MAX_BYTES = 1_048_576

/**
 * The step's settings as dispatched: the schema's `limit` and `language`,
 * and the filled-in `query`, which a whole template may fill with a value of
 * another type (refused below as not text, never quoted).
 */
const HttpSearchSettings = Schema.Struct({
  type: HttpSearchActionSchema.fields.type,
  operator: HttpSearchActionSchema.fields.operator,
  props: HttpSearchActionSchema.fields.props.mapFields(
    Struct.assign({ query: Schema.optional(Schema.Unknown) })
  ),
})

const failed = (step: string, reason: string): ActionOutcome => ({
  status: 'failure',
  error: `http/search '${step}': ${reason}`,
})

/** The query as text, or why it cannot be sent. */
const queryOf = (value: unknown): { readonly query: string } | { readonly refusal: string } => {
  if (value === undefined || value === null) return queryOf('')
  if (typeof value === 'number' || typeof value === 'boolean') return queryOf(String(value))
  if (typeof value !== 'string') return { refusal: 'the query is not text' }
  const refusal = searchQueryRefusal(value)
  return refusal === undefined ? { query: value } : { refusal }
}

/** The service's address for `query`, from its base URL. */
const searchAddress = (base: string, query: string, language: string | undefined): string => {
  const url = new URL(`${base}/search`)
  url.searchParams.set('q', query)
  url.searchParams.set('format', 'json')
  if (language !== undefined) url.searchParams.set('language', language)
  return url.href
}

/** The answer's JSON, or `undefined` when it is not JSON (its text is never echoed). */
const parsedJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/** The step's outcome from the service's answer. */
const answeredSearch = (
  step: string,
  response: { readonly status: number; readonly truncated: boolean; readonly ok: boolean },
  text: string,
  limit: number
): ActionOutcome => {
  if (!response.ok) {
    // The status, never the answer: the service's text is not the step's to repeat.
    const answered = httpStatusFailure(response.status, '', {
      response: { status: response.status },
    })
    return {
      ...answered,
      error: `http/search '${step}': the search service answered ${answered.error ?? ''}`,
    }
  }
  if (response.truncated) {
    return failed(
      step,
      `the search service answered more than 1 MiB (${String(SEARCH_ANSWER_MAX_BYTES)} bytes)`
    )
  }
  const json = parsedJson(text)
  if (json === undefined) return failed(step, 'the search service did not answer JSON')
  const reading = searchResultsOf(json, limit)
  if (!reading.ok) return failed(step, reading.reason)
  return { status: 'success', output: { results: reading.value, count: reading.value.length } }
}

/** The search service's base URL, or why there is none. */
const serviceBase = (
  env: Readonly<Record<string, string | undefined>>
): { readonly base: string } | { readonly refusal: string } => {
  try {
    const base = parseSovriumSearchUrl(env)
    return base === undefined
      ? { refusal: `no search service is configured; set ${SOVRIUM_SEARCH_URL_VAR}` }
      : { base }
  } catch {
    return { refusal: `${SOVRIUM_SEARCH_URL_VAR} is not an http or https URL` }
  }
}

export const handleHttpSearch = decodedHandler(
  HttpSearchSettings,
  (action, _app, automation, runContext) =>
    Effect.gen(function* () {
      const { props } = action
      const query = queryOf(props.query)
      if ('refusal' in query) return failed(action.name, query.refusal)
      const service = serviceBase(yield* ProcessEnv)
      if ('refusal' in service) return failed(action.name, service.refusal)
      const { guardedFetch } = yield* OutboundHttp
      const address = searchAddress(service.base, query.query, props.language)
      const sent = yield* Effect.result(
        guardedFetch(
          address,
          { method: 'GET', headers: { Accept: 'application/json' } },
          { timeoutMs: SEARCH_TIMEOUT_MS, maxBodyBytes: SEARCH_ANSWER_MAX_BYTES }
        )
      )
      const label = `http/search '${action.name}'`
      if (sent._tag === 'Failure') {
        return unansweredFailure(label, sent.failure.cause, SEARCH_TIMEOUT_MS)
      }
      if (!sent.success.ok) {
        return yield* refusedFailure(
          label,
          sent.success,
          outboundRequestSite(action, automation, runContext)
        )
      }
      const { response } = sent.success
      return answeredSearch(
        action.name,
        response,
        outboundText(response),
        props.limit ?? DEFAULT_SEARCH_LIMIT
      )
    }).pipe(
      Effect.withSpan('automations.handle-http-search', { attributes: actionAttributes(action) })
    )
)
