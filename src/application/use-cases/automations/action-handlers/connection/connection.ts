/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Duration, Effect, Schema } from 'effect'
import {
  OutboundHttp,
  outboundText,
  type OutboundResponse,
} from '@/application/ports/services/outbound-http'
import { parseJsonOr } from '@/domain/kernel/format/json-text'
import { HTTP_REQUEST_TIMEOUT_MS } from '@/domain/kernel/time/timeouts'
import { ConnectionCallActionSchema } from '@/domain/models/app/automations/actions/connection'
import { resolveBaseUrl } from '@/domain/models/app/connections/connection-base-url-service'
import { connectionHeaderRefusal, resolveConnectionHeaders, withAuthQuery } from '../auth-headers'
import { decodedHandler } from '../decoded-handler'
import {
  logOutboundRefusal,
  outboundRequestSite,
  type OutboundRequestSite,
} from '../outbound-refusal-log'
import { actionAttributes } from '../shared'
import { starterFileGate } from '../starter-file-gate'
import { withWholeFileParams } from './file-read'
import { firstPageUrl, itemsOf, nextPageUrl, type PagePosition } from './pagination'
import { retryAfterMs, type OperationRequest } from './request'
import { buildCallRequest } from './written-body'
import type { DecodedAction } from '../decoded-handler'
import type { ActionOutcome } from '../shared'
import type { App } from '@/domain/models/app'
import type { ConnectionOperation, OperationPagination } from '@/domain/models/app/connections'

/**
 * `connection/call` — call an operation declared on a connection.
 *
 * The operation names the endpoint once (method, path, typed parameters,
 * pagination); the step names the operation and passes values. This handler
 * places and encodes each value (see `connection-request.ts`), authenticates
 * through the connection exactly as the `http` actions do — static headers for
 * apiKey / basic / bearer, the stored and refreshed token for oauth2 — and
 * answers:
 *
 * - `data`: the decoded body; with `paginate`, the items of every page read,
 *   concatenated in order;
 * - `response`: `{ status, headers }` of the last answer.
 *
 * A non-2xx answer FAILS the step, naming the operation and the status: an
 * error body in `data` of a "completed" step is exactly what an operator
 * cannot see. A 429 or 503 carrying `Retry-After` is retried after the delay
 * the service asked for (up to {@link MAX_RATE_LIMIT_RETRIES} times, never
 * waiting longer than {@link MAX_RETRY_AFTER_MS}); every request passes the
 * same outbound-address guard and per-request timeout as the `http` actions.
 */

/** How many times one page is retried after a rate-limit answer. */
const MAX_RATE_LIMIT_RETRIES = 3

/** The longest `Retry-After` honoured; a longer ask fails the step instead of wedging the run. */
const MAX_RETRY_AFTER_MS = 60_000

/** The largest response body read, in bytes, per page — past it the step fails rather than truncating JSON. */
const RESPONSE_BODY_LIMIT = 5 * 1024 * 1024

/** Hard stop for `paginate: all`, so a service that always names a next page cannot loop forever. */
const MAX_PAGES = 1000

/** A request that never produced an answer: blocked address, timeout, network error. */
class ConnectionCallError extends Data.TaggedError('ConnectionCallError')<{
  readonly message: string
}> {}

/** One answer, decoded. */
interface PageAnswer {
  readonly oversize: boolean
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: unknown
  readonly retryAfter: string | null
  readonly link: string | null
}

const decodeBody = (text: string): unknown => {
  if (text === '') return undefined
  return parseJsonOr(text, text)
}

const readAnswer = (response: OutboundResponse): PageAnswer => ({
  oversize: response.truncated,
  status: response.status,
  headers: Object.fromEntries(response.headers.entries()),
  body: response.truncated ? undefined : decodeBody(outboundText(response)),
  retryAfter: response.headers.get('retry-after'),
  link: response.headers.get('link'),
})

/** Send one request, once. The outbound guard runs on the URL and every redirect hop. */
const sendOnce = (
  request: OperationRequest,
  timeoutMs: number,
  site: OutboundRequestSite
): Effect.Effect<PageAnswer, ConnectionCallError, OutboundHttp> =>
  OutboundHttp.use(({ guardedFetch }) =>
    guardedFetch(
      request.url,
      {
        method: request.method,
        headers: request.headers,
        ...(request.body !== undefined ? { body: request.body } : {}),
      },
      {
        timeoutMs,
        maxBodyBytes: RESPONSE_BODY_LIMIT,
        ...(request.credentialHeaders !== undefined
          ? { credentialHeaders: request.credentialHeaders }
          : {}),
      }
    )
  ).pipe(
    Effect.mapError(
      ({ cause }) =>
        new ConnectionCallError({ message: cause instanceof Error ? cause.message : String(cause) })
    ),
    Effect.flatMap((sent) =>
      sent.ok
        ? Effect.succeed(readAnswer(sent.response))
        : logOutboundRefusal(sent, site).pipe(
            Effect.andThen(Effect.fail(new ConnectionCallError({ message: sent.message })))
          )
    ),
    Effect.filterOrFail(
      (answer) => !answer.oversize,
      () =>
        new ConnectionCallError({
          message: `the response body exceeds ${String(RESPONSE_BODY_LIMIT)} bytes`,
        })
    )
  )

/** Send one request, waiting out a `Retry-After` on 429 / 503 and trying again. */
const sendWithRateLimitRetry = (
  request: OperationRequest,
  timeoutMs: number,
  site: OutboundRequestSite,
  retriesLeft: number = MAX_RATE_LIMIT_RETRIES
): Effect.Effect<PageAnswer, ConnectionCallError, OutboundHttp> =>
  sendOnce(request, timeoutMs, site).pipe(
    Effect.flatMap((answer) => {
      const limited = answer.status === 429 || answer.status === 503
      const delay = limited ? retryAfterMs(answer.retryAfter, Date.now()) : undefined
      if (delay === undefined || retriesLeft <= 0 || delay > MAX_RETRY_AFTER_MS) {
        return Effect.succeed(answer)
      }
      return Effect.sleep(Duration.millis(delay)).pipe(
        Effect.flatMap(() => sendWithRateLimitRetry(request, timeoutMs, site, retriesLeft - 1))
      )
    })
  )

interface CallResult {
  readonly answer: PageAnswer
  readonly items: readonly unknown[]
}

const isSuccessStatus = (status: number): boolean => status >= 200 && status < 300

const failedCall = (label: string, answer: PageAnswer): ActionOutcome => {
  const excerpt =
    typeof answer.body === 'string' ? answer.body : (JSON.stringify(answer.body) ?? '')
  const suffix = excerpt === '' ? '' : ` — ${excerpt.slice(0, 200)}`
  return {
    status: 'failure',
    error: `operation ${label} failed: HTTP ${String(answer.status)}${suffix}`,
    output: { response: { status: answer.status, headers: answer.headers }, data: answer.body },
  }
}

/**
 * Read pages until the last one or until `maxPages`, stopping — and handing
 * the failing answer back — at the first non-2xx.
 */
const readPages = (input: {
  readonly request: OperationRequest
  readonly pagination: OperationPagination
  readonly maxPages: number
  readonly timeoutMs: number
  readonly site: OutboundRequestSite
}): Effect.Effect<CallResult, ConnectionCallError, OutboundHttp> => {
  const { request, pagination, maxPages, timeoutMs, site } = input
  const step = (
    position: PagePosition,
    read: number,
    items: readonly unknown[]
  ): Effect.Effect<CallResult, ConnectionCallError, OutboundHttp> =>
    sendWithRateLimitRetry({ ...request, url: position.url }, timeoutMs, site).pipe(
      Effect.flatMap((answer) => {
        if (!isSuccessStatus(answer.status)) return Effect.succeed({ answer, items })
        const all = [...items, ...itemsOf(pagination, answer.body)]
        const next = read + 1 >= maxPages ? undefined : nextPageUrl(pagination, position, answer)
        if (next === undefined) return Effect.succeed({ answer, items: all })
        const offset =
          pagination.style === 'offset' ? position.offset + pagination.limit : position.offset
        return step({ url: next, page: position.page + 1, offset }, read + 1, all)
      })
    )
  const page = pagination.style === 'page' ? (pagination.startPage ?? 1) : 1
  return step({ url: firstPageUrl(pagination, request.url), page, offset: 0 }, 0, [])
}

type ConnectionWithOperations = {
  readonly name: string
  readonly type: string
  readonly baseUrl?: string | undefined
  readonly props: Record<string, unknown>
  readonly operations?: ReadonlyArray<ConnectionOperation> | undefined
}

const findOperation = (
  app: App,
  connectionName: string,
  operationName: string
):
  | { readonly connection: ConnectionWithOperations; readonly operation: ConnectionOperation }
  | { readonly error: string } => {
  const connections = (app.connections ?? []) as ReadonlyArray<ConnectionWithOperations>
  const connection = connections.find((candidate) => candidate.name === connectionName)
  if (connection === undefined) {
    return { error: `connection ${connectionName}: not found in app config` }
  }
  const operation = connection.operations?.find((candidate) => candidate.name === operationName)
  if (operation === undefined) {
    return { error: `connection ${connectionName}: operation '${operationName}' is not declared` }
  }
  return { connection, operation }
}

/**
 * The settings `connection/call` is dispatched with — its declared props, all
 * of them: none is a template whose filled-in value may change type. So a
 * `paginate` of 0 or 5000, or a `timeout` outside 1000-120000 ms, is refused
 * on every road the action comes by (see `../decoded-handler.ts`), where it
 * used to be quietly pulled into range.
 */
export const ConnectionCallSettings = Schema.Struct({
  type: ConnectionCallActionSchema.fields.type,
  operator: ConnectionCallActionSchema.fields.operator,
  props: ConnectionCallActionSchema.fields.props,
})

type ConnectionCallProps = DecodedAction<typeof ConnectionCallSettings>['props']

/** The per-request budget: the declared `timeout`, else the default 15 s. */
const timeoutMsOf = (props: ConnectionCallProps): number => props.timeout ?? HTTP_REQUEST_TIMEOUT_MS

/** How many pages to read: every page up to the bound for `all`, else the number given. */
const paginateBound = (paginate: ConnectionCallProps['paginate']): number | undefined =>
  paginate === 'all' ? MAX_PAGES : paginate

/** Send the call — one page, or every page up to the bound — and shape the outcome. */
const performCall = (input: {
  readonly label: string
  readonly request: OperationRequest
  readonly operation: ConnectionOperation
  readonly bound: number | undefined
  readonly timeoutMs: number
  readonly site: OutboundRequestSite
}): Effect.Effect<ActionOutcome, never, OutboundHttp> =>
  Effect.gen(function* () {
    const { label, request, operation, bound, timeoutMs, site } = input
    const paginated = bound !== undefined && operation.pagination !== undefined
    const outcome = yield* Effect.result(
      paginated && operation.pagination !== undefined
        ? readPages({ request, pagination: operation.pagination, maxPages: bound, timeoutMs, site })
        : sendWithRateLimitRetry(request, timeoutMs, site).pipe(
            Effect.map((answer): CallResult => ({ answer, items: [] }))
          )
    )
    if (outcome._tag === 'Failure') {
      return {
        status: 'failure',
        error: `operation ${label} failed: ${outcome.failure.message}`,
      } as const
    }
    const { answer, items } = outcome.success
    if (!isSuccessStatus(answer.status)) return failedCall(label, answer)
    return {
      status: 'success',
      output: {
        data: paginated ? items : answer.body,
        response: { status: answer.status, headers: answer.headers },
      },
    } as const
  })

export const handleConnectionCall = decodedHandler(
  ConnectionCallSettings,
  (action, app, automation, runContext) =>
    Effect.gen(function* () {
      const { props } = action
      const { connection: connectionName, operation: operationName } = props
      const label = `${connectionName}.${operationName}`
      const found = findOperation(app, connectionName, operationName)
      if ('error' in found) return { status: 'failure', error: found.error } as const
      const { connection, operation } = found

      const auth = yield* resolveConnectionHeaders(app, automation, {}, connectionName)
      const refusal = connectionHeaderRefusal(auth)
      if (refusal !== undefined) return refusal
      // The app's declared variables, as the run resolved them (`$env.` in a base url).
      const base = resolveBaseUrl(runContext?.envLookup, connection.baseUrl, auth.tokenFields)
      if (!base.ok) {
        return { status: 'failure', error: `connection ${connectionName}: ${base.error}` } as const
      }

      const params = withWholeFileParams(props.params ?? {}, operation, runContext)
      const gate = starterFileGate(app, automation)
      const built = yield* Effect.result(
        buildCallRequest({ baseUrl: base.url, operation, params }, gate)
      )
      if (built._tag === 'Failure') {
        const { message, callerRefused } = built.failure
        return {
          status: 'failure',
          error: callerRefused ? message : `operation ${label}: ${message}`,
        } as const
      }
      return yield* performCall({
        label,
        request: {
          ...built.success,
          url: withAuthQuery(built.success.url, auth),
          headers: { ...built.success.headers, ...auth.headers },
          ...(auth.credentialHeaders !== undefined
            ? { credentialHeaders: auth.credentialHeaders }
            : {}),
        },
        operation,
        bound: paginateBound(props.paginate),
        timeoutMs: timeoutMsOf(props),
        site: outboundRequestSite(action, automation, runContext),
      })
    }).pipe(
      Effect.withSpan('automations.handle-connection-call', {
        attributes: actionAttributes(action),
      })
    )
)
