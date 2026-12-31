/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `client_id` an OAuth request names, read the way the sign-in library
 * reads it, so a budget keyed on it sees the client the library is about to
 * resolve: the query string, then a form or JSON body (its `client_id`, or the
 * one inside the `oauth_query` a consent or a continue request carries back),
 * then HTTP Basic credentials (RFC 6749 §2.3.1: the user part, form-encoded).
 *
 * Pure: the caller hands over the request's parts, the body already read from
 * a clone, so the library still reads the original.
 */

import { Option, Schema } from 'effect'
import { decodeRecordId } from '@/domain/kernel/url/record-id-segment'

/** The parts of a request a client id may be named in. */
export interface OAuthRequestParts {
  readonly url: string
  readonly contentType: string | undefined
  readonly body: string
  readonly authorization: string | undefined
}

const decodeJsonBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      client_id: Schema.optional(Schema.Unknown),
      oauth_query: Schema.optional(Schema.Unknown),
    })
  )
)

/** A non-empty string, or `undefined`. */
const named = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** The `client_id` of a query string, given with or without its `?`. */
const clientIdOfQueryString = (query: string): string | undefined =>
  named(new URLSearchParams(query).get('client_id'))

/** A body's own `client_id`, or the one in the `oauth_query` it carries back. */
const fromFields = (clientId: unknown, oauthQuery: unknown): string | undefined =>
  named(clientId) ??
  (typeof oauthQuery === 'string' ? clientIdOfQueryString(oauthQuery) : undefined)

/** The client id a form or JSON body names; anything else names none. */
export const clientIdOfBody = (
  contentType: string | undefined,
  body: string
): string | undefined => {
  if (body === '') return undefined
  const type = (contentType ?? '').split(';')[0]?.trim().toLowerCase()
  if (type === 'application/x-www-form-urlencoded') {
    const form = new URLSearchParams(body)
    return fromFields(form.get('client_id'), form.get('oauth_query'))
  }
  if (type === 'application/json') {
    return Option.match(decodeJsonBody(body), {
      onNone: () => undefined,
      onSome: (fields) => fromFields(fields.client_id, fields.oauth_query),
    })
  }
  return undefined
}

/** The form-decoded user part of HTTP Basic credentials, or `undefined`. */
export const clientIdOfBasic = (authorization: string | undefined): string | undefined => {
  const match = /^basic\s+(\S+)$/i.exec(authorization?.trim() ?? '')
  if (match?.[1] === undefined) return undefined
  try {
    const decoded = atob(match[1])
    const separator = decoded.indexOf(':')
    // A broken percent-encoding names no client; the library refuses the request.
    return separator <= 0
      ? undefined
      : named(decodeRecordId(decoded.slice(0, separator).replaceAll('+', ' ')))
  } catch {
    // Not base64: no client named, the library refuses it.
    return undefined
  }
}

/** The client id a request names: query, then body, then Basic credentials. */
export const oauthClientIdOf = (parts: Readonly<OAuthRequestParts>): string | undefined => {
  const url = URL.parse(parts.url)
  return (
    (url === null ? undefined : clientIdOfQueryString(url.search)) ??
    clientIdOfBody(parts.contentType, parts.body) ??
    clientIdOfBasic(parts.authorization)
  )
}

/**
 * The origin of a client id that is the https address of a metadata document,
 * or `undefined` for any other client id (a registered client's opaque id).
 */
export const metadataDocumentOriginOf = (clientId: string | undefined): string | undefined => {
  const url = clientId === undefined ? null : URL.parse(clientId)
  return url !== null && url.protocol === 'https:' ? url.origin : undefined
}
