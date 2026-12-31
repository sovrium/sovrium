/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The sign-up side effects of an account whose creation is not finished when
 * the auth library writes it: a first wallet sign-in, whose account is whole
 * only once its wallet address row is written too.
 *
 * The account write's `after` hook HOLDS the side effects (the welcome, the
 * organisation membership, the `signUp` automations and events) instead of
 * running them; it runs inside the account write, before the write returns,
 * since the library's adapter runs no transaction. The sign-in then SETTLES
 * them once both rows are written, or DROPS them when it fails, so a first
 * sign-in that fails fires none. Each hold is settled or dropped once, and the
 * registry keeps nothing else: an account's entry leaves it either way. One
 * registry per auth instance, keyed by account id.
 */

type Effects = () => Promise<void>

/** The held sign-ups of one auth instance. */
export interface HeldSignUps {
  /** Keep the sign-up effects of `userId` until its sign-in settles or drops them. */
  readonly hold: (userId: string, effects: Effects) => void
  /** Run the held effects of `userId` once; `false` when none is held. */
  readonly settle: (userId: string) => Promise<boolean>
  /** Forget the held effects of `userId`: they never run. */
  readonly drop: (userId: string) => void
  /** How many sign-ups are held, for the tests that the registry ends empty. */
  readonly size: () => number
}

export const makeHeldSignUps = (): HeldSignUps => {
  const held = new Map<string, Effects>()
  return {
    hold: (userId, effects) => {
      held.set(userId, effects)
    },
    settle: async (userId) => {
      const effects = held.get(userId)
      if (effects === undefined) return false
      held.delete(userId)
      await effects()
      return true
    },
    drop: (userId) => {
      held.delete(userId)
    },
    size: () => held.size,
  }
}
