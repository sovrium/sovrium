/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The caching of a page, form page or feed whose address comes from the request.
 *
 * With `BASE_URL` declared, every address a page or feed prints is that one,
 * the bytes are the same for every host, and a shared cache may keep them.
 * Without it, a page's sharing image, its `$app.origin` and a feed's links name
 * the host the request was addressed to. On a server that answers only its own
 * machine's names nothing changes. On one that answers any host (a declared
 * proxy, a bind beyond loopback, a Unix socket), a shared cache keyed on the
 * path would keep one host's copy and serve it under another, so the answer is
 * sent `private` instead of `public`, its other directives kept, and varies on
 * the two headers the address is read from. The browser's own cache is keyed by
 * the full address, host included, so its revalidation is untouched.
 *
 * Which hosts the server answers is the caller's to say, from
 * `answersOnlyLocalNames()`: the predicate the host guard arms on, so the two
 * never disagree. This tier does not read the process posture itself.
 */

import { declaredBaseUrl } from '@/domain/models/process-env/server'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import type { Context } from 'hono'

/** Whether the server answers only its own machine's names (`answersOnlyLocalNames()`). */
export interface ServerNames {
  readonly answersOnlyLocalNames: boolean
}

/** The request headers the address of an undeclared instance is read from. */
const ADDRESS_HEADERS = 'Host, X-Forwarded-Host'

/** `cacheControl` with its `public` directive replaced by `private`, the rest kept. */
export const privateInsteadOfPublic = (cacheControl: string): string =>
  cacheControl
    .split(',')
    .map((directive) => directive.trim())
    .map((directive) => (directive.toLowerCase() === 'public' ? 'private' : directive))
    .join(', ')

/** Whether a directive list lets a shared cache keep the answer. */
const isShared = (cacheControl: string): boolean =>
  cacheControl.split(',').some((directive) => directive.trim().toLowerCase() === 'public')

/**
 * Whether an answer printing the request's address may differ by host: no
 * `BASE_URL` is declared and the server answers any host.
 */
const addressVariesByHost = (c: Context, server: ServerNames): boolean =>
  declaredBaseUrl(requestEnv(c)) === undefined && !server.answersOnlyLocalNames

/**
 * The `Cache-Control` to send for an answer that prints the request's address.
 * When no `BASE_URL` is declared and the server answers any host, a `public`
 * value is sent `private`, and `Vary: Host, X-Forwarded-Host` is appended to the
 * response (call this before the response is built). Every other value, and
 * every other server, keeps `cacheControl` as it is.
 */
export const hostScopedCacheControl = (
  c: Context,
  cacheControl: string,
  server: ServerNames
): string => {
  if (!isShared(cacheControl) || !addressVariesByHost(c, server)) return cacheControl
  c.header('Vary', ADDRESS_HEADERS, { append: true })
  return privateInsteadOfPublic(cacheControl)
}

/**
 * The caching headers of an answer that prints the request's address and
 * declares no `Cache-Control` of its own, which a shared cache may otherwise
 * keep on its own judgement: `private`, with `Vary: Host, X-Forwarded-Host`
 * appended to the response, where {@link hostScopedCacheControl} would make a
 * `public` value private; nothing on every other server.
 */
export const hostScopedDefaultCaching = (
  c: Context,
  server: ServerNames
): Readonly<Record<string, string>> => {
  if (!addressVariesByHost(c, server)) return {}
  c.header('Vary', ADDRESS_HEADERS, { append: true })
  return { 'Cache-Control': 'private' }
}
