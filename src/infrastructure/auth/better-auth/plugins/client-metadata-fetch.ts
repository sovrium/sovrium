/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The transport the Client ID Metadata Document plugin fetches through.
 *
 * A client that identifies itself by a metadata document names an `https`
 * URL as its `client_id`, and the server fetches the JSON at that URL. Anyone
 * can name one, signed in or not, so this is the strictest outbound request
 * the engine sends. The plugin requires a transport that resolves the name
 * once, refuses special-use addresses, pins the connection to the checked
 * address and refuses redirects. Its ready-made Node transport does all four,
 * but it dials `node:dns` and `node:https` directly, past the operator's
 * outbound policy. This one is an adapter over Sovrium's guarded egress
 * (`guardedFetch`), so the policy applies as to every other outbound request:
 *
 * - `SOVRIUM_EGRESS_ALLOW_HOSTS` and the egress proxy apply;
 * - the name is resolved once and judged, and the request is pinned to the
 *   address checked, the name kept as `Host` and as the TLS server name;
 * - the blanket private-outbound lift (`SOVRIUM_ALLOW_PRIVATE_OUTBOUND`) does
 *   NOT apply (`listedPrivateHostsOnly`): only a host and port the operator
 *   lists in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` may be private, and a
 *   link-local or metadata address never is;
 * - a redirect is never followed, and an answer that is one is refused;
 * - only `https`, and only `GET` or `HEAD`.
 *
 * Every refusal REJECTS. The plugin then answers `400 invalid_client` in its
 * own fixed words ("Failed to fetch metadata document"), so no address, system
 * error code or stack reaches the client. The cause is logged here.
 *
 * The plugin keeps its own 5 s deadline and 5 KiB body cap (64 KiB for a key
 * set) and passes its deadline as `init.signal`, which this transport honours
 * once the request is sent. This transport's own 5 s bound is ONE deadline for
 * the whole request, the name's resolution included (`wholeDeadline`): the
 * plugin's signal is not watched while the name resolves, so without it a slow
 * name server, chosen by whoever named the client, could hold an anonymous
 * request open past the limit.
 * The body is read here up to one byte past the larger cap, so an oversized
 * answer still reaches the plugin as oversized and is refused there.
 *
 * A document whose client says more about itself than the server keeps (a
 * name past 100 characters or holding a control or text-direction character,
 * too many or too long redirect URIs, an address past 2048 characters) is
 * refused here like any unusable document, so the plugin answers
 * `invalid_client` and stores no client (`oauth-client-metadata-validation.ts`).
 * A document listing `console` among its scopes is handed on without it.
 */

import { parseJsonRecord } from '@/domain/kernel/format/json-text'
import { MCP_CONSOLE_SCOPE, scopesOfClaim } from '@/domain/models/app/auth/mcp-oauth-scope-service'
import { clientMetadataBreach } from '@/domain/models/app/auth/oauth-client-metadata-validation'
import { guardedFetch, type GuardedFetchResult } from '@/infrastructure/egress/guarded-fetch'
import { logWarning } from '@/infrastructure/logging/logger'
import { registrationScopeWithoutConsole } from './oauth-console-scope'
import type { ResolveHost } from '@/infrastructure/egress/host-resolution'

/**
 * How long one request may take, from resolving the name to reading the body.
 * The plugin aborts a sent request at 5 s through `init.signal`; this bounds
 * the name's resolution, which that signal does not reach, and a caller that
 * passes no signal.
 */
const CLIENT_METADATA_TIMEOUT_MS = 5000

/** One byte past the largest body the plugin keeps (a 64 KiB key set). */
const CLIENT_METADATA_MAX_BODY_BYTES = 64 * 1024 + 1

/** Why a metadata request was not answered, as the log names it. */
export class ClientMetadataFetchRefused extends Error {
  override readonly name = 'ClientMetadataFetchRefused'
}

/**
 * Log why a request was not answered, with its cause, then reject in words
 * that name no address: the plugin turns any rejection into its own fixed
 * `invalid_client` sentence.
 *
 * Only a host that could not be reached (`unreachable`) carries its cause on
 * the rejection: the plugin reads the connection error's code down the cause
 * chain (`ECONNREFUSED`, `ETIMEDOUT`, …) to tell a transient failure, for
 * which a stored client may stand in, from a refusal. A policy refusal (a
 * private or unlisted address, a redirect, a scheme) carries none and stays
 * terminal. The cause is never written into the message.
 */
const refuse = (address: string, reason: string, cause?: unknown): never => {
  logWarning('[auth] client metadata document not fetched', {
    address,
    reason,
    ...(cause === undefined
      ? {}
      : { cause: cause instanceof Error ? cause.message : String(cause) }),
  })
  throw new ClientMetadataFetchRefused(
    `client metadata document not fetched: ${reason}`,
    cause === undefined ? undefined : { cause }
  )
}

/** The URL a request names, whatever shape the plugin passes it in. */
const addressOf = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

/** The method of a request, upper-cased; `GET` when none is named. */
const methodOf = (init: RequestInit | undefined): string => (init?.method ?? 'GET').toUpperCase()

/**
 * Whether a status is a redirect, which this transport never follows nor hands
 * back. `304 Not Modified` is not one: the plugin revalidates a cached document
 * with a conditional request and reads that answer itself.
 */
const isRedirect = (status: number): boolean => status >= 300 && status < 400 && status !== 304

/** Statuses a `Response` must carry no body with. */
const NULL_BODY_STATUSES: ReadonlySet<number> = new Set([101, 103, 204, 205, 304])

/** A request this transport may send: its URL, method, shape and the caller's signal. */
export interface ClientMetadataRequest {
  readonly url: URL
  readonly method: 'GET' | 'HEAD'
  readonly shape: Readonly<Omit<RequestInit, 'signal' | 'redirect' | 'body' | 'method'>>
  readonly signal?: AbortSignal
}

/**
 * The request as this transport sends it, or why it is refused before
 * anything is resolved: an address that is not `https`, or a method other
 * than `GET` or `HEAD`. A body and a redirect mode are dropped: redirects are
 * never followed whatever the caller asks.
 */
export const clientMetadataRequestOf = (
  input: RequestInfo | URL,
  init: RequestInit | undefined
): ClientMetadataRequest | { readonly refused: string } => {
  const url = URL.parse(addressOf(input))
  if (url === null || url.protocol !== 'https:') return { refused: 'not an https address' }
  const method = methodOf(init)
  if (method !== 'GET' && method !== 'HEAD') return { refused: `method ${method}` }
  const { body: _body, signal, redirect: _redirect, method: _method, ...shape } = init ?? {}
  return { url, method, shape, ...(signal === undefined || signal === null ? {} : { signal }) }
}

/** A successful answer's body read as a JSON object; `undefined` for anything else. */
const documentOf = (
  status: number,
  body: Uint8Array
): Readonly<Record<string, unknown>> | undefined => {
  if (status < 200 || status >= 300) return undefined
  // Not JSON: the plugin refuses it in its own words.
  return parseJsonRecord(body)
}

/**
 * The field of a client's metadata document that breaks its bound, read from
 * a successful answer's body; `undefined` for a body that is not a JSON
 * object (a key set holds none of the bounded fields, and passes).
 */
export const documentBreachOf = (status: number, body: Uint8Array): string | undefined => {
  const document = documentOf(status, body)
  return document === undefined ? undefined : clientMetadataBreach(document)
}

/**
 * The body with `console` dropped from the `scope` the document lists, as a
 * registration asking for it is stored (`oauth-console-scope.ts`); `undefined`
 * when the body is kept as sent. The provider refuses a document listing a
 * scope no client is stored with, and `console` is granted only when an
 * authorisation names it, so a document listing it obtains nothing more than
 * one omitting it.
 */
export const documentWithoutConsole = (
  status: number,
  body: Uint8Array
): Uint8Array<ArrayBuffer> | undefined => {
  const document = documentOf(status, body)
  if (document === undefined || !scopesOfClaim(document['scope']).includes(MCP_CONSOLE_SCOPE)) {
    return undefined
  }
  const scope = registrationScopeWithoutConsole(document['scope'])
  return new TextEncoder().encode(JSON.stringify({ ...document, scope }))
}

/**
 * The answer handed back to the plugin, or why there is none: the guard
 * refused the address (a private or unlisted host, a host outside
 * `SOVRIUM_EGRESS_ALLOW_HOSTS`), the host answered with a redirect, or the
 * document's client says more about itself than the server keeps.
 */
export const clientMetadataAnswerOf = (
  method: ClientMetadataRequest['method'],
  result: GuardedFetchResult
): Response | { readonly refused: string } => {
  if (!result.ok) return { refused: result.reason }
  const { response } = result
  if (isRedirect(response.status)) return { refused: `answered ${response.status}` }
  const body =
    method === 'HEAD' || NULL_BODY_STATUSES.has(response.status)
      ? null
      : new Uint8Array(response.body)
  const breach = body === null ? undefined : documentBreachOf(response.status, body)
  if (breach !== undefined) return { refused: `${breach} out of bounds` }
  const rewritten = body === null ? undefined : documentWithoutConsole(response.status, body)
  const headers = new Headers(response.headers)
  // A rewritten body is not the length the host announced.
  if (rewritten !== undefined) headers.delete('content-length')
  return new Response(rewritten ?? body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

/** What a test may swap in the transport: the resolver and the deadline. Never set in production. */
export interface ClientMetadataTransport {
  readonly resolveHost?: ResolveHost
  readonly timeoutMs?: number
}

/**
 * Fetch a client's metadata document (or a resource it names, such as its key
 * set) under the strictest outbound posture. See the module comment.
 */
export const fetchClientMetadataResource = async (
  input: RequestInfo | URL,
  init?: RequestInit,
  transport: ClientMetadataTransport = {}
): Promise<Response> => {
  const address = addressOf(input)
  const request = clientMetadataRequestOf(input, init)
  if ('refused' in request) return refuse(address, request.refused)
  const result = await guardedFetch(
    request.url,
    { ...request.shape, method: request.method },
    {
      timeoutMs: transport.timeoutMs ?? CLIENT_METADATA_TIMEOUT_MS,
      wholeDeadline: true,
      ...(transport.resolveHost === undefined ? {} : { resolveHost: transport.resolveHost }),
      maxBodyBytes: request.method === 'HEAD' ? 0 : CLIENT_METADATA_MAX_BODY_BYTES,
      followRedirects: false,
      listedPrivateHostsOnly: true,
      ...(request.signal === undefined ? {} : { abortSignal: request.signal }),
    }
  ).catch((error: unknown) => refuse(address, 'unreachable', error))
  const answer = clientMetadataAnswerOf(request.method, result)
  return 'refused' in answer ? refuse(address, answer.refused) : answer
}
