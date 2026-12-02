/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { OutboundRefusalReason } from '@/application/ports/services/outbound-http'

/**
 * Why a request an action sent did not succeed, as a script that called the
 * action reads it on the rejection: `error.code`, plus `error.status` and
 * `error.headers` when an answer arrived.
 *
 * It is NOT the configured step's own `error.code` (`blocked`, `http`, the
 * transport kinds), which templates already read and which stays as it was.
 */
export type CallRejectionCode =
  | 'http-error'
  | 'private-host'
  | 'insecure-scheme'
  | 'blocked-host'
  | 'timeout'
  | 'dns'
  | 'connection'
  | 'tls'
  | 'message-derived-destination'

/** The fields a rejected action call carries beside its `message`. */
export interface CallRejection {
  readonly code: CallRejectionCode
  readonly status?: number
  readonly headers?: Readonly<Record<string, string>>
}

/**
 * The code of a refusal of the outbound guard: a private, loopback or
 * link-local target is `private-host`, a scheme other than `http` and `https`
 * is `insecure-scheme`, and every other refusal (an invalid address, too many
 * redirects, a redirect that would carry a secret elsewhere) is `blocked-host`.
 */
export const refusalCode = (reason: OutboundRefusalReason): CallRejectionCode => {
  if (reason === 'private-host' || reason === 'localhost' || reason === 'link-local') {
    return 'private-host'
  }
  return reason === 'unsupported-protocol' ? 'insecure-scheme' : 'blocked-host'
}

/**
 * An answer's headers as a rejection carries them: lower-case names, and no
 * `set-cookie`, so another site's session cookie never reaches a value the
 * script may return into run history.
 */
export const rejectionHeaders = (
  headers: Readonly<Record<string, string>>
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(headers)
      .map(([name, value]) => [name.toLowerCase(), value] as const)
      .filter(([name]) => name !== 'set-cookie')
  )

const CODES: ReadonlySet<string> = new Set<CallRejectionCode>([
  'http-error',
  'private-host',
  'insecure-scheme',
  'blocked-host',
  'timeout',
  'dns',
  'connection',
  'tls',
  'message-derived-destination',
])

const isStringRecord = (value: unknown): value is Readonly<Record<string, string>> =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.values(value).every((entry) => typeof entry === 'string')

/**
 * The rejection fields `value` carries, or `undefined` when it carries none:
 * read off an `Error` a dispatched action rejected with, and off a message a
 * worker received, so nothing but the three fields of known shapes crosses.
 */
export const readCallRejection = (value: unknown): CallRejection | undefined => {
  if (value === null || typeof value !== 'object') return undefined
  const { code, status, headers } = value as Readonly<Record<string, unknown>>
  if (typeof code !== 'string' || !CODES.has(code)) return undefined
  return {
    code: code as CallRejectionCode,
    ...(typeof status === 'number' ? { status } : {}),
    ...(isStringRecord(headers) ? { headers } : {}),
  }
}

/**
 * The error a dispatched action call rejects with: the `message` it always
 * had, and the rejection's fields when the action knows them.
 */
export const callRejectionError = (
  message: string,
  rejection: CallRejection | undefined
): Readonly<Error> => {
  const error = new Error(message)
  // eslint-disable-next-line functional/immutable-data -- the fields ride on the one Error a script catches, set once as it is made
  return rejection === undefined ? error : Object.assign(error, rejection)
}
