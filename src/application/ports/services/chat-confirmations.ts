/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The AI chat's pending confirmations: a destructive write the chat proposes
 * is kept under a token until the next request of the same person carries it.
 */

import { Context, type Effect, type Option } from 'effect'
import type { App } from '@/domain/models/app'
import type {
  MutationIntent,
  MutationTable,
} from '@/domain/models/app/agents/ai-chat-mutation-parser'

/**
 * A confirmation entry kept when a destructive write is proposed. It is
 * re-applied when the next request on the same session carries its token.
 *
 * Every authorization input the commit runs on is CAPTURED here — `userRole`,
 * `userGroups`, and the `tables` snapshot — and the commit re-resolves none of
 * them. `tables` must be frozen regardless: the intent was parsed against it
 * and the count already quoted to the person was computed under it. Given one
 * input is necessarily frozen, freezing the identity beside it is the only
 * combination describing a verdict that was ever actually true.
 */
export interface StoredConfirmation {
  readonly intent: MutationIntent
  /** The ids the chat write gate admitted at issue time — the rows the commit writes. */
  readonly admittedIds: readonly string[]
  readonly userId: string
  readonly userRole: string
  /** Group memberships as they stood when the token was issued. */
  readonly userGroups: readonly string[]
  /** Assignment roles as they stood when the token was issued. */
  readonly userAccessRoles: readonly string[]
  readonly userEmail: string
  readonly tables: ReadonlyArray<MutationTable & { readonly permissions?: unknown }>
  /** The app as it stood when the token was issued, frozen beside `tables`. */
  readonly app: App
  /** `Date.now` at issue time — the TTL anchor. */
  readonly issuedAt: number
}

/**
 * The store of pending chat confirmations: owner-checked, bounded in size and
 * swept of expired entries on every insert.
 */
export class ChatConfirmations extends Context.Service<
  ChatConfirmations,
  {
    /** Keep `entry` under `token`, sweeping entries older than `ttlMs`. */
    readonly put: (token: string, entry: StoredConfirmation, ttlMs: number) => Effect.Effect<void>
    /**
     * Redeem a token for the person presenting it, once. None for an unknown
     * token, one older than `ttlMs`, or one issued to someone else (which stays
     * kept for its owner).
     */
    readonly take: (
      token: string,
      presenterUserId: string,
      ttlMs: number
    ) => Effect.Effect<Option.Option<StoredConfirmation>>
  }
>()('ChatConfirmations') {}
