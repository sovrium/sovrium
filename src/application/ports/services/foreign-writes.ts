/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect, type Duration } from 'effect'

/**
 * What this process knows of the writes ANOTHER process made to its database.
 *
 * Write generations are counted per process, so a write made by `sovrium
 * seed`, `sovrium import --apply` or a hosted seed beside the running server
 * would never move them. This port is how the server learns of those writes
 * before it trusts anything it remembered: the read-set cache consults it
 * before every lookup and every store.
 *
 *  - On SQLite, `PRAGMA data_version`, read on the server's one connection
 *    outside any transaction: when it moved, another connection committed,
 *    and every table of the database moves at once.
 *  - On PostgreSQL, a listener on `sovrium_writes`: a command's signed notice
 *    moves the tables it names, an `all` notice every table. A heartbeat tells
 *    whether the listener still hears; while it does not, nothing kept may be
 *    served or stored. Every table moves once when a notice may have been
 *    lost (a heartbeat that never came back, a reconnection), never because
 *    a heartbeat came back late.
 *
 * Neither mechanism is a data statement: the probe reads no row, the heartbeat
 * runs outside every request, so a request's statement count never sees them.
 */

/**
 * Whether a kept answer may be served, and an answer kept, at this moment:
 *
 *  - `current`: this process has learned of every write another process
 *    committed before now, and its generations already moved for them;
 *  - `unknown`: it cannot tell (the probe failed, the listener does not hear,
 *    no mechanism runs). The caller reads live and keeps nothing.
 */
export type ForeignWritesVerdict = 'current' | 'unknown'

export interface ForeignWritesShape {
  /**
   * Bring the generations up to date with what other processes committed, and
   * answer whether they can be trusted now. Never fails: a check that cannot
   * be made answers `unknown`.
   */
  readonly catchUp: Effect.Effect<ForeignWritesVerdict>
  /**
   * {@link catchUp}, for a caller that may wait a moment for a verdict. When
   * the verdict is `unknown` only because the listener's last proof is older
   * than its window (it listens, its key is read, no reconnection is pending),
   * it waits for the next proof, at most `within`, and answers then. Every
   * other verdict is answered at once, every other `unknown` included. It
   * answers `current` exactly when {@link catchUp} would at that moment: the
   * wait widens nothing. Never fails; interrupted, it stops waiting.
   */
  readonly catchUpWithin: (within: Duration.Duration) => Effect.Effect<ForeignWritesVerdict>
  /**
   * Wait until this server may take a write, and answer whether it may. A
   * server that shares its database with others first says it is there, and
   * takes its first write only once every other server has had the time to
   * hear it: a write that arrives sooner waits, for under a second after the
   * server's start. `false` only when the server could not say it is there
   * for the whole of the longest wait: the write is then refused, to be sent
   * again. Reads never wait.
   */
  readonly admitWrite: Effect.Effect<boolean>
}

/**
 * The foreign writes of this process. The default runs no mechanism and so
 * answers `unknown`: a process that installed no Live never trusts a kept
 * answer.
 */
export const ForeignWrites = Context.Reference<ForeignWritesShape>('sovrium/ForeignWrites', {
  defaultValue: () => ({
    catchUp: Effect.succeed('unknown' as const),
    catchUpWithin: () => Effect.succeed('unknown' as const),
    admitWrite: Effect.succeed(true),
  }),
})
