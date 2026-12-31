/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Retry Configuration Schema
 *
 * How many times in all an automation, or one of its steps, is tried: the
 * first attempt counts, so `maxAttempts: 1` never retries.
 * How long each retry waits is the engine's: a random share of
 * `min(60 s, 1 s × 2^(n−1))` before retry `n` (exponential backoff with full
 * jitter), or exactly the `Retry-After` a busy service names.
 *
 * Inspired by n8n per-node retry config and Make.com error directives.
 */
export const RetryConfigSchema = Schema.Struct({
  /** Attempts in all, the first included (1-10) */
  maxAttempts: Schema.Finite.pipe(
    Schema.annotate({
      description:
        'Attempts in all, the first included (1-10): `1` never retries, `3` retries twice. Each retry waits a random share of one, two, four… up to sixty seconds, or the `Retry-After` a busy service names.',
    }),
    Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 10 }))
  ),
}).pipe(
  Schema.annotate({
    identifier: 'RetryConfig',
    title: 'Retry Configuration',
    description:
      'How many times in all an execution is tried, the first attempt included; the wait before each retry is exponential backoff with full jitter.',
    examples: [{ maxAttempts: 3 }, { maxAttempts: 5 }],
  })
)

export type RetryConfig = Schema.Schema.Type<typeof RetryConfigSchema>
/** @public */
export type RetryConfigEncoded = Schema.Codec.Encoded<typeof RetryConfigSchema>
