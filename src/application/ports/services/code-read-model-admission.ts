/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data } from 'effect'
import type { CodeRunCaller } from '@/domain/models/app/read-models/code-run-admission-service'
import type { Effect } from 'effect'

/**
 * The engine's ceiling on `code` read-model runs at once, held by the server
 * that runs them (`code-run-admission-service.ts` holds the rule). A run takes
 * a slot before its code starts and gives it back however it ends.
 */

/** Every slot was taken and the run waited its two seconds, or the queue was full: the server's capacity. */
export class CodeReadModelBusyError extends Data.TaggedError('CodeReadModelBusyError')<{
  readonly retryAfterSeconds: number
  /** What the caller is told: the server is busy, nothing of the read model or its code. */
  readonly message: string
}> {}

/** The caller already holds her share of runs at once: her own load. */
export class CodeReadModelShareSpentError extends Data.TaggedError('CodeReadModelShareSpentError')<{
  readonly retryAfterSeconds: number
}> {}

export class CodeReadModelAdmission extends Context.Service<
  CodeReadModelAdmission,
  {
    /**
     * Run `run` in a slot of `caller`'s: at once when one is free, after a
     * wait of at most two seconds otherwise, or refused, never having run.
     * The slot is given back when `run` ends, however it ends.
     */
    readonly withSlot: <A, E, R>(
      caller: CodeRunCaller,
      run: Effect.Effect<A, E, R>
    ) => Effect.Effect<A, E | CodeReadModelBusyError | CodeReadModelShareSpentError, R>
  }
>()('CodeReadModelAdmission') {}
