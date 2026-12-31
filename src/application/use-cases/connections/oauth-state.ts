/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two ends of the OAuth2 `state` round trip.
 *
 * `state` is what ties a redirect back to the request that started it. It is
 * written once at authorize time, read at callback time to judge who presents
 * it, and only then consumed exactly once — consumption is a DELETE, which is
 * what makes a leaked state single-use — and
 * the entry carries the PKCE verifier and the redirect URI the authorize step
 * actually sent, so the token exchange cannot silently use different ones.
 *
 * It also carries the originating `userId`. The callback compares it against
 * the session presenting the code, which is the defence against a leaked state
 * being redeemed by a different signed-in user; the comparison itself lives with
 * the handler, because "which session is this" is not a question this layer can
 * see.
 */

import { Effect } from 'effect'
import { OAuthStateStore } from '@/application/ports/services/oauth-state-store'
import type {
  OAuthStateEntry,
  OAuthStateError,
} from '@/application/ports/services/oauth-state-store'

/** Record the state of an authorize request, to be redeemed by its callback. */
export const saveOAuthState = (input: {
  readonly state: string
  readonly connectionName: string
  readonly userId: string
  readonly codeVerifier: string | undefined
  readonly redirectUri: string
  /** Set when the consent was opened from a credential request's link. */
  readonly credentialRequestId?: string
  /** The hash of the browser-binding cookie's value, for a consent opened from a link. */
  readonly browserBindingHash?: string
}): Effect.Effect<void, OAuthStateError, OAuthStateStore> =>
  Effect.gen(function* () {
    const store = yield* OAuthStateStore
    yield* store.save(input.state, {
      connectionName: input.connectionName,
      userId: input.userId,
      codeVerifier: input.codeVerifier,
      redirectUri: input.redirectUri,
      ...(input.credentialRequestId === undefined
        ? {}
        : { credentialRequestId: input.credentialRequestId }),
      ...(input.browserBindingHash === undefined
        ? {}
        : { browserBindingHash: input.browserBindingHash }),
    })
  }).pipe(Effect.withSpan('connections.save-oauth-state'))

/**
 * Read a state value without redeeming it: the callback judges who presents
 * it first, so a state presented by the wrong caller stays usable by its owner.
 */
export const readOAuthState = (
  state: string
): Effect.Effect<OAuthStateEntry | undefined, OAuthStateError, OAuthStateStore> =>
  Effect.gen(function* () {
    const store = yield* OAuthStateStore
    return yield* store.read(state)
  }).pipe(Effect.withSpan('connections.read-oauth-state'))

/**
 * Redeem a state value, once: the delete is the compare-and-set, so of two
 * callers redeeming one state exactly one gets its entry. `undefined` means
 * unknown, already used, or expired.
 */
export const consumeOAuthState = (
  state: string
): Effect.Effect<OAuthStateEntry | undefined, OAuthStateError, OAuthStateStore> =>
  Effect.gen(function* () {
    const store = yield* OAuthStateStore
    return yield* store.consume(state)
  }).pipe(Effect.withSpan('connections.consume-oauth-state'))
