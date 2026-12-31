/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect, Layer } from 'effect'
import {
  ForeignWrites,
  type ForeignWritesShape,
  type ForeignWritesVerdict,
} from '@/application/ports/services/foreign-writes'
import { builtDriverHandles } from '@/infrastructure/database/drizzle/db-bun'
import { logError } from '@/infrastructure/logging/logger'
import { bumpWholeDatabase } from './write-generations'

/**
 * Writes from another process on SQLite: `PRAGMA data_version`.
 *
 * The server holds one `bun:sqlite` connection for the whole process; the
 * number `PRAGMA data_version` answers on it changes when ANOTHER connection
 * has committed since it last asked (another process, or the schema
 * initializer's own connection at boot and on a config reload), and never for
 * this connection's own writes or checkpoints. So each check reads it, and
 * when it differs from the value last seen, every table of the database moves
 * at once (the probe cannot say which table changed) before anything compares
 * generations. A busy single-process app keeps its generations: only another
 * connection's commits move them.
 *
 * The probe runs through the connection's gate, outside any request's open
 * transaction, where it would answer the value from that transaction's start
 * and hide a command's commit; and outside the counting logger, since it reads
 * no row. A probe that fails answers `unknown`: that lookup reads live and
 * keeps nothing.
 */

/** `PRAGMA data_version` could not be read. */
class DataVersionReadError extends Data.TaggedError('DataVersionReadError')<{
  readonly cause: unknown
}> {}

/** How long one probe may wait for the connection (it waits behind an open transaction). */
const PROBE_TIMEOUT = '5 seconds'

/** The source of the number: the shared connection's, unless a test hands its own. */
export type DataVersionSource = () => Promise<number> | undefined

/**
 * The check over `source`. The first value read moves every table too: the
 * process cannot know what another one committed before it first asked.
 */
export const makeSqliteForeignWrites = (source: DataVersionSource): ForeignWritesShape => {
  const seen: { value: number | undefined } = { value: undefined }
  const probe = Effect.tryPromise({
    try: async () => {
      const pending = source()
      if (pending === undefined) throw new Error('the database is not SQLite')
      return pending
    },
    catch: (cause) => new DataVersionReadError({ cause }),
  })
  const catchUp = probe.pipe(
    Effect.timeout(PROBE_TIMEOUT),
    Effect.map((value): ForeignWritesVerdict => {
      if (seen.value !== value) {
        seen.value = value
        bumpWholeDatabase()
      }
      return 'current'
    }),
    // Logged with its cause, then answered as "cannot tell": read live, keep nothing.
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[foreign-writes] PRAGMA data_version could not be read', cause))
    ),
    Effect.catchCause(() => Effect.succeed<ForeignWritesVerdict>('unknown')),
    Effect.withSpan('cache.foreign-writes-probe')
  )
  return {
    // One process holds the file's writes: nothing to wait for.
    admitWrite: Effect.succeed(true),
    catchUp,
    // The probe has no proof that ages: its verdict is told at once, never waited for.
    catchUpWithin: () => catchUp,
  }
}

/**
 * The SQLite foreign-writes check of a server. Built with the server's
 * runtime; it holds no resource of its own (the connection is the database
 * layer's), so building it opens nothing. Installed by a server's runtime
 * (`foreign-writes-live.ts`); nothing consults it before the read-set cache.
 */
export const SqliteForeignWritesLive = Layer.effect(
  ForeignWrites,
  Effect.sync(() => makeSqliteForeignWrites(() => builtDriverHandles().dataVersion?.()))
)
