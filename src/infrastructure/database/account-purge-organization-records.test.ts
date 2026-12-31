/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { purgeAccount } from './account-purge'
import { resolvePurgeTableAuthorship } from './account-purge-authorship'
import { leavingOrganizationRecords } from './account-purge-organization-records'
import { getDb, resetDbCache } from './drizzle/db-bun'
import { dialectOf } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'
import type { ErasedApp } from './account-purge-rail'

/** Nadia is erased; Omar works on. */
const HER = 'nadia'
const OTHER = 'omar'

const TABLES = [
  {
    name: 'invoices',
    fields: [
      { name: 'author', type: 'created-by' },
      { name: 'handled_by', type: 'user' },
      { name: 'document', type: 'single-attachment' },
      { name: 'extras', type: 'multiple-attachments' },
      { name: 'terms', type: 'rich-text' },
    ],
  },
  { name: 'approvals', fields: [{ name: 'approver', type: 'user', required: true }] },
  {
    name: 'plans',
    fields: [
      { name: 'author', type: 'created-by' },
      { name: 'document', type: 'single-attachment' },
    ],
  },
]
const RESOLVED = TABLES.map(({ name }) => resolvePurgeTableAuthorship(TABLES, name))

const SERVING: ErasedApp = {
  name: 'print-shop',
  auth: { organizations: { sharedTables: ['plans'] } },
  runs: undefined,
}
const ALONE: ErasedApp = { name: 'print-shop', runs: undefined }

let dir = ''
let path = ''
let priorUrl: string | undefined

const inFile = <T>(use: (db: Database) => T): T => {
  const db = new Database(path)
  try {
    return use(db)
  } finally {
    db.close()
  }
}

const rowsOf = (query: string): readonly unknown[] => inFile((db) => db.query(query).all())

const seed = (): void =>
  inFile((db) => {
    const now = Date.now()
    for (const id of [HER, OTHER]) {
      db.run(
        `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)`,
        [id, id, `${id}@example.com`, now, now]
      )
    }
    db.run(`CREATE TABLE invoices (id INTEGER PRIMARY KEY, organization_id TEXT, author TEXT,
      handled_by TEXT REFERENCES auth_user(id) ON DELETE SET NULL, document TEXT, extras TEXT, terms TEXT)`)
    db.run(`CREATE TABLE approvals (id INTEGER PRIMARY KEY, organization_id TEXT,
      approver TEXT NOT NULL, created_by TEXT)`)
    db.run(`CREATE TABLE plans (id INTEGER PRIMARY KEY, author TEXT, document TEXT)`)
    db.run(`INSERT INTO invoices VALUES
      (1, 'first', '${HER}', '${HER}', 'bill.txt', NULL, NULL),
      (2, 'first', '${OTHER}', NULL, NULL, '[{"url":"/api/buckets/documents/files/scan.txt"}]',
        '<p>As drawn</p><img src="/api/buckets/documents/files/plan%20one.txt" alt="Plan">')`)
    db.run(
      `INSERT INTO approvals VALUES (1, 'first', '${HER}', '${OTHER}'), (2, 'first', '${OTHER}', '${HER}')`
    )
    db.run(`INSERT INTO plans VALUES (1, '${HER}', 'plan.txt'), (2, '${OTHER}', NULL)`)
    for (const key of ['bill.txt', 'scan.txt', 'plan one.txt', 'plan.txt', 'loose.txt']) {
      db.run(
        `INSERT INTO system_file_storage_metadata
           (id, key, filename, mime_type, size, storage_provider, uploaded_by_id, organization_id, created_at)
         VALUES (?, ?, ?, 'text/plain', 5, 'local', ?, 'first', ?)`,
        [crypto.randomUUID(), key, key, HER, now]
      )
    }
  })

/** Erase her in `app`; answers the keys whose bytes go. */
const eraseHer = async (app: ErasedApp): Promise<readonly string[]> => {
  const removed: string[] = []
  const outcome = await purgeAccount(HER, RESOLVED, app, {
    database: { client: getDb(), dialect: dialectOf('sqlite') },
    inTransaction: (body) => getDb().transaction(body),
    removeObjects: (_, keys) => {
      removed.push(...keys)
      return Promise.resolve()
    },
  })
  expect(outcome).toEqual({ _tag: 'Erased' })
  return removed.toSorted()
}

beforeEach(async () => {
  priorUrl = process.env['DATABASE_URL']
  dir = mkdtempSync(join(tmpdir(), 'sovrium-purge-organization-'))
  path = join(dir, 'erasure.db')
  process.env['DATABASE_URL'] = `file:${path}`
  resetDbCache()
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  seed()
})

afterEach(() => {
  const { $client: client } = getDb() as unknown as { readonly $client?: { close?: () => void } }
  client?.close?.()
  if (priorUrl === undefined) delete process.env['DATABASE_URL']
  else process.env['DATABASE_URL'] = priorUrl
  resetDbCache()
  rmSync(dir, { recursive: true, force: true })
})

describe('erasing a person where the records belong to organisations', () => {
  test('her records stay without her name, with every file a record names', async () => {
    const removed = await eraseHer(SERVING)

    expect(rowsOf('SELECT id, author, handled_by FROM invoices ORDER BY id')).toEqual([
      { id: 1, author: null, handled_by: null },
      { id: 2, author: OTHER, handled_by: null },
    ])
    expect(removed).toEqual(['loose.txt', 'plan.txt'])
    expect(
      rowsOf(`SELECT key, uploaded_by_id AS by FROM system_file_storage_metadata ORDER BY key`)
    ).toEqual([
      { key: 'bill.txt', by: null },
      { key: 'plan one.txt', by: null },
      { key: 'scan.txt', by: null },
    ])
  })

  test('a record a required person field names her in goes, and a shared one she filed too', async () => {
    await eraseHer(SERVING)

    expect(rowsOf('SELECT id, created_by FROM approvals')).toEqual([{ id: 2, created_by: null }])
    expect(rowsOf('SELECT id FROM plans')).toEqual([{ id: 2 }])
  })

  test('an app without organisations deletes what she filed and sent, as before', async () => {
    const removed = await eraseHer(ALONE)

    expect(rowsOf('SELECT id FROM invoices')).toEqual([{ id: 2 }])
    expect(rowsOf('SELECT id FROM approvals')).toEqual([])
    expect(removed).toEqual(['bill.txt', 'loose.txt', 'plan one.txt', 'plan.txt', 'scan.txt'])
    expect(leavingOrganizationRecords(ALONE, RESOLVED)).toBe(RESOLVED)
  })
})
