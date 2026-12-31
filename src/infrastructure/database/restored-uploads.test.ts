/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterAll, describe, expect, test } from 'bun:test'
import { isStoreMark } from '@/domain/kernel/identity/store-identity'
import { markText } from '@/infrastructure/storage/store-mark'
import { destinationStore, restoredFileStore, settleSqliteBackupUploads } from './restored-uploads'

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-restored-uploads-'))

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true })
})

/** A backup's database: an invoice and a quote settled, a payslip owed, a draft in flight. */
const backupDatabase = (options: { readonly withStore: boolean }): Uint8Array => {
  const sqlite = new Database(':memory:')
  try {
    sqlite.run(
      `CREATE TABLE system_file_storage_metadata (key text PRIMARY KEY, storage_provider text NOT NULL, created_at integer NOT NULL DEFAULT 0${options.withStore ? ', store text' : ''})`
    )
    sqlite.run('CREATE TABLE system_owed_object_deletes (store text, key text, token text)')
    const insert = options.withStore
      ? 'INSERT INTO system_file_storage_metadata (key, storage_provider, store) VALUES (?, ?, ?)'
      : 'INSERT INTO system_file_storage_metadata (key, storage_provider) VALUES (?, ?)'
    const row = (key: string, provider: string) =>
      sqlite.run(insert, options.withStore ? [key, provider, 'local:/srv/old'] : [key, provider])
    row('invoices/invoice-12.pdf', 'local')
    row('quotes/quote-3.pdf', 'local')
    row('drafts/draft.pdf', 'claim:local:token:sent')
    sqlite.run(
      "INSERT INTO system_owed_object_deletes VALUES ('local:/srv/old', 'payslips/payslip-9.pdf', 't')"
    )
    return new Uint8Array(sqlite.serialize())
  } finally {
    sqlite.close()
  }
}

const archived = [
  'invoices/invoice-12.pdf',
  'payslips/payslip-9.pdf',
  'drafts/draft.pdf',
  'loose/uploaded-during-backup.pdf',
]

const storesIn = (database: Uint8Array): Record<string, string | null> => {
  const sqlite = Database.deserialize(database, true)
  try {
    return Object.fromEntries(
      sqlite
        .query<{ readonly key: string; readonly store: string | null }, []>(
          'SELECT key, store FROM system_file_storage_metadata ORDER BY key'
        )
        .all()
        .map((row) => [row.key, row.store])
    )
  } finally {
    sqlite.close()
  }
}

describe('settleSqliteBackupUploads', () => {
  test('leaves claims, owed bytes and undescribed bytes in the backup, from its own database', () => {
    const { plan } = settleSqliteBackupUploads(
      backupDatabase({ withStore: true }),
      archived,
      join(scratch, 'storage')
    )
    expect(plan.restored).toEqual(['invoices/invoice-12.pdf'])
    expect(plan.leftBehind).toEqual(['payslips/payslip-9.pdf', 'drafts/draft.pdf'])
    expect(plan.undescribed).toEqual(['loose/uploaded-during-backup.pdf'])
  })

  test('re-keys only the files it restores, to the store of the folder they are written to', () => {
    const folder = join(scratch, 'new-data', 'storage')
    const { database, plan } = settleSqliteBackupUploads(
      backupDatabase({ withStore: true }),
      archived,
      folder
    )
    // A new folder is a new store, named by the mark the restore writes first.
    expect(isStoreMark(plan.folderStore)).toBe(true)
    expect(storesIn(database)).toEqual({
      'drafts/draft.pdf': 'local:/srv/old',
      'invoices/invoice-12.pdf': plan.folderStore ?? '',
      // Its bytes are not in the archive, so the restore did not write them.
      'quotes/quote-3.pdf': 'local:/srv/old',
    })
  })

  test('files written for a server reading an object store record no store', () => {
    const { database } = settleSqliteBackupUploads(
      backupDatabase({ withStore: true }),
      archived,
      undefined
    )
    expect(storesIn(database)['invoices/invoice-12.pdf']).toBeNull()
  })

  test('a backup taken before stores were recorded comes back unchanged', () => {
    const before = backupDatabase({ withStore: false })
    const { database, plan } = settleSqliteBackupUploads(before, archived, scratch)
    expect(database).toBe(before)
    expect(plan.restored).toEqual(['invoices/invoice-12.pdf'])
  })

  test('a database that cannot be read throws, so nothing is written', () => {
    expect(() =>
      settleSqliteBackupUploads(new TextEncoder().encode('not a database'), archived, scratch)
    ).toThrow()
  })
})

describe('restoredFileStore', () => {
  test('the database, a folder, or none', () => {
    const folderStore = 'local:0c9b8a7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d'
    expect(restoredFileStore({ intoDatabase: true, folderStore })).toBe('bytea')
    expect(restoredFileStore({ intoDatabase: false, folderStore })).toBe(folderStore)
    expect(restoredFileStore({ intoDatabase: false, folderStore: undefined })).toBeNull()
  })
})

describe('destinationStore', () => {
  const kept = 'local:4a3b2c1d-0e9f-4a8b-9c7d-6e5f4a3b2c1d'
  const other = 'local:5b4c3d2e-1f0a-4b9c-8d7e-6f5a4b3c2d1e'

  test('the folder the backup was taken from keeps its store', () => {
    const folder = join(scratch, 'original')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, '.sovrium-store'), markText(kept))
    expect(destinationStore(folder, new Map())).toBe(kept)
  })

  test('a folder with no mark holding one store’s files is that store', () => {
    const folder = join(scratch, 'copied')
    mkdirSync(join(folder, 'invoices'), { recursive: true })
    writeFileSync(join(folder, 'invoices', 'invoice-12.pdf'), 'invoice')
    expect(destinationStore(folder, new Map([[kept, ['invoices/invoice-12.pdf']]]))).toBe(kept)
  })

  test('a folder holding files of two stores is refused, naming both', () => {
    const folder = join(scratch, 'mixed')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'a.pdf'), 'a')
    writeFileSync(join(folder, 'b.pdf'), 'b')
    expect(() =>
      destinationStore(
        folder,
        new Map([
          [kept, ['a.pdf']],
          [other, ['b.pdf']],
        ])
      )
    ).toThrow(other)
  })

  test('a mark that is not a store id is refused', () => {
    const folder = join(scratch, 'damaged')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, '.sovrium-store'), 'not an id\n')
    expect(() => destinationStore(folder, new Map())).toThrow('cannot be used')
  })
})
