/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, Effect, Semaphore } from 'effect'

/**
 * Hashes a form's password answers (`inputType: password`) into the one-way
 * value its write-only column keeps: Argon2id with a 19 MiB memory cost and
 * two passes, OWASP's floor for Argon2id, set explicitly where the runtime's
 * default would take 64 MiB per hash.
 *
 * At most {@link PASSWORD_HASH_PERMITS} hashes run at once in a process: a
 * further one waits for a permit, in arrival order, and each hash holds its
 * permit for the few tens of milliseconds it takes, so the wait is bounded by
 * the hashes ahead of it (themselves bounded by the forms' request limits).
 * The hashes' memory therefore peaks near 76 MiB whatever arrives at once.
 * The permits are made with the hasher, on its first use, never at module load.
 */
export interface PasswordHasherShape {
  /**
   * The Argon2id hash of `answer`, waiting for a permit when four are taken.
   * An empty answer is refused, never hashed, and a hash the runtime cannot
   * compute fails: both as {@link PasswordHashError}, which stores nothing.
   */
  readonly hash: (answer: string) => Effect.Effect<string, PasswordHashError>
}

/**
 * A password answer that could not be hashed: an empty one, which a caller
 * never sends (an unanswered password writes nothing), or one the runtime
 * failed to hash. It carries the reason only, never the answer, and a
 * submission refused with it reads the generic « could not be stored ».
 */
export class PasswordHashError extends Data.TaggedError('PasswordHashError')<{
  readonly reason: 'empty' | 'failed'
}> {
  override get message(): string {
    return this.reason === 'empty'
      ? 'An empty password answer is never hashed'
      : 'A password answer could not be hashed'
  }
}

/** How many hashes run at once in a process. */
export const PASSWORD_HASH_PERMITS = 4

/** The Argon2id parameters every password answer is hashed with. */
export const PASSWORD_HASH_OPTIONS = {
  algorithm: 'argon2id',
  memoryCost: 19_456,
  timeCost: 2,
} as const

/**
 * A hasher over `hash` running at most `permits` hashes at once. A failed hash
 * gives its permit back, as a finished one does.
 */
export const makePasswordHasher = (
  hash: (answer: string) => Promise<string>,
  permits: number = PASSWORD_HASH_PERMITS
): PasswordHasherShape => {
  const semaphore = Semaphore.makeUnsafe(permits)
  return {
    hash: (answer) =>
      answer === ''
        ? Effect.fail(new PasswordHashError({ reason: 'empty' }))
        : semaphore.withPermits(1)(
            Effect.tryPromise({
              try: () => hash(answer),
              // The reason only: the runtime's error is never kept, so no answer reaches a log.
              catch: () => new PasswordHashError({ reason: 'failed' }),
            })
          ),
  }
}

/** The process's password hasher: Argon2id through the runtime, four at a time. */
export const PasswordHasher = Context.Reference<PasswordHasherShape>('sovrium/PasswordHasher', {
  defaultValue: () =>
    makePasswordHasher((answer) => Bun.password.hash(answer, PASSWORD_HASH_OPTIONS)),
})
