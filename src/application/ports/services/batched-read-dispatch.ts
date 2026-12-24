/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data } from 'effect'
import type { Effect } from 'effect'

/**
 * The port a batch of reads (`POST /api/reads`) answers each of its reads
 * through.
 *
 * A read of a batch is never answered by code of its own: it is the `GET` it
 * stands for, sent through the app on behalf of the caller who sent the
 * batch, so every middleware, grant, row rule and field permission that `GET`
 * meets applies unchanged, and its status and JSON body come back as they
 * are. The route that receives the batch provides this port for that one
 * request: the caller's own headers travel with each read.
 *
 * The batch is counted against the caller's read budget once, before any read
 * runs ({@link BatchedReadDispatch} `admit`), so the reads dispatched through
 * the app carry {@link BATCHED_READ_ENV_KEY} and are not counted again.
 */

/** One query parameter of a read: a value, or the values of a parameter sent several times. */
export type BatchedReadQueryValue = string | readonly string[]

/** The answer to one read: the status and JSON body its `GET` answered. */
export interface BatchedReadAnswer {
  readonly status: number
  readonly body: unknown
}

/** A batch that does not fit in what is left of the caller's read budget, refused whole. */
export class ReadBudgetExceededError extends Data.TaggedError('ReadBudgetExceededError')<{
  /** Whole seconds until the batch would fit, at least 1. */
  readonly retryAfterSeconds: number
}> {}

/** A read the app could not be asked: the dispatch itself failed, not the read's answer. */
export class BatchedReadDispatchError extends Data.TaggedError('BatchedReadDispatchError')<{
  readonly cause: unknown
}> {}

/**
 * What an admission spent, and how to hand back the units it did not use: the
 * page data plan reserves its page's read bound before the draw and releases,
 * after it, the units no read used. A release only ever removes units this
 * admission recorded and has not handed back yet; a batch never calls it.
 */
export interface ReadAdmission {
  /** Hand back at most `unused` of this admission's units; the number handed back. */
  readonly release: (unused: number) => Effect.Effect<number>
}

export class BatchedReadDispatch extends Context.Service<
  BatchedReadDispatch,
  {
    /**
     * Spend `reads` from the caller's read budget, all of them or none: a
     * batch that does not fit is refused and spends nothing.
     */
    readonly admit: (reads: number) => Effect.Effect<ReadAdmission, ReadBudgetExceededError>
    /** Answer one batchable read exactly as its `GET` answers the caller. */
    readonly read: (
      path: string,
      query: Readonly<Record<string, BatchedReadQueryValue>>
    ) => Effect.Effect<BatchedReadAnswer, BatchedReadDispatchError>
    /** The answer to a read naming any other path: the app's unknown-address answer. */
    readonly unknownAddress: BatchedReadAnswer
    /**
     * Told the keys of a page's reads its page stopped waiting for while they
     * still run, and only then: each such read's answer is held for its
     * island once it settles. A dispatch that is no page's
     * leaves it out.
     */
    readonly unwaited?: (keys: readonly string[]) => Effect.Effect<void>
  }
>()('sovrium/BatchedReadDispatch') {}

/**
 * The key, on the `env` the request handler is called with, under which a
 * read dispatched by a batch says what it is. Only this process can set it:
 * an outside request reaches the handler with the listener's own `env`, and
 * no header, query or body can put a symbol there.
 */
export const BATCHED_READ_ENV_KEY: unique symbol = Symbol('sovrium.batched-read')

/**
 * Whether a request was dispatched by a batch of reads, read off the `env` its
 * handler was called with: already counted against the read budget, and
 * counted into the batch's statement count.
 */
export const isBatchedReadEnv = (env: unknown): boolean =>
  env !== null &&
  typeof env === 'object' &&
  (env as { readonly [BATCHED_READ_ENV_KEY]?: unknown })[BATCHED_READ_ENV_KEY] === true
