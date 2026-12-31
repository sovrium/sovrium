/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { BackupWorkspace, type PsqlAbility } from '@/application/ports/services/backup-workspace'
import { oldPsqlNote, refuseOldPsql } from './psql-requirement'
import type { BackupDatabaseSource } from './backup-programs'

const POSTGRES: BackupDatabaseSource = { dialect: 'postgres', url: 'postgres://db.internal/app' }

/** A machine whose `psql` answers this, and nothing else of it can be asked. */
const machine = (ability: PsqlAbility) =>
  Effect.provideService(BackupWorkspace, {
    psqlAbility: () => Effect.succeed(ability),
  } as unknown as BackupWorkspace['Service'])

const refusalOf = (ability: PsqlAbility) =>
  Effect.runPromise(
    refuseOldPsql().pipe(
      Effect.match({ onFailure: (refusal) => refusal, onSuccess: () => undefined }),
      machine(ability)
    )
  )

const noteOf = (ability: PsqlAbility, database: BackupDatabaseSource = POSTGRES) =>
  Effect.runPromise(oldPsqlNote(database).pipe(machine(ability)))

describe('refuseOldPsql', () => {
  test('lets a psql that has the mode through', async () => {
    expect(await refusalOf({ kind: 'replays-sql-only' })).toBeUndefined()
  })

  test.each([
    ['16.9', 'and the one on PATH is 16.9'],
    [undefined, 'and the one on PATH is older'],
  ])('names the versions to install and the one found: %p', async (version, found) => {
    const refusal = await refusalOf({ kind: 'too-old', version })
    expect(refusal?.reason).toBe(
      `Restoring a PostgreSQL backup needs psql 17.6 or later (16.10 or later for 16, 15.14 or later for 15), ${found}`
    )
    expect(refusal?.guidance).toStartWith(
      'The database, the data directory and the project are as they were. Update the PostgreSQL client tools'
    )
  })

  test('says of one that does not answer that it did not, and claims no version', async () => {
    const refusal = await refusalOf({ kind: 'no-answer' })
    expect(refusal?.reason).toEndWith('and the one on PATH did not say what it can do')
    expect(refusal?.guidance).toContain("Run 'psql --version'")
  })
})

describe('oldPsqlNote', () => {
  test('names the versions a restore needs and the one found', async () => {
    expect(await noteOf({ kind: 'too-old', version: '16.9' })).toBe(
      'The psql on PATH (16.9) is too old to restore this backup: a restore needs psql 17.6 or later (16.10 or later for 16, 15.14 or later for 15).'
    )
    expect(await noteOf({ kind: 'too-old', version: undefined })).toStartWith(
      'The psql on PATH is too old'
    )
  })

  test('says nothing of a psql that can restore, or gives no answer', async () => {
    expect(await noteOf({ kind: 'replays-sql-only' })).toBeUndefined()
    expect(await noteOf({ kind: 'no-answer' })).toBeUndefined()
  })

  test('says nothing of psql for an app on SQLite', async () => {
    const sqlite: BackupDatabaseSource = { dialect: 'sqlite', path: '/srv/app/database.db' }
    expect(await noteOf({ kind: 'too-old', version: '16.9' }, sqlite)).toBeUndefined()
  })
})
