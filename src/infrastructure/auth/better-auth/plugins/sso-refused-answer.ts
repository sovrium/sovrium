/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isAPIError } from 'better-auth/api'
import { logWarning } from '@/infrastructure/logging/logger'

/**
 * One answer for a single sign-on refused for the account it would sign in to.
 *
 * Better Auth answers a refused sign-on with a redirect to the error page
 * carrying its own words, and those words differ by what refused it: an
 * existing account it will not link, an account it may not make, a session it
 * may not open, or the engine's own proof gate. Read side by side, they would
 * tell whoever drives a provider whether an address has an account. So the
 * identity provider's callback and its assertion consumer rewrite every such
 * redirect to one error and one description, whichever check refused it,
 * on the error address the sign-on was started with; protocol failures that
 * come before any identity (a bad state, a provider's own error) keep their
 * words.
 *
 * The SAML assertion consumer sends a refusal Better Auth decides itself to
 * the sign-on's return address, and one a gate throws to its error address.
 * So, before the consumer runs, the error address is read from the sign-on's
 * stored relay state (read only, the consumer still takes it) and the refusal
 * is moved there.
 *
 * The answer no longer says which check refused, so the server log does: each
 * rewritten refusal is logged once with the refusal's original code and the
 * provider it came through, never the address or a token.
 */

/** The error and description every refused sign-on lands with. */
export const REFUSED_SIGN_ON = {
  error: 'account not linked',
  errorDescription: 'This sign-in could not be completed',
} as const

/** The errors that say what became of an account, as Better Auth and the engine's gates name them. */
const ACCOUNT_REFUSALS: ReadonlySet<string> = new Set([
  REFUSED_SIGN_ON.error,
  'signup disabled',
  'signup_disabled',
  'unable to create user',
  'unable to create session',
  'unable to link account',
  'unable to update account',
  'validation_failed',
])

/** Whether `error` names an account refusal, as written or with its spaces as underscores. */
const isAccountRefusal = (error: string): boolean =>
  ACCOUNT_REFUSALS.has(error) || ACCOUNT_REFUSALS.has(error.split('_').join(' '))

/** The paths that end a sign-on: the OIDC callback and the SAML assertion consumers. */
export const isSignOnEnd = (path: string | undefined): boolean =>
  path !== undefined &&
  (path.startsWith('/sso/callback/') ||
    path.startsWith('/sso/saml2/sp/acs/') ||
    path.startsWith('/sso/saml2/callback/'))

/** The account refusal `location` carries, as its `error` parameter reads; `undefined` for none. */
export const refusalCodeOf = (location: string): string | undefined => {
  const queryAt = location.indexOf('?')
  if (queryAt < 0) return undefined
  const error = new URLSearchParams(location.slice(queryAt + 1)).get('error')
  return error !== null && isAccountRefusal(error) ? error : undefined
}

/**
 * The address a refused sign-on lands on: `errorAddress` when known (else the
 * address it was sent to), with its error and description set to
 * {@link REFUSED_SIGN_ON}; `undefined` when `location` is no account refusal.
 */
export const normalisedRefusal = (location: string, errorAddress?: string): string | undefined => {
  const queryAt = location.indexOf('?')
  if (refusalCodeOf(location) === undefined) return undefined
  const base = errorAddress ?? location.slice(0, queryAt)
  const baseQueryAt = base.indexOf('?')
  const params = new URLSearchParams(baseQueryAt < 0 ? '' : base.slice(baseQueryAt + 1))
  params.set('error', REFUSED_SIGN_ON.error)
  params.set('error_description', REFUSED_SIGN_ON.errorDescription)
  return `${baseQueryAt < 0 ? base : base.slice(0, baseQueryAt)}?${params.toString()}`
}

/** The most sign-ons whose error address is held between the consumer's two hooks. */
const HELD_ERROR_ADDRESSES = 1000

/** The error address of each SAML sign-on under way, by its relay state, oldest first. */
const errorAddresses = new Map<string, string>()

/** What the before hook reads of Better Auth's middleware context. */
interface RelayStateCtx {
  readonly path?: string
  readonly body?: unknown
  readonly context: {
    readonly internalAdapter?: {
      readonly findVerificationValue: (
        identifier: string
      ) => Promise<{ readonly value?: unknown } | null | undefined>
    }
  }
}

/** The relay state a SAML assertion consumer request carries, when it is one. */
const relayStateOf = (ctx: { readonly path?: string; readonly body?: unknown }) => {
  if (!isSignOnEnd(ctx.path) || ctx.path?.startsWith('/sso/callback/') === true) return undefined
  const state = (ctx.body as { readonly RelayState?: unknown } | undefined)?.RelayState
  return typeof state === 'string' && state !== '' ? state : undefined
}

/**
 * The before hook of the SAML assertion consumer: hold the error address its
 * sign-on was started with (Better Auth keeps the relay state as an
 * `auth-state:<state>` verification value). Read only; nothing found holds nothing.
 */
export const holdSamlErrorAddress = async (ctx: RelayStateCtx): Promise<void> => {
  const state = relayStateOf(ctx)
  const adapter = ctx.context.internalAdapter
  if (state === undefined || adapter === undefined) return
  const stored = await adapter.findVerificationValue(`auth-state:${state}`).catch(() => undefined)
  const errorURL = (() => {
    try {
      return (JSON.parse(String(stored?.value ?? '')) as { readonly errorURL?: unknown }).errorURL
    } catch {
      return undefined
    }
  })()
  if (typeof errorURL !== 'string' || errorURL === '') return
  if (errorAddresses.size >= HELD_ERROR_ADDRESSES) {
    const oldest = errorAddresses.keys().next().value
    if (oldest !== undefined) errorAddresses.delete(oldest)
  }
  errorAddresses.set(state, errorURL)
}

/** The error address held for this request's sign-on, released as it is read. */
const takeErrorAddress = (ctx: { readonly path?: string; readonly body?: unknown }) => {
  const state = relayStateOf(ctx)
  if (state === undefined) return undefined
  const held = errorAddresses.get(state)
  errorAddresses.delete(state)
  return held
}

/** What the after hook reads of Better Auth's middleware context. */
interface SignOnEndCtx {
  readonly path?: string
  readonly body?: unknown
  readonly context: { readonly returned?: unknown; readonly responseHeaders?: unknown }
}

/**
 * The after hook of the sign-on ends: a redirect carrying an account refusal is
 * rewritten in place to {@link REFUSED_SIGN_ON}; anything else is left alone.
 * The answer is written from the headers the pipeline gathered for it, so the
 * location is rewritten there, and on the error itself for a caller reading it.
 * Each rewritten refusal is logged once, with its original code and provider.
 */
export const normaliseRefusedSignOn = async (
  ctx: SignOnEndCtx,
  log: typeof logWarning = logWarning
): Promise<void> => {
  const { returned, responseHeaders } = ctx.context
  const errorAddress = takeErrorAddress(ctx)
  if (!isSignOnEnd(ctx.path) || !isAPIError(returned)) return
  const { headers } = returned as { readonly headers?: unknown }
  const held = [responseHeaders, headers].filter(
    (candidate): candidate is Headers => candidate instanceof Headers
  )
  const location = held.map((each) => each.get('location')).find((each) => each !== null) ?? ''
  const next = normalisedRefusal(location, errorAddress)
  if (next === undefined) return
  held.forEach((each) => each.set('location', next))
  log('[auth] single sign-on refused', {
    providerId: ctx.path?.split('/').at(-1) ?? '',
    refusal: refusalCodeOf(location) ?? '',
  })
}
