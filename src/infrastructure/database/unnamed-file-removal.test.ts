/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A stored file goes only while no record names it, whatever shape names it,
 * and a write names only a file that is still there. On SQLite, the engine the
 * unit suite runs; the locks PostgreSQL takes are walked by the bucket specs.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { UNATTRIBUTED_BUCKET } from '@/application/ports/services/storage-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { confirmReferences } from './table-queries/mutation-helpers/reference-confirmation'
import { removeFilesUnlessNamed, removeFileUnlessNamed } from './unnamed-file-removal'
import type { App } from '@/domain/models/app'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'

const app = {
  name: 'agency',
  buckets: [{ name: 'contracts' }],
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'contract', type: 'single-attachment', bucket: 'contracts' },
        { id: 2, name: 'annexes', type: 'multiple-attachments', bucket: 'contracts' },
      ],
    },
  ],
} as unknown as App

const rollbackApp = {
  ...app,
  automations: [{ name: 'renew', onFailure: 'rollback' }],
} as unknown as App

const KEY = '0b7e2c1a-1d2f-4a3b-8c4d-5e6f7a8b9c0d-bail signé.pdf'

/** A catalogue holding `keys`, stored in the database itself, and one row per cell given. */
const agency = (
  keys: readonly string[],
  cells: readonly { contract?: string; annexes?: string }[] = []
) => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  client.run(
    'CREATE TABLE clients (id INTEGER PRIMARY KEY, contract TEXT, annexes TEXT, deleted_at TEXT)'
  )
  for (const key of keys) {
    client.run(
      `INSERT INTO system_file_storage_metadata (id, key, filename, mime_type, size, storage_provider, bucket, created_at)
       VALUES (?, ?, 'f', 'application/pdf', 1, 'bytea', 'contracts', 0)`,
      [key, key]
    )
  }
  for (const { contract, annexes } of cells) {
    client.run('INSERT INTO clients (contract, annexes) VALUES (?, ?)', [
      contract ?? null,
      annexes ?? null,
    ])
  }
  const db = orm as unknown as PortableDb
  const dialect = beyondOrganizations(dialectOf('sqlite'))
  return {
    stored: () =>
      client.query<{ key: string }, []>('SELECT key FROM system_file_storage_metadata').all()
        .length,
    remove: (key: string, except?: { tableName: string; recordId: string }, bucket = 'contracts') =>
      Effect.runPromise(
        removeFileUnlessNamed({ client: db, dialect })(app, { key, bucket }, except)
      ),
    /** Several files at once, in one transaction. */
    removeTogether: (asked: readonly string[], except?: { tableName: string; recordId: string }) =>
      Effect.runPromise(
        removeFilesUnlessNamed({ client: db, dialect })(
          app,
          asked.map((key) => ({ key, bucket: 'contracts' })),
          except
        )
      ),
    /** The same, in an app one of whose automations undoes the runs that fail. */
    removeWithRollback: (key: string) =>
      Effect.runPromise(
        removeFileUnlessNamed({ client: db, dialect })(rollbackApp, { key, bucket: 'contracts' })
      ),
    /** A run under way, whose journal keeps `previous` for its one write. */
    journal: (previous: unknown) => {
      client.run('PRAGMA foreign_keys = OFF')
      client.run(
        `INSERT INTO system_automation_run_writes (id, run_id, seq, table_name, record_id, kind, previous, bytes, created_at)
         VALUES ('w1', 'run-1', 1, 'clients', '1', 'update', ?, 1, 0)`,
        [JSON.stringify(previous)]
      )
    },
    removeUnattributed: (key: string) =>
      Effect.runPromise(
        removeFileUnlessNamed({ client: db, dialect })(app, { key, bucket: UNATTRIBUTED_BUCKET })
      ),
    confirm: (ids: readonly string[]) =>
      confirmReferences({ tx: db as unknown as PortableTx, dialect }, 'clients', [
        { names: 'file', field: 'contract', ids },
      ]),
  }
}

describe('removeFileUnlessNamed', () => {
  test('a file nothing names goes, and is missing after', async () => {
    const { remove, stored } = agency([KEY])
    expect(await remove(KEY)).toBe('removed')
    expect(stored()).toBe(0)
    expect(await remove(KEY)).toBe('missing')
  })

  test.each([
    ['its key', { contract: KEY }],
    ['a list', { annexes: JSON.stringify(['other.pdf', KEY]) }],
    ['its details', { contract: JSON.stringify({ key: KEY, name: 'bail' }) }],
    ['its address', { contract: `/api/buckets/contracts/files/${encodeURIComponent(KEY)}` }],
    [
      'an object with its address',
      {
        contract: JSON.stringify({
          url: `/api/buckets/contracts/files/${encodeURIComponent(KEY)}`,
        }),
      },
    ],
  ])('a file named by %s stays', async (_shape, cell) => {
    const { remove, stored } = agency([KEY], [cell])
    expect(await remove(KEY)).toBe('named')
    expect(stored()).toBe(1)
  })

  test('a path with an accent is found in the address that spells it', async () => {
    const key = 'plans/été 2026.pdf'
    const encoded = `/api/buckets/contracts/files/${encodeURI(key)}`
    expect(await agency([key], [{ contract: encoded }]).remove(key)).toBe('named')
  })

  test('a cell naming another file whose key starts alike keeps nothing', async () => {
    const alike = `${KEY.slice(0, 36)}-annexe.pdf`
    const { remove, stored } = agency([KEY], [{ contract: alike }])
    expect(await remove(KEY)).toBe('removed')
    expect(stored()).toBe(0)
  })

  test('a file whose key a cell may spell otherwise is never judged unnamed', async () => {
    const key = 'plans/le "bon" plan.pdf'
    const { remove, stored } = agency([key])
    expect(await remove(key)).toBe('named')
    expect(stored()).toBe(1)
  })

  test('the record left out no longer counts, and another one does', async () => {
    const except = { tableName: 'clients', recordId: '1' }
    expect(await agency([KEY], [{ contract: KEY }]).remove(KEY, except)).toBe('removed')
    const two = agency([KEY], [{ contract: KEY }, { contract: KEY }])
    expect(await two.remove(KEY, except)).toBe('named')
  })

  test('a file recorded under another bucket is not this one; no bucket named finds it', async () => {
    const { remove, removeUnattributed, stored } = agency([KEY])
    expect(await remove(KEY, undefined, 'minutes')).toBe('missing')
    expect(stored()).toBe(1)
    expect(await removeUnattributed(KEY)).toBe('removed')
  })

  test('a file a run under way may still give back to a record stays', async () => {
    const { journal, removeWithRollback, stored } = agency([KEY])
    journal({ before: { contract: KEY }, after: { contract: 'new.pdf' } })
    expect(await removeWithRollback(KEY)).toBe('named')
    expect(stored()).toBe(1)
  })

  test('a file its journal only lists as written or replaced is given back by nothing', async () => {
    const { journal, removeWithRollback } = agency([KEY])
    journal({ before: { contract: null }, after: { contract: KEY }, filesLetGo: [{ key: KEY }] })
    expect(await removeWithRollback(KEY)).toBe('removed')
  })
})

describe('removeFilesUnlessNamed', () => {
  test('each file is answered in its place: gone, still named, or not stored', async () => {
    const { removeTogether, stored } = agency(
      ['plan.pdf', 'rules.pdf', 'terms.pdf'],
      [{ annexes: JSON.stringify(['rules.pdf']) }]
    )
    expect(await removeTogether(['terms.pdf', 'rules.pdf', 'absent.pdf', 'plan.pdf'])).toEqual([
      'removed',
      'named',
      'missing',
      'removed',
    ])
    expect(stored()).toBe(1)
  })

  test('a key another one contains is judged for itself', async () => {
    const { removeTogether } = agency(['plan.pdf', 'old-plan.pdf'], [{ contract: 'old-plan.pdf' }])
    expect(await removeTogether(['plan.pdf', 'old-plan.pdf'])).toEqual(['removed', 'named'])
  })

  test('the record left out names none of them, another record still does', async () => {
    const annexes = JSON.stringify(['plan.pdf', 'rules.pdf'])
    const { removeTogether } = agency(
      ['plan.pdf', 'rules.pdf'],
      [{ annexes }, { contract: 'rules.pdf' }]
    )
    expect(
      await removeTogether(['plan.pdf', 'rules.pdf'], { tableName: 'clients', recordId: '1' })
    ).toEqual(['removed', 'named'])
  })

  test('a file named by more records than one read answers hides none of the others', async () => {
    const alike = Array.from({ length: 200 }, () => ({ contract: 'logo.pdf' }))
    const { removeTogether } = agency(
      ['logo.pdf', 'rules.pdf', 'terms.pdf'],
      [...alike, { contract: 'rules.pdf' }, { contract: 'old-terms.pdf' }]
    )
    expect(await removeTogether(['logo.pdf', 'terms.pdf', 'rules.pdf'])).toEqual([
      'named',
      'removed',
      'named',
    ])
  })

  test('a key a cell may spell otherwise stays without keeping the others', async () => {
    const { removeTogether } = agency(['le "bon" plan.pdf', 'plan.pdf'])
    expect(await removeTogether(['le "bon" plan.pdf', 'plan.pdf'])).toEqual(['named', 'removed'])
  })
})

describe('confirmReferences of a file', () => {
  test('a stored file is confirmed; one that is gone fails the write, naming the field', async () => {
    const { confirm } = agency([KEY])
    await confirm([KEY])
    await expect(confirm([KEY, 'gone.pdf'])).rejects.toMatchObject({
      message: expect.stringContaining('contract'),
    })
  })

  test('a file gone long ago that a record of the table still names may be sent back', async () => {
    const { confirm } = agency([], [{ contract: 'old.pdf' }])
    await expect(confirm(['old.pdf'])).resolves.toBeUndefined()
  })
})
