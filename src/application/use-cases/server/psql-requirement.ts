/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `psql` a PostgreSQL backup needs to be restored: one that has the mode
 * where it takes SQL and none of its own commands. `sovrium restore` refuses
 * without it, and `sovrium backup` says so on the day of the backup.
 */

import { Effect } from 'effect'
import { BackupWorkspace } from '@/application/ports/services/backup-workspace'
import { restoreRefusal } from './restore-refusal'
import type { BackupDatabaseSource } from './backup-programs'

/** The first versions that have the mode, the most recent series first. */
const NEEDED_PSQL = 'psql 17.6 or later (16.10 or later for 16, 15.14 or later for 15)'

const UNCHANGED = 'The database, the data directory and the project are as they were.'

/** How long a restore waits for `psql` to answer; it can do nothing without it. */
const RESTORE_TIMEOUT_MS = 30_000

/** How long after its start a backup still listens for `psql`. */
const BACKUP_TIMEOUT_MS = 5000

/** Refuse a restore whose `psql` has not the mode, or does not say. Connects to nothing. */
export const refuseOldPsql = Effect.fn('server.restore-refuse-old-psql')(function* () {
  const workspace = yield* BackupWorkspace
  const ability = yield* workspace.psqlAbility(RESTORE_TIMEOUT_MS)
  if (ability.kind === 'replays-sql-only') return undefined
  const needs = `Restoring a PostgreSQL backup needs ${NEEDED_PSQL}`
  return yield* ability.kind === 'too-old'
    ? restoreRefusal(
        `${needs}, and the one on PATH is ${ability.version ?? 'older'}`,
        `${UNCHANGED} Update the PostgreSQL client tools, keeping your server's own major version, then run 'sovrium restore' again.`
      )
    : restoreRefusal(
        `${needs}, and the one on PATH did not say what it can do`,
        `${UNCHANGED} Run 'psql --version' to see what it answers, repair or update the PostgreSQL client tools, then run 'sovrium restore' again.`
      )
})

/**
 * The line a backup of `database` adds when the `psql` of this machine is too
 * old to restore it. None when it is recent enough, absent or silent: the
 * restore may happen on another machine.
 */
export const oldPsqlNote = Effect.fn('server.backup-old-psql-note')(function* (
  database: BackupDatabaseSource
) {
  if (database.dialect !== 'postgres') return undefined
  const workspace = yield* BackupWorkspace
  const ability = yield* workspace.psqlAbility(BACKUP_TIMEOUT_MS)
  if (ability.kind !== 'too-old') return undefined
  const found = ability.version === undefined ? '' : ` (${ability.version})`
  return `The psql on PATH${found} is too old to restore this backup: a restore needs ${NEEDED_PSQL}.`
})
