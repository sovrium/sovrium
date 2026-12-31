/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Ref } from 'effect'
import { BackupWorkspace } from '@/application/ports/services/backup-workspace'
import { RestoreProgress } from '@/application/ports/services/restore-progress'
import { causeLines, restoreRefusal, restoreStopped } from './restore-refusal'
import type { PostgresReplayEnd } from '@/application/ports/services/backup-workspace'

const LEFT_AS_IT_WAS =
  "The PostgreSQL database was left as it was, and so were the data directory and the project. Fix the cause above, then run the same 'sovrium restore' command again."

const MAY_HOLD_PART =
  "The PostgreSQL database may hold a part of the dump. The data directory and the project were not written. Look at the database before you run 'sovrium restore' again."

const HOLDS_PSQL_COMMAND =
  'The PostgreSQL dump holds a command for the psql program itself, and a restore replays SQL only'

/** Whether `psql` stopped at a line meant for itself: it names the one such line it still takes. */
const isPsqlCommandRefused = (cause: unknown): boolean =>
  cause instanceof Error && /psql:<stdin>:\d+: (?!ERROR)[^\n]*\\unrestrict/.test(cause.message)

/** What a replay that stopped says: that nothing was restored only when nothing of it was kept. */
const replayFailure = ({ cause, leftAsItWas }: Extract<PostgresReplayEnd, { kind: 'stopped' }>) => {
  const detail = causeLines(cause)
  if (isPsqlCommandRefused(cause)) {
    return leftAsItWas
      ? restoreRefusal(
          HOLDS_PSQL_COMMAND,
          "Make the backup again with 'sovrium backup', or restore from another copy of it.",
          detail
        )
      : restoreStopped(HOLDS_PSQL_COMMAND, MAY_HOLD_PART, detail)
  }
  return restoreStopped(
    'Sovrium could not replay the PostgreSQL dump with psql, and the restore stopped there',
    leftAsItWas ? LEFT_AS_IT_WAS : MAY_HOLD_PART,
    detail
  )
}

/**
 * Replay a PostgreSQL dump in one transaction, kept only once the whole dump has
 * arrived: a replay that fails or is interrupted leaves the database as it was.
 * An interruption ends the replay and waits for the database to say so. The caller
 * is told just before it starts.
 */
export const replayPostgresDump = Effect.fn('server.restore-replay-postgres')(function* (
  databaseUrl: string,
  dump: Uint8Array,
  replace: boolean
) {
  const workspace = yield* BackupWorkspace
  const { beforeReplay, mayHoldPart } = yield* RestoreProgress
  yield* beforeReplay(yield* workspace.postgresNames(databaseUrl))
  const end = yield* Effect.acquireUseRelease(
    Effect.andThen(
      Ref.set(mayHoldPart, true),
      workspace.startPostgresReplay(databaseUrl, dump, replace)
    ),
    (replay) => replay.ended,
    (replay) =>
      replay.stop.pipe(
        Effect.andThen(replay.ended),
        Effect.flatMap((ended) =>
          ended.kind === 'stopped' && ended.leftAsItWas ? Ref.set(mayHoldPart, false) : Effect.void
        )
      )
  )
  return end.kind === 'replayed' ? undefined : yield* replayFailure(end)
})
