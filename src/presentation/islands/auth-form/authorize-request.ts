/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The OAuth authorize request a sign-in page was opened with, carried back to
 * the server so signing in continues it.
 *
 * When this app is an OAuth provider, its authorize endpoint sends a signed-out
 * browser to the sign-in page with the request in the address, signed by the
 * server (`sig`, the signed names under `ba_param`). A sign-in, or the two-step
 * check that finishes one, sends that signed query back as Better Auth's
 * `oauth_query`; the server checks the signature and answers the sign-in with
 * where the request goes next (`{ redirect: true, url }`): the consent screen,
 * or the client's registered return address. Better Auth's client follows that
 * answer itself (its default redirect fetch hook), so this module never reads a
 * destination out of the query and never navigates.
 *
 * Done by hand rather than through `oauthProviderClient()`: that plugin adds the
 * same field to every request, and pulls the device-authorization client into
 * every page carrying an auth form.
 */

import { WAY_BACK_PARAMS } from '@/domain/models/app/auth/magic-link-refusal-service'

/** The query key Better Auth lists each signed parameter's name under. */
const SIGNED_NAMES_PARAM = 'ba_param'

/**
 * The signed authorize request in this page's address (the signature, the list
 * of signed names, and each parameter it names), or `undefined` when it carries
 * none. Everything else in the address (`redirect`, `callbackURL`) stays out.
 */
export function authorizeRequestOf(): string | undefined {
  const params = new URLSearchParams(globalThis.location?.search)
  const signed = params.getAll(SIGNED_NAMES_PARAM)
  if (!params.has('sig') || signed.length === 0) return undefined
  const kept = [...params].filter(
    ([key]) => key === 'sig' || key === SIGNED_NAMES_PARAM || signed.includes(key)
  )
  return new URLSearchParams(kept).toString()
}

/**
 * This page's path with only the way back its address carries and, when it has
 * one, its signed authorize request: where a refused sign-in link, or a sign-in
 * cancelled at a provider, comes back to, so another way in still continues.
 */
export function returnHere(request: string | undefined): string {
  const { pathname, search } = globalThis.location
  const query = new URLSearchParams(search)
  const kept = new URLSearchParams(
    WAY_BACK_PARAMS.flatMap((key) => {
      const value = query.get(key)
      return value === null ? [] : [[key, value]]
    })
  ).toString()
  return withAuthorizeRequest(kept === '' ? pathname : `${pathname}?${kept}`, request)
}

/** `path` (a same-origin path) with the authorize request added, so the next page keeps it. */
export const withAuthorizeRequest = (path: string, request: string | undefined): string =>
  request === undefined ? path : `${path}${path.includes('?') ? '&' : '?'}${request}`

/**
 * Sends a request carrying this page's authorize request, when it has one.
 *
 * A request whose query the server refuses (`invalid_signature`: altered on
 * the way, or past its lifetime) is sent once more without it: the reader is
 * signed in as on a page with no request at all, and no client gets a code.
 * The refusal itself is never shown.
 */
export async function resumingAuthorize<T extends { readonly error?: unknown }>(
  send: (extra: { readonly oauth_query?: string }) => Promise<T>
): Promise<T> {
  const request = authorizeRequestOf()
  if (request === undefined) return send({})
  const first = await send({ oauth_query: request })
  const refused = (first.error as { readonly error?: unknown } | null)?.error
  return refused === 'invalid_signature' ? send({}) : first
}

/**
 * Whether an answer is the server continuing the authorize request: Better
 * Auth's client is already following it, so the form moves nowhere itself.
 */
export const continuesAuthorize = (data: unknown): boolean =>
  (data as { readonly redirect?: unknown } | null)?.redirect === true
