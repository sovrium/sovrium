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
import { getDb, resetDbCache } from './drizzle/db-bun'
import { dialectOf } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'

/** Nadia is erased; Omar works on. */
const HER = 'nadia'
const OTHER = 'omar'
const KEEP = { years: 10, field: 'issued_on' }
const author = { name: 'author', type: 'created-by' }
const issuedOn = { name: 'issued_on', type: 'date' }
const link = (name: string, relatedTable: string) => ({ name, type: 'relationship', relatedTable })

const TABLES = [
  { name: 'groups', fields: [author] },
  { name: 'suppliers', fields: [author, link('group', 'groups')] },
  {
    name: 'bills',
    legalKeep: KEEP,
    fields: [
      author,
      issuedOn,
      link('supplier', 'suppliers'),
      link('corrects', 'bills'),
      { name: 'scan', type: 'single-attachment' },
    ],
  },
  { name: 'payments', legalKeep: KEEP, fields: [author, issuedOn, link('bill', 'bills')] },
]
const FORMS = [
  {
    name: 'visit',
    submitTo: { table: 'bills' },
    fields: [{ name: 'slot', type: 'appointment-slot' }],
  },
]

const today = new Date().toISOString().slice(0, 10)
const LONG_AGO = '2009-04-02'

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

const setUp = (): void =>
  inFile((db) => {
    const now = Date.now()
    for (const id of [HER, OTHER]) {
      db.run(
        `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)`,
        [id, id, `${id}@example.com`, now, now]
      )
    }
    db.run(`CREATE TABLE groups (id INTEGER PRIMARY KEY, author TEXT)`)
    db.run(`CREATE TABLE suppliers (id INTEGER PRIMARY KEY, author TEXT,
      "group" INTEGER REFERENCES groups(id) ON DELETE CASCADE)`)
    db.run(`CREATE TABLE bills (id INTEGER PRIMARY KEY, author TEXT, issued_on TEXT,
      supplier INTEGER REFERENCES suppliers(id) ON DELETE CASCADE,
      corrects INTEGER REFERENCES bills(id), scan TEXT)`)
    db.run(`CREATE TABLE payments (id INTEGER PRIMARY KEY, author TEXT, issued_on TEXT,
      bill INTEGER REFERENCES bills(id))`)
  })

const file = (key: string): void =>
  inFile((db) => {
    db.run(
      `INSERT INTO system_file_storage_metadata
         (id, key, filename, mime_type, size, storage_provider, uploaded_by_id, created_at)
       VALUES (?, ?, ?, 'text/plain', 5, 'local', ?, ?)`,
      [crypto.randomUUID(), key, key, HER, Date.now()]
    )
  })

const seed = (...statements: readonly string[]): void =>
  inFile((db) => statements.forEach((statement) => db.run(statement)))

/** Erase her; answers the keys whose bytes go. */
const eraseHer = async (): Promise<readonly string[]> => {
  const removed: string[] = []
  const outcome = await purgeAccount(
    HER,
    TABLES.map(({ name }) => resolvePurgeTableAuthorship(TABLES, name)),
    { name: 'books', forms: FORMS as never, runs: undefined },
    {
      database: { client: getDb(), dialect: dialectOf('sqlite') },
      inTransaction: (body) => getDb().transaction(body),
      removeObjects: (_, keys) => {
        removed.push(...keys)
        return Promise.resolve()
      },
    }
  )
  expect(outcome).toEqual({ _tag: 'Erased' })
  return removed.toSorted()
}

beforeEach(async () => {
  priorUrl = process.env['DATABASE_URL']
  dir = mkdtempSync(join(tmpdir(), 'sovrium-purge-legal-keep-'))
  path = join(dir, 'erasure.db')
  process.env['DATABASE_URL'] = `file:${path}`
  resetDbCache()
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  setUp()
})

afterEach(() => {
  const { $client: client } = getDb() as unknown as { readonly $client?: { close?: () => void } }
  client?.close?.()
  if (priorUrl === undefined) delete process.env['DATABASE_URL']
  else process.env['DATABASE_URL'] = priorUrl
  resetDbCache()
  rmSync(dir, { recursive: true, force: true })
})

describe('erasing a person where a table is kept by law', () => {
  test('hers stay unnamed within their years or with no date, and go once they are over', async () => {
    seed(
      `INSERT INTO bills (id, author, issued_on, scan) VALUES
        (1, '${HER}', '${today}', 'now.pdf'), (2, '${HER}', '${LONG_AGO}', 'old.pdf'),
        (3, '${HER}', NULL, 'undated.pdf'), (4, '${HER}', '', NULL),
        (5, '${OTHER}', '${LONG_AGO}', 'theirs-old.pdf'), (6, '${OTHER}', '${today}', 'theirs.pdf')`
    )
    const keys = ['now.pdf', 'old.pdf', 'undated.pdf', 'theirs-old.pdf', 'theirs.pdf', 'loose.pdf']
    keys.forEach(file)

    const removed = await eraseHer()

    expect(rowsOf('SELECT id, author FROM bills ORDER BY id')).toEqual([
      { id: 1, author: null },
      { id: 3, author: null },
      { id: 4, author: null },
      { id: 5, author: OTHER },
      { id: 6, author: OTHER },
    ])
    expect(removed).toEqual(['loose.pdf', 'old.pdf', 'theirs-old.pdf'])
    expect(
      rowsOf(`SELECT key, uploaded_by_id AS by FROM system_file_storage_metadata ORDER BY key`)
    ).toEqual([
      { key: 'now.pdf', by: null },
      { key: 'theirs.pdf', by: null },
      { key: 'undated.pdf', by: null },
    ])
  })

  test('one whose years are over stays while a kept record links to it, however far', async () => {
    seed(
      `INSERT INTO bills (id, author, issued_on, corrects) VALUES
        (1, '${HER}', '${LONG_AGO}', NULL), (2, '${HER}', '${LONG_AGO}', 1),
        (3, '${HER}', '${LONG_AGO}', NULL), (4, '${HER}', '${LONG_AGO}', 3)`,
      `INSERT INTO payments (id, author, issued_on, bill) VALUES
        (1, '${HER}', '${today}', 2), (2, '${HER}', '${LONG_AGO}', 4)`
    )

    await eraseHer()

    expect(rowsOf('SELECT id, author FROM bills ORDER BY id')).toEqual([
      { id: 1, author: null },
      { id: 2, author: null },
    ])
    expect(rowsOf('SELECT id, author, bill FROM payments')).toEqual([
      { id: 1, author: null, bill: 2 },
    ])
  })

  test('a kept record lets go of what is deleted, itself or by a cascade, and stays', async () => {
    seed(
      `INSERT INTO groups VALUES (1, '${HER}'), (2, '${OTHER}')`,
      `INSERT INTO suppliers VALUES (1, '${HER}', NULL), (2, '${OTHER}', 1), (3, '${OTHER}', 2)`,
      `INSERT INTO bills (id, author, issued_on, supplier) VALUES
        (1, '${HER}', '${today}', 1), (2, '${OTHER}', '${today}', 1),
        (3, '${OTHER}', '${today}', 2), (4, '${OTHER}', '${today}', 3)`
    )

    await eraseHer()

    expect(rowsOf('SELECT id FROM suppliers')).toEqual([{ id: 3 }])
    expect(rowsOf('SELECT id, supplier FROM bills ORDER BY id')).toEqual([
      { id: 1, supplier: null },
      { id: 2, supplier: null },
      { id: 3, supplier: null },
      { id: 4, supplier: 3 },
    ])
  })
})
