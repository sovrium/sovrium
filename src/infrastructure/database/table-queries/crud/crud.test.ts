/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  CommittedRowChanges,
  type CommittedRowChange,
  type RowChangeCollector,
} from '@/application/ports/services/record-change-feed'
import { NO_ENCRYPTED_COLUMNS } from '@/domain/models/app/tables/write-only-field-service'
import { DatabaseError, ForeignKeyViolationError } from '@/infrastructure/database'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import {
  createRecord,
  deleteRecord,
  getRecord,
  listRecords,
  listTrash,
  permanentlyDeleteRecord,
  restoreRecord,
  updateRecord,
} from './crud'
import type {
  AdmittedReferences,
  HeldReference,
} from '@/application/ports/repositories/tables/record-write-references'
import type { Session } from '@/infrastructure/auth/better-auth/schema'

/** References as `admittedReferences` hands them over; these tables have no file to judge. */
const admitted = (references: readonly HeldReference[]) => references as AdmittedReferences

/** No encrypted column and nothing named: these tables store plain text. */
const NONE = { encrypted: NO_ENCRYPTED_COLUMNS, references: admitted([]) }

/**
 * The record CRUD seam against a REAL SQLite database.
 *
 * These functions take the client they run on. The one handed here is built
 * from `DATABASE_URL` on first use; pointing that variable at a dedicated temp
 * file — and dropping the memoized client before and after — runs every
 * statement for real without `mock.module()`, so the file passes alone, in any
 * order, and under `--isolate`.
 *
 * `tasks` carries `deleted_at` (soft delete); `notes` does not (hard delete).
 */

const session: Readonly<Session> = {
  id: 'session-1',
  userId: 'user-1',
  token: 'token-1',
  expiresAt: new Date('2099-01-01T00:00:00Z'),
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  ipAddress: null,
  userAgent: null,
  impersonatedBy: null,
  activeOrganizationId: null,
  signInMethod: null,
}

/** The SQLite dialect every call below runs on. */
const sqlite = beyondOrganizations(dialectOf('sqlite'))

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)

let priorDatabaseUrl: string | undefined
let tempDir: string
let dbPath: string
let raw: BunSqlite

beforeAll(async () => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-crud-'))
  dbPath = join(tempDir, 'crud.db')
  process.env['DATABASE_URL'] = `file:${dbPath}`
  resetDbCache()
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
  raw = new BunSqlite(dbPath)
  // The session's user, so each write's audit-trail row satisfies its foreign key.
  raw.run(
    `INSERT INTO auth_user (id, name, email, created_at, updated_at)
     VALUES ('user-1', 'Ada', 'ada@example.com', 0, 0)`
  )
})

afterAll(() => {
  raw.close()
  resetDbCache()
  if (priorDatabaseUrl !== undefined) process.env['DATABASE_URL'] = priorDatabaseUrl
  else delete process.env['DATABASE_URL']
  rmSync(tempDir, { recursive: true, force: true })
})

beforeEach(() => {
  raw.run('DROP TABLE IF EXISTS tasks')
  raw.run('DROP TABLE IF EXISTS notes')
  raw.run(
    `CREATE TABLE tasks (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       title TEXT,
       status TEXT DEFAULT 'todo',
       deleted_at TEXT
     )`
  )
  raw.run('CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT)')
  raw.run(
    `INSERT INTO tasks (id, title, status, deleted_at) VALUES
       (1, 'Write spec', 'todo', NULL),
       (2, 'Ship it', 'done', NULL),
       (3, 'Old idea', 'todo', '2026-01-02T00:00:00.000Z')`
  )
  raw.run(`INSERT INTO notes (id, body) VALUES (1, 'Remember the milk')`)
})

const titles = (rows: readonly Record<string, unknown>[]) => rows.map((row) => row['title'])

describe('listRecords', () => {
  test('hides soft-deleted rows by default', async () => {
    const rows = await run(
      listRecords(getDb(), sqlite, { session, tableName: 'tasks', sort: 'id:asc' })
    )
    expect(titles(rows)).toEqual(['Write spec', 'Ship it'])
  })

  test('includes soft-deleted rows when asked', async () => {
    const rows = await run(
      listRecords(getDb(), sqlite, {
        session,
        tableName: 'tasks',
        includeDeleted: true,
        sort: 'id:asc',
      })
    )
    expect(titles(rows)).toEqual(['Write spec', 'Ship it', 'Old idea'])
  })

  test('applies a field filter', async () => {
    const rows = await run(
      listRecords(getDb(), sqlite, {
        session,
        tableName: 'tasks',
        filter: { and: [{ field: 'status', operator: 'equals', value: 'done' }] },
      })
    )
    expect(titles(rows)).toEqual(['Ship it'])
  })

  test('fails with a DatabaseError naming the table when it does not exist', async () => {
    const failure = await run(
      listRecords(getDb(), sqlite, { session, tableName: 'missing' }).pipe(Effect.flip)
    )
    expect(failure).toBeInstanceOf(DatabaseError)
    expect(failure.message).toContain('Failed to list records from missing')
  })
})

describe('listTrash', () => {
  test('returns only soft-deleted rows', async () => {
    const rows = await run(listTrash(getDb(), sqlite, { session, tableName: 'tasks' }))
    expect(rows.map((row) => row['id'])).toEqual([3])
  })

  test('is empty for a table with no deleted_at column', async () => {
    expect(await run(listTrash(getDb(), sqlite, { session, tableName: 'notes' }))).toEqual([])
  })
})

describe('getRecord', () => {
  test('returns the live row by id', async () => {
    const row = await run(
      getRecord(getDb(), beyondOrganizations(dialectOf('sqlite')))(session, 'tasks', '1')
    )
    expect(row).toEqual({ id: 1, title: 'Write spec', status: 'todo', deleted_at: null })
  })

  test('returns null for an unknown id, and for a soft-deleted one unless asked', async () => {
    expect(
      await run(
        getRecord(getDb(), beyondOrganizations(dialectOf('sqlite')))(session, 'tasks', '99')
      )
    ).toBeNull()
    expect(
      await run(getRecord(getDb(), beyondOrganizations(dialectOf('sqlite')))(session, 'tasks', '3'))
    ).toBeNull()
    expect(
      (
        await run(
          getRecord(getDb(), beyondOrganizations(dialectOf('sqlite')))(session, 'tasks', '3', true)
        )
      )?.['title']
    ).toBe('Old idea')
  })
})

describe('createRecord', () => {
  test('inserts the row, returns it as stored, and records who created it', async () => {
    const created = await run(
      createRecord(getDb(), sqlite)(session, 'tasks', { title: 'Review PR' }, NONE)
    )

    expect(created['title']).toBe('Review PR')
    expect(created['status']).toBe('todo')
    expect(
      raw.query('SELECT title, status FROM tasks WHERE id = ?').get(created['id'] as number)
    ).toEqual({
      title: 'Review PR',
      status: 'todo',
    })
    expect(
      raw
        .query(
          `SELECT action, user_id FROM system_activity_logs
           WHERE table_name = 'tasks' AND record_id = ?`
        )
        .all(String(created['id']))
    ).toEqual([{ action: 'create', user_id: 'user-1' }])
  })

  test('with no field, inserts a row with every column at its default', async () => {
    const created = await run(createRecord(getDb(), sqlite)(session, 'tasks', {}, NONE))

    expect(created['title']).toBeNull()
    expect(created['status']).toBe('todo')
    expect(raw.query('SELECT COUNT(*) AS n FROM tasks').get()).toEqual({ n: 4 })
  })
})

/** The accounts a `crew` list names. */
const crewOf = (ids: readonly string[]) => admitted([{ names: 'account', field: 'crew', ids }])

/**
 * A list of people names accounts no foreign key can check. The application
 * refuses an unknown one early; the repository confirms them again inside the
 * write's own transaction, so an account erased between that early check and
 * the store is refused rather than stored.
 */
describe('a list of people, confirmed inside the write', () => {
  beforeEach(() => {
    raw.run('DROP TABLE IF EXISTS shifts')
    raw.run('CREATE TABLE shifts (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, crew TEXT)')
    raw.run(`DELETE FROM auth_user WHERE id = 'relief-1'`)
    raw.run(
      `INSERT INTO auth_user (id, name, email, created_at, updated_at)
       VALUES ('relief-1', 'Relief Hand', 'relief@desk.example', 0, 0)`
    )
  })

  test('stores the list when every account it names exists', async () => {
    const created = await run(
      createRecord(getDb(), sqlite)(
        session,
        'shifts',
        { title: 'Harbour watch', crew: '["user-1","relief-1"]' },
        { ...NONE, references: crewOf(['user-1', 'relief-1']) }
      )
    )
    expect(created['title']).toBe('Harbour watch')
  })

  test('a create naming an account removed after the early check is refused, and keeps nothing', async () => {
    // The early check saw her; her account is gone before the store.
    raw.run(`DELETE FROM auth_user WHERE id = 'relief-1'`)

    const failure = await run(
      createRecord(getDb(), sqlite)(
        session,
        'shifts',
        { title: 'Harbour watch', crew: '["user-1","relief-1"]' },
        { ...NONE, references: crewOf(['user-1', 'relief-1']) }
      ).pipe(Effect.flip)
    )

    expect(failure).toBeInstanceOf(ForeignKeyViolationError)
    expect((failure as ForeignKeyViolationError).fieldName).toBe('crew')
    expect(raw.query('SELECT COUNT(*) AS n FROM shifts').get()).toEqual({ n: 0 })
  })

  test('an update naming an account removed after the early check is refused, and changes nothing', async () => {
    raw.run(`INSERT INTO shifts (id, title, crew) VALUES (1, 'Night watch', '["user-1"]')`)
    raw.run(`DELETE FROM auth_user WHERE id = 'relief-1'`)

    const failure = await run(
      updateRecord(getDb(), sqlite)(session, 'shifts', '1', {
        ...NONE,
        fields: { crew: '["user-1","relief-1"]' },
        references: crewOf(['user-1', 'relief-1']),
      }).pipe(Effect.flip)
    )

    expect(failure).toBeInstanceOf(ForeignKeyViolationError)
    expect(raw.query('SELECT crew FROM shifts WHERE id = 1').get()).toEqual({ crew: '["user-1"]' })
  })
})

describe('updateRecord', () => {
  test('writes the fields and returns the updated row', async () => {
    const updated = await run(
      updateRecord(getDb(), sqlite)(session, 'tasks', '1', { fields: { status: 'done' }, ...NONE })
    )

    expect(updated['status']).toBe('done')
    expect(raw.query('SELECT status FROM tasks WHERE id = 1').get()).toEqual({ status: 'done' })
  })

  test('with no field and no link, leaves the row as it was', async () => {
    const updated = await run(
      updateRecord(getDb(), sqlite)(session, 'tasks', '2', { fields: {}, ...NONE })
    )

    expect(updated['title']).toBe('Ship it')
    expect(raw.query('SELECT title, status FROM tasks WHERE id = 2').get()).toEqual({
      title: 'Ship it',
      status: 'done',
    })
  })

  test('fails with a DatabaseError when the row does not exist', async () => {
    const failure = await run(
      updateRecord(getDb(), sqlite)(session, 'tasks', '99', {
        fields: { status: 'done' },
        ...NONE,
      }).pipe(Effect.flip)
    )
    expect(failure).toBeInstanceOf(DatabaseError)
  })
})

/** Run `write` inside a collector and hand back the rows it reported. */
const reportedBy = async (write: Effect.Effect<unknown, unknown>) => {
  const reported: CommittedRowChange[] = []
  const collector: RowChangeCollector = {
    active: true,
    report: (changes) => Effect.sync(() => void reported.push(...changes)),
  }
  await run(write.pipe(Effect.provideService(CommittedRowChanges, collector)))
  return reported
}

describe('updateRecord, reporting what it changed', () => {
  const link = { relatedTable: 'notes', linkTable: 'tasks_notes', relatedIds: [1] }

  beforeEach(() => {
    raw.run('DROP TABLE IF EXISTS tasks_notes')
    raw.run(
      'CREATE TABLE tasks_notes (task_id INTEGER, note_id INTEGER, PRIMARY KEY (task_id, note_id))'
    )
  })

  test('an update that only adds a link reports the record as updated', async () => {
    const reported = await reportedBy(
      updateRecord(getDb(), sqlite)(session, 'tasks', '2', { fields: {}, links: [link], ...NONE })
    )

    expect(raw.query('SELECT task_id, note_id FROM tasks_notes').all()).toEqual([
      { task_id: 2, note_id: 1 },
    ])
    expect(
      reported.map(({ tableName, event, recordId }) => ({ tableName, event, recordId }))
    ).toEqual([{ tableName: 'tasks', event: 'update', recordId: '2' }])
    expect(reported[0]?.row?.['title']).toBe('Ship it')
    expect(reported[0]?.previous?.['title']).toBe('Ship it')
  })

  test('an update that only removes a link reports the record as updated', async () => {
    raw.run('INSERT INTO tasks_notes (task_id, note_id) VALUES (2, 1)')
    const reported = await reportedBy(
      updateRecord(getDb(), sqlite)(session, 'tasks', '2', { fields: {}, unlinks: [link], ...NONE })
    )

    expect(raw.query('SELECT count(*) AS n FROM tasks_notes').get()).toEqual({ n: 0 })
    expect(reported.map((change) => change.event)).toEqual(['update'])
  })

  test('an update that names no field and no link reports nothing', async () => {
    const reported = await reportedBy(
      updateRecord(getDb(), sqlite)(session, 'tasks', '2', {
        fields: {},
        links: [{ ...link, relatedIds: [] }],
        ...NONE,
      })
    )

    expect(reported).toEqual([])
  })

  test('a links-only update of a record that does not exist reports nothing', async () => {
    const reported = await reportedBy(
      updateRecord(getDb(), sqlite)(session, 'tasks', '99', { fields: {}, links: [link], ...NONE })
    )

    expect(reported).toEqual([])
    expect(raw.query('SELECT count(*) AS n FROM tasks_notes').get()).toEqual({ n: 0 })
  })
})

describe('deleteRecord', () => {
  test('soft-deletes a row on a table that has deleted_at', async () => {
    const result = await run(
      deleteRecord(getDb(), sqlite)(session, 'tasks', '1', { app: { name: 'test' } })
    )

    expect(result.success).toBe(true)
    const row = raw.query('SELECT deleted_at FROM tasks WHERE id = 1').get() as {
      readonly deleted_at: string | null
    }
    expect(row.deleted_at).not.toBeNull()
  })

  test('hard-deletes a row on a table without deleted_at', async () => {
    const result = await run(
      deleteRecord(getDb(), sqlite)(session, 'notes', '1', { app: { name: 'test' } })
    )

    expect(result.success).toBe(true)
    expect(raw.query('SELECT COUNT(*) AS n FROM notes').get()).toEqual({ n: 0 })
  })
})

describe('permanentlyDeleteRecord', () => {
  test('removes the row even on a soft-delete table', async () => {
    expect(
      await run(
        permanentlyDeleteRecord(getDb(), sqlite)(session, 'tasks', '3', {
          appId: 'test',
          tables: [],
        })
      )
    ).toBe(true)
    expect(raw.query('SELECT COUNT(*) AS n FROM tasks WHERE id = 3').get()).toEqual({ n: 0 })
  })

  test('returns false when there is no such row', async () => {
    expect(
      await run(
        permanentlyDeleteRecord(getDb(), sqlite)(session, 'tasks', '99', {
          appId: 'test',
          tables: [],
        })
      )
    ).toBe(false)
  })
})

describe('restoreRecord', () => {
  test('clears deleted_at on a soft-deleted row and returns it', async () => {
    const restored = await run(restoreRecord(getDb(), sqlite)(session, 'tasks', '3'))

    expect(restored?.['deleted_at']).toBeNull()
    expect(raw.query('SELECT deleted_at FROM tasks WHERE id = 3').get()).toEqual({
      deleted_at: null,
    })
  })

  test('returns null for an unknown id', async () => {
    expect(await run(restoreRecord(getDb(), sqlite)(session, 'tasks', '99'))).toBeNull()
  })

  test('returns the not_deleted marker for a row that is live', async () => {
    expect(await run(restoreRecord(getDb(), sqlite)(session, 'tasks', '1'))).toEqual({
      _error: 'not_deleted',
    })
  })
})
