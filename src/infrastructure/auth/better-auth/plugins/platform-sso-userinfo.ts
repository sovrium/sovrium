/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Cloud's user-info answer, read when its verified ID token carries the
 * identity claims only.
 *
 * A Sovrium provider issues ID tokens holding `iss`, `sub`, `aud` and the
 * times, and serves the address and the name at its user-info endpoint. The
 * sign-in then reads that endpoint with the access token of the same exchange,
 * under a timeout, and keeps its answer only when it names the same Cloud user
 * (`sub`) as the ID token that was verified first. Any other answer (another
 * subject, no address, an error, a timeout) signs nobody in. The token is sent
 * in the request and never written anywhere else.
 */

import { withFetchTimeout } from '@/infrastructure/egress/with-fetch-timeout'
import { logWarning } from '@/infrastructure/logging/logger'

/** How long the user-info request may take before the sign-in is refused. */
export const USERINFO_TIMEOUT_MS = 5000

/** Why a user-info answer was not kept, as the log names it. */
export type UserInfoRefusal = 'no access token' | 'unreachable' | 'subject mismatch'

/** The claims an answer carries, or the reason it was not kept. */
export type UserInfoOutcome =
  { readonly claims: Readonly<Record<string, unknown>> } | { readonly refused: UserInfoRefusal }

/** A fetch with a timeout, injectable so a unit test needs no network. */
export type TimedFetch = (
  input: string,
  init: Readonly<Omit<RequestInit, 'signal'>>,
  timeoutMs: number
) => Promise<Response>

/** The JSON object an answer holds, or `undefined` for anything else. */
const jsonObjectOf = async (
  response: Response
): Promise<Readonly<Record<string, unknown>> | undefined> => {
  if (!response.ok) return undefined
  const body: unknown = await response.json().catch(() => undefined)
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Readonly<Record<string, unknown>>)
    : undefined
}

/**
 * Read the user-info endpoint for the verified subject `sub`, with the access
 * token of the same exchange; its claims only when they name that subject.
 */
export const readUserInfoFor = async (
  request: Readonly<{ url: string; accessToken: string | undefined; sub: string }>,
  timedFetch: TimedFetch = withFetchTimeout
): Promise<UserInfoOutcome> => {
  if (request.accessToken === undefined || request.accessToken === '') {
    return { refused: 'no access token' }
  }
  const claims = await timedFetch(
    request.url,
    {
      method: 'GET',
      headers: { authorization: `Bearer ${request.accessToken}`, accept: 'application/json' },
      // A redirect is refused, never followed: the bearer token goes to this endpoint only.
      redirect: 'error',
    },
    USERINFO_TIMEOUT_MS
  ).then(jsonObjectOf, () => undefined)
  if (claims === undefined) return { refused: 'unreachable' }
  return claims['sub'] === request.sub ? { claims } : { refused: 'subject mismatch' }
}

/** Log why a Cloud sign-in signed nobody in: the check that refused, never a token. */
export const logPlatformRefusal = (check: string): void => {
  logWarning('[auth] Sovrium Cloud sign-in refused', { check })
}
