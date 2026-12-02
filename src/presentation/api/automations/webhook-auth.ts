/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveSecretInString } from '@/application/use-cases/automations/resolve-env-vars'
import { redactCredentialHeaders } from '@/domain/kernel/sanitize/http-header-redaction'
import { MIN_GENERATION_HEADER, MUTATION_ID_HEADER } from '@/domain/models/api/write-receipt'
import {
  DEFAULT_WEBHOOK_API_KEY_HEADER,
  DEFAULT_WEBHOOK_SIGNATURE_HEADER,
  webhookCredentialHeaderNames,
} from '@/domain/models/app/automations/trigger/webhook-credential-headers-service'
import { constantTimeEqual } from '@/presentation/api/runtime/constant-time-equal'
import {
  DEFAULT_SIGNATURE_TOLERANCE_SECONDS,
  type HmacTimestampLayoutSpec,
  hmacTimestampLayout,
  verifyHmacTimestamp,
  verifyRawBodyDigest,
  verifyTimestampedSignature,
} from './webhook-signature-schemes'
import type { Trigger } from '@/domain/models/app/automations/trigger'
import type { Context } from 'hono'

/**
 * Webhook authentication helpers.
 *
 * Each checker enforces a single auth scheme (hmac / apiKey / bearer / basic)
 * with `crypto.timingSafeEqual` to defeat per-byte timing attacks. Secret
 * values are resolved from `$env.X` references just before comparison so
 * literal credentials never appear in the schema-decoded `App` object after
 * a redaction pass. A credential whose variable resolves to empty is empty as
 * a whole, literal around it included, so every checker below refuses it.
 *
 * Extracted from `webhook-handler.ts` to keep the dispatch handler under
 * the `max-lines` cap and to make the auth logic independently testable
 * via unit tests when needed.
 */
type WebhookTrigger = Extract<Trigger, { type: 'webhook' }>

export type AuthResult = { readonly ok: true } | { readonly ok: false }

const resolveSecret = (
  value: string | undefined,
  envLookup: Readonly<Record<string, string>>
): string => (value === undefined ? '' : resolveSecretInString(value, envLookup))

const checkBearer = (
  c: Context,
  auth: { readonly token?: string; readonly prefix?: string },
  envLookup: Readonly<Record<string, string>>
): AuthResult => {
  const expectedToken = resolveSecret(auth.token, envLookup)
  if (expectedToken === '') return { ok: false }
  const header = c.req.header('Authorization') ?? ''
  const prefix = auth.prefix ?? 'Bearer'
  if (!header.startsWith(`${prefix} `)) return { ok: false }
  const supplied = header.slice(prefix.length + 1)
  return constantTimeEqual(supplied, expectedToken) ? { ok: true } : { ok: false }
}

const checkApiKey = (
  c: Context,
  auth: { readonly key?: string; readonly token?: string; readonly header?: string },
  envLookup: Readonly<Record<string, string>>
): AuthResult => {
  const expected = resolveSecret(auth.key ?? auth.token, envLookup)
  if (expected === '') return { ok: false }
  const headerName = auth.header ?? DEFAULT_WEBHOOK_API_KEY_HEADER
  const supplied = c.req.header(headerName) ?? ''
  if (supplied === '') return { ok: false }
  return constantTimeEqual(supplied, expected) ? { ok: true } : { ok: false }
}

const checkBasic = (
  c: Context,
  auth: { readonly username?: string; readonly password?: string },
  envLookup: Readonly<Record<string, string>>
): AuthResult => {
  const expectedUser = resolveSecret(auth.username, envLookup)
  const expectedPass = resolveSecret(auth.password, envLookup)
  // Fail closed when the configured credentials are missing or resolve to
  // empty strings (unset `$env.X` references with no default). Without this
  // guard, an attacker presenting `Basic <base64-of-':'>` (suppliedUser='',
  // suppliedPass='') would match an empty-vs-empty comparison and bypass
  // authentication. Mirrors the empty-secret guards in `checkBearer`,
  // `checkApiKey`, and `checkHmac`.
  if (expectedUser === '' || expectedPass === '') return { ok: false }
  const header = c.req.header('Authorization') ?? ''
  if (!header.startsWith('Basic ')) return { ok: false }
  const decoded = Buffer.from(header.slice('Basic '.length), 'base64').toString('utf8')
  const idx = decoded.indexOf(':')
  if (idx === -1) return { ok: false }
  const suppliedUser = decoded.slice(0, idx)
  const suppliedPass = decoded.slice(idx + 1)
  const userOk = constantTimeEqual(suppliedUser, expectedUser)
  const passOk = constantTimeEqual(suppliedPass, expectedPass)
  return userOk && passOk ? { ok: true } : { ok: false }
}

interface HmacAuth extends HmacTimestampLayoutSpec {
  readonly secret?: string
  readonly algorithm?: string
  readonly header?: string
  readonly prefix?: string
  readonly scheme?: 'hex' | 'base64' | 'stripe' | 'slack' | 'svix' | 'hmac-timestamp'
  readonly tolerance?: number
}

/**
 * The `hex` / `base64` schemes: a digest of the raw body read from one
 * header. An unsupported `algorithm` string makes `createHmac` throw; that
 * fails closed as a refused signature rather than surfacing as a server error.
 */
const checkRawBodyHmac = (
  c: Context,
  rawBody: string,
  auth: HmacAuth & { readonly scheme: 'hex' | 'base64' },
  secret: string
): boolean => {
  try {
    return verifyRawBodyDigest({
      supplied: c.req.header(auth.header ?? DEFAULT_WEBHOOK_SIGNATURE_HEADER) ?? '',
      rawBody,
      secret,
      algorithm: auth.algorithm ?? 'sha256',
      encoding: auth.scheme,
      prefix: auth.prefix ?? '',
    })
  } catch {
    return false
  }
}

const checkHmac = (
  c: Context,
  rawBody: string,
  auth: HmacAuth,
  envLookup: Readonly<Record<string, string>>
): AuthResult => {
  const secret = resolveSecret(auth.secret, envLookup)
  if (secret === '') return { ok: false }
  const scheme = auth.scheme ?? 'hex'
  if (scheme === 'hex' || scheme === 'base64') {
    return { ok: checkRawBodyHmac(c, rawBody, { ...auth, scheme }, secret) }
  }
  const input = {
    header: (name: string) => c.req.header(name),
    rawBody,
    secret,
    toleranceSeconds: auth.tolerance ?? DEFAULT_SIGNATURE_TOLERANCE_SECONDS,
    nowSeconds: Math.floor(Date.now() / 1000),
  }
  if (scheme === 'hmac-timestamp') {
    // The load-time check requires both; a config that bypassed it fails closed.
    const layout = hmacTimestampLayout(auth)
    if (auth.header === undefined || layout === undefined) return { ok: false }
    return { ok: verifyHmacTimestamp(layout, auth.header, input) }
  }
  return { ok: verifyTimestampedSignature(scheme, input) }
}

/**
 * The write contract's request headers: the engine's correlation token and
 * read floor, never part of what a run is handed, keeps or shows.
 */
const WRITE_CONTRACT_REQUEST_HEADERS: ReadonlySet<string> = new Set(
  [MUTATION_ID_HEADER, MIN_GENERATION_HEADER].map((name) => name.toLowerCase())
)

/**
 * Every request header, as received — what the auth checks and the dedup key
 * read — less the write contract's own (`write-receipt.ts`).
 */
export const headersToRecord = (req: Context['req']): Readonly<Record<string, string>> =>
  Object.fromEntries(
    [...(req.raw.headers as Iterable<readonly [string, string]>)].filter(
      ([name]) => !WRITE_CONTRACT_REQUEST_HEADERS.has(name.toLowerCase())
    )
  )

/**
 * The request headers a run keeps: the credential headers, including the one
 * this webhook's `auth` reads, carry the marker for their value.
 */
export const recordedHeaders = (
  req: Context['req'],
  trigger: WebhookTrigger
): Readonly<Record<string, string>> =>
  redactCredentialHeaders(headersToRecord(req), webhookCredentialHeaderNames(trigger))

/**
 * Dispatch to the configured auth scheme. Returns `{ ok: true }` when no
 * `auth` block is present (public webhook), except on a function endpoint,
 * which must declare one. Unknown auth types fail closed.
 */
export const runWebhookAuth = (
  c: Context,
  trigger: WebhookTrigger,
  rawBody: string,
  envLookup: Readonly<Record<string, string>>
): AuthResult => {
  const { auth } = trigger
  if (auth === undefined) return { ok: trigger.path === undefined }
  if (auth.type === 'bearer') return checkBearer(c, auth, envLookup)
  if (auth.type === 'apiKey') return checkApiKey(c, auth, envLookup)
  if (auth.type === 'basic') return checkBasic(c, auth, envLookup)
  if (auth.type === 'hmac') return checkHmac(c, rawBody, auth, envLookup)
  // A session webhook checks an identity, judged earlier by `sessionWebhookRefuses`.
  if (auth.type === 'session') return { ok: true }
  // `public` admits any caller only on a function endpoint (a webhook with a
  // `path`), where the app validation accepts it. Anywhere else it fails
  // closed, as an unknown type does.
  if (auth.type === 'public') return { ok: trigger.path !== undefined }
  return { ok: false }
}
