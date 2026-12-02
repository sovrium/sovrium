/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect, Result } from 'effect'
import { keptPageRows } from '@/application/use-cases/tables/kept-answer'
import {
  publishedDomainContext,
  runDomainPromise,
  withKeptPageRows,
} from '@/infrastructure/logging/request-effect'
import type { KeepPageRows } from '@/application/ports/services/read-set-cache'
import type { Context } from 'hono'

/**
 * A page's draw, its reads of a table answered from what the request's server
 * keeps (`kept-answer.ts`): the draw runs inside the scope the renderer's data
 * reader looks in (`kept-reads-scope.ts`), with this request's own services
 * behind it. A request carrying no services (a harness without a runtime)
 * draws as before, every read live.
 */

/** A rows read that rejected: the render's own failure, carried as it is. */
class RowsReadFailed extends Data.TaggedError('RowsReadFailed')<{ readonly cause: unknown }> {}

/** The way a draw of the request `c` received reads a table through its kept answers. */
const keepRowsOf =
  (c: Context): KeepPageRows =>
  async (read, rows, codec) => {
    const live = Effect.tryPromise({ try: rows, catch: (cause) => new RowsReadFailed({ cause }) })
    const outcome = await runDomainPromise(c, Effect.result(keptPageRows(read, live, codec)))
    if (Result.isFailure(outcome)) throw outcome.failure.cause
    return outcome.success
  }

/** `draw`, its reads of a table going through the answers this request's server keeps. */
export const drawWithKeptRows = <P>(c: Context, draw: () => Promise<P>): Promise<P> =>
  publishedDomainContext(c) === undefined ? draw() : withKeptPageRows(keepRowsOf(c), draw)
