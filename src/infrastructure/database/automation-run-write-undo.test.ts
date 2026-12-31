/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { findConstraintViolation } from '@/domain/errors/driver-failure'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { runWriteJournalMembers } from '@/infrastructure/database/repositories/automations/automation-run-write-journal-repository-live'
import { readFaithfulRecord, resolveRunWriteRelation } from './automation-run-write-relation'
import { holdsWritten, undoRecordWriteIn, type UndoWriteInput } from './automation-run-write-undo'
import { generateApprovalLockTriggers } from './generators/approval-lock-triggers'
import type { Table } from '@/domain/models/app/tables'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'

const sqlite = dialectOf('sqlite')

/** The app's tables as the undo reads them: names, fields, relationships. */
const TABLES = [
  {
    id: 1,
    name: 'stock',
    fields: [
      { id: 1, name: 'item', type: 'single-line-text' },
      { id: 2, name: 'reserved', type: 'number' },
      { id: 3, name: 'reserved_pairs', type: 'formula', formula: 'reserved * 2' },
      { id: 4, name: 'spec', type: 'json' },
    ],
  },
  { id: 2, name: 'customers', fields: [{ id: 1, name: 'company', type: 'single-line-text' }] },
  {
    id: 3,
    name: 'orders',
    fields: [
      { id: 1, name: 'reference', type: 'single-line-text' },
      {
        id: 2,
        name: 'customer',
        type: 'relationship',
        relatedTable: 'customers',
        relationType: 'many-to-one',
        onDelete: 'cascade',
      },
    ],
  },
] as unknown as readonly Table[]

/** An in-memory SQLite database migrated by the shipped migrations, with the app's tables. */
const database = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  client.run(`CREATE TABLE stock (
    id INTEGER PRIMARY KEY AUTOINCREMENT, item TEXT, reserved REAL,
    reserved_pairs REAL GENERATED ALWAYS AS (reserved * 2) VIRTUAL, spec TEXT,
    updated_at TEXT, deleted_at TEXT, deleted_by TEXT)`)
  client.run(
    'CREATE TABLE customers (id INTEGER PRIMARY KEY AUTOINCREMENT, company TEXT, deleted_at TEXT, deleted_by TEXT)'
  )
  client.run(`CREATE TABLE orders (id INTEGER PRIMARY KEY AUTOINCREMENT, reference TEXT,
    customer INTEGER REFERENCES customers(id) ON DELETE CASCADE, deleted_at TEXT, deleted_by TEXT)`)
  client.run(
    `INSERT INTO system_automation_runs (id, automation_id, status, created_at) VALUES ('run-1', 'a1', 'running', 0)`
  )
  // The app's own keys are enforced, as on a server; the run above stands without its automation.
  client.run('PRAGMA foreign_keys = ON')
  // The server's client, whose transactions are atomic: the stock driver's commit at the first await.
  const atomic = makeSerializedSqliteClient(client, { logQuery: () => undefined })
  return {
    client,
    db: orm as unknown as PortableDb,
    atomicDb: atomic as unknown as PortableDb,
    tx: orm as unknown as PortableTx,
  }
}

/** A journal entry row, so the undo has one to delete. */
const journalEntry = (client: SqliteDatabase, id: string, seq: number) =>
  client.run(
    `INSERT INTO system_automation_run_writes (id, run_id, seq, table_name, record_id, kind, previous, bytes, created_at)
     VALUES (?, 'run-1', ?, 'stock', '1', 'update', '{}', 2, 0)`,
    [id, seq]
  )

const undo = (
  tx: PortableTx,
  input: Omit<UndoWriteInput, 'tables' | 'appId' | 'runId' | 'seq'> & { readonly seq?: number }
) =>
  undoRecordWriteIn(tx, sqlite, {
    tables: TABLES,
    appId: 'atelier',
    runId: 'run-1',
    seq: 1,
    ...input,
  })

const one = (client: SqliteDatabase, query: string) =>
  client.query<Record<string, unknown>, []>(query).get() ?? undefined

describe('resolveRunWriteRelation', () => {
  test('a spaced name is read and written as its sanitised relation', () => {
    const relation = resolveRunWriteRelation(
      [{ id: 1, name: 'Open Deals', fields: [] }] as unknown as readonly Table[],
      'Open Deals'
    )
    expect(relation?.physical).toBe('open_deals')
    expect(relation?.readName).toBe('open_deals')
  })

  test('a counted table is written in its base relation and read through its view', () => {
    const deals = [
      {
        id: 1,
        name: 'deals',
        fields: [
          { id: 1, name: 'activities', type: 'relationship', relatedTable: 'activities' },
          { id: 2, name: 'activity_count', type: 'count', relationshipField: 'activities' },
        ],
      },
    ] as unknown as readonly Table[]
    const relation = resolveRunWriteRelation(deals, 'deals')
    expect(relation?.physical).toBe('deals_base')
    expect(relation?.readName).toBe('deals')
    expect(relation?.computed.has('activity_count')).toBe(true)
  })

  test('a table the app no longer has resolves to nothing', () => {
    expect(resolveRunWriteRelation(TABLES, 'gone')).toBeUndefined()
  })
})

describe('holdsWritten: a false match would overwrite somebody else', () => {
  test('a column the row no longer has is not null', () => {
    expect(holdsWritten({ id: 1 }, { note: null })).toBe(false)
  })

  test('nothing to compare never holds', () => {
    expect(holdsWritten({ id: 1 }, {})).toBe(false)
  })

  test('SQLite: a boolean stored as 1 is not the text "1" nor true', () => {
    expect(holdsWritten({ done: 1 }, { done: 1 })).toBe(true)
    expect(holdsWritten({ done: '1' }, { done: 1 })).toBe(false)
    expect(holdsWritten({ done: true }, { done: 1 })).toBe(false)
  })

  test('PostgreSQL: a numeric read as text keeps its scale', () => {
    expect(holdsWritten({ total: '6.0' }, { total: '6' })).toBe(false)
    expect(holdsWritten({ total: '6' }, { total: 6 })).toBe(false)
  })

  test('PostgreSQL: timestamps read as text compare to the microsecond', () => {
    const left = { updated_at: '2026-11-11 10:00:00.123456+00' }
    expect(holdsWritten(left, { updated_at: '2026-11-11 10:00:00.123789+00' })).toBe(false)
    expect(holdsWritten(left, { ...left })).toBe(true)
  })

  test('JSON: the same keys in another order do not match (left, never merged)', () => {
    expect(holdsWritten({ spec: { a: 1, b: 2 } }, { spec: { b: 2, a: 1 } })).toBe(false)
    expect(holdsWritten({ spec: { a: 1, b: 2 } }, { spec: { a: 1, b: 2 } })).toBe(true)
  })

  test('null and an empty text differ', () => {
    expect(holdsWritten({ note: '' }, { note: null })).toBe(false)
  })
})

describe('undoRecordWriteIn on SQLite', () => {
  test('restores the written column, never the generated one, and the formula follows', async () => {
    const { client, tx } = database()
    client.run(`INSERT INTO stock (item, reserved, spec) VALUES ('Oak shelf', 6, '{"size":"XL"}')`)
    journalEntry(client, 'e1', 1)
    const result = await undo(tx, {
      entryId: 'e1',
      tableName: 'stock',
      recordId: '1',
      kind: 'update',
      before: { reserved: 0, reserved_pairs: 0, spec: '{"size":"L"}' },
      after: { reserved: 6, reserved_pairs: 12, spec: '{"size":"XL"}' },
    })
    expect(result.outcome).toBe('undone')
    expect(one(client, 'SELECT reserved, reserved_pairs, spec FROM stock')).toEqual({
      reserved: 0,
      reserved_pairs: 0,
      spec: '{"size":"L"}',
    })
    expect(result.changes).toHaveLength(1)
    expect(result.changes[0]?.event).toBe('update')
  })

  test('deletes its journal entry with it, so a second pass finds nothing to count', async () => {
    const { client, tx } = database()
    client.run(`INSERT INTO stock (item, reserved) VALUES ('Oak shelf', 6)`)
    journalEntry(client, 'e1', 1)
    await undo(tx, {
      entryId: 'e1',
      tableName: 'stock',
      recordId: '1',
      kind: 'update',
      before: { reserved: 0 },
      after: { reserved: 6 },
    })
    expect(one(client, 'SELECT COUNT(*) AS n FROM system_automation_run_writes')).toEqual({ n: 0 })
  })

  test('two undoes of one entry: the second takes nothing, restores nothing and counts nothing', async () => {
    const { client, tx } = database()
    client.run(`INSERT INTO stock (item, reserved) VALUES ('Oak shelf', 6)`)
    journalEntry(client, 'e1', 1)
    const entry = {
      entryId: 'e1',
      tableName: 'stock',
      recordId: '1',
      kind: 'update',
      before: { reserved: 0 },
      after: { reserved: 6 },
    } as const
    const first = await undo(tx, entry)
    // Someone sets the run's value again after the undo: the second undoer, which read the
    // journal before the first deleted the entry, must not undo that person's write.
    client.run(`UPDATE stock SET reserved = 6`)
    const second = await undo(tx, entry)

    expect(first.outcome).toBe('undone')
    expect(second).toEqual({ outcome: 'gone', changes: [] })
    expect(one(client, 'SELECT reserved FROM stock')).toEqual({ reserved: 6 })
    expect(one(client, 'SELECT COUNT(*) AS n FROM system_activity_logs')).toEqual({ n: 1 })
  })

  test('a record anyone wrote since is left whole', async () => {
    const { client, tx } = database()
    client.run(`INSERT INTO stock (item, reserved) VALUES ('Oak shelf', 7)`)
    journalEntry(client, 'e1', 1)
    const result = await undo(tx, {
      entryId: 'e1',
      tableName: 'stock',
      recordId: '1',
      kind: 'update',
      before: { reserved: 0 },
      after: { reserved: 6 },
    })
    expect(result).toEqual({ outcome: 'left', changes: [] })
    expect(one(client, 'SELECT reserved FROM stock')).toEqual({ reserved: 7 })
  })

  test('a created record another record points to is left', async () => {
    const { client, tx } = database()
    client.run(`INSERT INTO customers (company) VALUES ('Lumen Studio')`)
    client.run(`INSERT INTO orders (reference, customer) VALUES ('PO-5512', 1)`)
    journalEntry(client, 'e1', 1)
    const written = await readFaithfulRecord(
      tx,
      sqlite,
      resolveRunWriteRelation(TABLES, 'customers')!,
      '1'
    )
    const result = await undo(tx, {
      entryId: 'e1',
      tableName: 'customers',
      recordId: '1',
      kind: 'create',
      before: {},
      after: written ?? {},
    })
    expect(result.outcome).toBe('left')
    expect(one(client, 'SELECT COUNT(*) AS n FROM orders')).toEqual({ n: 1 })
  })

  test('a created record nothing points to is deleted for good', async () => {
    const { client, tx } = database()
    client.run(`INSERT INTO customers (company) VALUES ('Lumen Studio')`)
    journalEntry(client, 'e1', 1)
    const written = await readFaithfulRecord(
      tx,
      sqlite,
      resolveRunWriteRelation(TABLES, 'customers')!,
      '1'
    )
    const result = await undo(tx, {
      entryId: 'e1',
      tableName: 'customers',
      recordId: '1',
      kind: 'create',
      before: {},
      after: written ?? {},
    })
    expect(result.outcome).toBe('undone')
    expect(one(client, 'SELECT COUNT(*) AS n FROM customers')).toEqual({ n: 0 })
  })

  test('a created record deleted for good takes its AI-field statuses and translation memory with it', async () => {
    const { client, tx } = database()
    client.run(`INSERT INTO customers (company) VALUES ('Lumen Studio')`)
    // Another record's rows, which stay
    client.run(
      `INSERT INTO system_ai_compute_status (app_id, table_name, record_id, field_name, status, updated_at)
       VALUES ('atelier', 'customers', '1', 'summary', 'done', 0), ('atelier', 'customers', '2', 'summary', 'done', 0)`
    )
    client.run(
      `INSERT INTO system_record_translations (table_name, record_id, field_name, language, source_hash, settings_hash, value_hash)
       VALUES ('customers', '1', 'company', 'fr', 's', 'k', 'v'), ('customers', '2', 'company', 'fr', 's', 'k', 'v')`
    )
    journalEntry(client, 'e1', 1)
    const written = await readFaithfulRecord(
      tx,
      sqlite,
      resolveRunWriteRelation(TABLES, 'customers')!,
      '1'
    )
    const result = await undo(tx, {
      entryId: 'e1',
      tableName: 'customers',
      recordId: '1',
      kind: 'create',
      before: {},
      after: written ?? {},
    })
    expect(result.outcome).toBe('undone')
    expect(client.query('SELECT record_id FROM system_ai_compute_status').all()).toEqual([
      { record_id: '2' },
    ])
    expect(client.query('SELECT record_id FROM system_record_translations').all()).toEqual([
      { record_id: '2' },
    ])
  })

  test('a deleted record comes back from the trash, with what its cascade put there', async () => {
    const { client, tx } = database()
    const stamp = '2026-11-11T10:00:00.000Z'
    client.run(`INSERT INTO customers (company, deleted_at) VALUES ('Lumen Studio', ?)`, [stamp])
    client.run(`INSERT INTO orders (reference, customer, deleted_at) VALUES ('PO-1', 1, ?)`, [
      stamp,
    ])
    client.run(`INSERT INTO orders (reference, customer, deleted_at) VALUES ('PO-0', 1, ?)`, [
      '2026-01-01T00:00:00.000Z',
    ])
    journalEntry(client, 'e1', 1)
    const result = await undo(tx, {
      entryId: 'e1',
      tableName: 'customers',
      recordId: '1',
      kind: 'delete',
      before: {},
      after: { deleted_at: stamp },
      children: [{ tableName: 'orders', recordId: '1', deletedAt: stamp }],
    })
    expect(result.outcome).toBe('undone')
    expect(one(client, 'SELECT deleted_at FROM customers')).toEqual({ deleted_at: null })
    expect(client.query('SELECT reference, deleted_at FROM orders ORDER BY id').all()).toEqual([
      { reference: 'PO-1', deleted_at: null },
      { reference: 'PO-0', deleted_at: '2026-01-01T00:00:00.000Z' },
    ])
    expect(result.changes.map((change) => change.event)).toEqual(['insert', 'insert'])
  })

  test('a deleted record purged since is never inserted again', async () => {
    const { client, tx } = database()
    journalEntry(client, 'e1', 1)
    const result = await undo(tx, {
      entryId: 'e1',
      tableName: 'customers',
      recordId: '1',
      kind: 'delete',
      before: { company: 'Lumen Studio' },
      after: { deleted_at: '2026-11-11T10:00:00.000Z' },
    })
    expect(result.outcome).toBe('left')
    expect(one(client, 'SELECT COUNT(*) AS n FROM customers')).toEqual({ n: 0 })
  })
})

/** The translation memory rows of record 1 of `stock`, by field and language. */
const memoryOf = (client: SqliteDatabase) =>
  client
    .query(
      `SELECT field_name, language, value_hash FROM system_record_translations
       WHERE table_name = 'stock' AND record_id = '1' ORDER BY field_name, language`
    )
    .all()

/** A stock row the run left as its last write did, and the undo of that write. */
const scene = (ran: string | null, filed: string) => {
  const { client, tx } = database()
  client.run('ALTER TABLE stock ADD COLUMN organization_id TEXT')
  client.run(`UPDATE system_automation_runs SET organization_id = ? WHERE id = 'run-1'`, [ran])
  client.run(`INSERT INTO stock (item, reserved, organization_id) VALUES ('Oak shelf', 6, ?)`, [
    filed,
  ])
  journalEntry(client, 'e1', 1)
  const undone = (servesOrganizations: boolean) =>
    undo(tx, {
      entryId: 'e1',
      tableName: 'stock',
      recordId: '1',
      kind: 'update',
      before: { reserved: 0 },
      after: { reserved: 6 },
      servesOrganizations,
    })
  return { client, undone }
}
const entryOf = (client: SqliteDatabase) =>
  one(client, 'SELECT organization_id FROM system_activity_logs')

describe('undoRecordWriteIn in an app serving several organisations', () => {
  test('files the activity entry of a record changed back in its own organisation', async () => {
    const { client, undone } = scene('org-feldspar', 'org-feldspar')
    expect((await undone(true)).outcome).toBe('undone')
    expect(entryOf(client)).toEqual({ organization_id: 'org-feldspar' })
  })

  test('changes back what a job serving them all wrote in one of them', async () => {
    const { client, undone } = scene(null, 'org-quartzite')
    expect((await undone(true)).outcome).toBe('undone')
    expect(entryOf(client)).toEqual({ organization_id: 'org-quartzite' })
  })

  test('leaves a record of another organisation than the run ran in', async () => {
    const { client, undone } = scene('org-feldspar', 'org-quartzite')
    expect((await undone(true)).outcome).toBe('left')
    expect(one(client, 'SELECT reserved FROM stock')).toEqual({ reserved: 6 })
    expect(entryOf(client)).toBeUndefined()
  })

  test('names no organisation in an app serving none, whatever its table holds', async () => {
    const { client, undone } = scene(null, 'a column of the app')
    expect((await undone(false)).outcome).toBe('undone')
    expect(entryOf(client)).toEqual({ organization_id: null })
  })
})

describe('undoRecordWriteIn of a translate step', () => {
  test('puts back the memory of what it wrote as it was before the run, and removes rows the run created', async () => {
    const { client, tx } = database()
    client.run(
      `INSERT INTO stock (item, spec) VALUES ('{"en":"Shelf","fr":"Étagère","de":"Regal"}', '{}')`
    )
    // Before the run: French remembered; the run re-translated French and added German.
    // Italian, which the run did not write, stays as it is.
    client.run(
      `INSERT INTO system_record_translations (table_name, record_id, field_name, language, source_hash, settings_hash, value_hash)
       VALUES ('stock', '1', 'item', 'fr', 's', 'k', 'fr-run'), ('stock', '1', 'item', 'de', 's', 'k', 'de-run'),
              ('stock', '1', 'item', 'it', 's', 'k', 'it-kept')`
    )
    journalEntry(client, 'e1', 1)
    const result = await undo(tx, {
      entryId: 'e1',
      tableName: 'stock',
      recordId: '1',
      kind: 'update',
      before: { item: '{"en":"Shelf","fr":"Etagere"}' },
      after: { item: '{"en":"Shelf","fr":"Étagère","de":"Regal"}' },
      translationMemory: {
        written: [
          { fieldName: 'item', language: 'fr' },
          { fieldName: 'item', language: 'de' },
        ],
        before: [
          {
            ...{ fieldName: 'item', language: 'fr', sourceHash: 's' },
            ...{ settingsHash: 'k', valueHash: 'fr-before' },
          },
        ],
      },
    })
    expect(result.outcome).toBe('undone')
    expect(one(client, 'SELECT item FROM stock')).toEqual({ item: '{"en":"Shelf","fr":"Etagere"}' })
    expect(memoryOf(client)).toEqual([
      { field_name: 'item', language: 'fr', value_hash: 'fr-before' },
      { field_name: 'item', language: 'it', value_hash: 'it-kept' },
    ])
  })

  test('a translation someone changed since is left, with its memory', async () => {
    const { client, tx } = database()
    client.run(`INSERT INTO stock (item) VALUES ('{"en":"Shelf","fr":"Étagère murale"}')`)
    client.run(
      `INSERT INTO system_record_translations (table_name, record_id, field_name, language, source_hash, settings_hash, value_hash)
       VALUES ('stock', '1', 'item', 'fr', 's', 'k', 'fr-run')`
    )
    journalEntry(client, 'e1', 1)
    const result = await undo(tx, {
      entryId: 'e1',
      tableName: 'stock',
      recordId: '1',
      kind: 'update',
      before: { item: '{"en":"Shelf"}' },
      after: { item: '{"en":"Shelf","fr":"Étagère"}' },
      translationMemory: { written: [{ fieldName: 'item', language: 'fr' }], before: [] },
    })
    expect(result.outcome).toBe('left')
    expect(memoryOf(client)).toEqual([{ field_name: 'item', language: 'fr', value_hash: 'fr-run' }])
  })
})

describe('undoRecordWriteIn on a record whose update stamp a trigger sets', () => {
  test('answers the stamp the restore left, so an older write of the record is compared with it', async () => {
    const { client, tx } = database()
    client.run(`INSERT INTO stock (item, updated_at) VALUES ('Oak shelf, fr', 't2')`)
    client.run(`CREATE TRIGGER stamp AFTER UPDATE ON stock FOR EACH ROW
      WHEN NEW.updated_at IS OLD.updated_at OR NEW.updated_at = 't1'
      BEGIN UPDATE stock SET updated_at = 't3' WHERE rowid = NEW.rowid; END`)
    journalEntry(client, 'e1', 1)
    const result = await undo(tx, {
      entryId: 'e1',
      tableName: 'stock',
      recordId: '1',
      kind: 'update',
      before: { item: 'Oak shelf', updated_at: 't1' },
      after: { item: 'Oak shelf, fr', updated_at: 't2' },
    })
    expect(result.outcome).toBe('undone')
    expect(result.restamped).toEqual({ updated_at: 't3' })
  })

  test('answers nothing restamped when every column went back', async () => {
    const { client, tx } = database()
    client.run(`INSERT INTO stock (item, reserved) VALUES ('Oak shelf', 6)`)
    journalEntry(client, 'e1', 1)
    const result = await undo(tx, {
      entryId: 'e1',
      tableName: 'stock',
      recordId: '1',
      kind: 'update',
      before: { reserved: 0 },
      after: { reserved: 6 },
    })
    expect(result.restamped).toBeUndefined()
  })
})

/** A journal entry of run-1 on stock record 1, holding what it left, as the journal keeps it. */
const keptEntry = (
  client: SqliteDatabase,
  entry: {
    readonly id: string
    readonly seq: number
    readonly kind: string
    readonly before: object
    readonly after: object
  }
) =>
  client.run(
    `INSERT INTO system_automation_run_writes (id, run_id, seq, table_name, record_id, kind, previous, bytes, created_at)
     VALUES (?, 'run-1', ?, 'stock', '1', ?, ?, 2, 0)`,
    [entry.id, entry.seq, entry.kind, JSON.stringify({ before: entry.before, after: entry.after })]
  )

/** What entry `id` says it left on the record, as an undo resumed now would read it. */
const keptAfter = (client: SqliteDatabase, id: string): Record<string, unknown> =>
  (
    JSON.parse(
      String(
        one(client, `SELECT previous FROM system_automation_run_writes WHERE id = '${id}'`)?.[
          'previous'
        ]
      )
    ) as { after: Record<string, unknown> }
  ).after

describe('undoRecordWriteIn of a record the run wrote, then deleted', () => {
  test('an updated record comes back live, with the values it had before the run', async () => {
    const { client, tx } = database()
    client.run(
      `INSERT INTO stock (item, reserved, updated_at, deleted_at) VALUES ('Oak shelf', 6, 't2', 'd1')`
    )
    const update = {
      before: { reserved: 0, updated_at: 't0' },
      after: { reserved: 6, updated_at: 't1' },
    }
    keptEntry(client, { id: 'e1', seq: 1, kind: 'update', ...update })
    const deletion = {
      before: { deleted_at: null, updated_at: 't1' },
      after: { deleted_at: 'd1', updated_at: 't2' },
    }
    keptEntry(client, { id: 'e2', seq: 2, kind: 'delete', ...deletion })
    const at = { tableName: 'stock', recordId: '1' }
    const second = await undo(tx, { entryId: 'e2', seq: 2, kind: 'delete', ...at, ...deletion })
    const first = await undo(tx, { entryId: 'e1', seq: 1, kind: 'update', ...at, ...update })
    expect([second.outcome, first.outcome]).toEqual(['undone', 'undone'])
    expect(one(client, 'SELECT reserved, updated_at, deleted_at FROM stock')).toEqual({
      reserved: 0,
      updated_at: 't0',
      deleted_at: null,
    })
  })

  test('a created record leaves no trace, live or in the trash', async () => {
    const { client, tx } = database()
    client.run(
      `INSERT INTO stock (item, reserved, updated_at, deleted_at) VALUES ('Walnut desk', 1, 't2', 'd1')`
    )
    const created = {
      ...{ id: 1, item: 'Walnut desk', reserved: 1, reserved_pairs: 2, spec: null },
      ...{ updated_at: 't1', deleted_at: null, deleted_by: null },
    }
    keptEntry(client, { id: 'e1', seq: 1, kind: 'create', before: {}, after: created })
    const deletion = {
      before: { deleted_at: null, updated_at: 't1' },
      after: { deleted_at: 'd1', updated_at: 't2' },
    }
    keptEntry(client, { id: 'e2', seq: 2, kind: 'delete', ...deletion })
    const at = { tableName: 'stock', recordId: '1' }
    const second = await undo(tx, { entryId: 'e2', seq: 2, kind: 'delete', ...at, ...deletion })
    const first = await undo(tx, {
      ...{ entryId: 'e1', seq: 1, kind: 'create', ...at },
      ...{ before: {}, after: created },
    })
    expect([second.outcome, first.outcome]).toEqual(['undone', 'undone'])
    expect(one(client, 'SELECT COUNT(*) AS n FROM stock')).toEqual({ n: 0 })
  })

  test('a stamp a trigger sets again on the restore is what the earlier write is compared with', async () => {
    const { client, tx } = database()
    client.run(
      `INSERT INTO stock (item, reserved, updated_at, deleted_at) VALUES ('Oak shelf', 6, 't2', 'd1')`
    )
    client.run(`CREATE TRIGGER stamp AFTER UPDATE ON stock FOR EACH ROW
      WHEN NEW.updated_at = 't1'
      BEGIN UPDATE stock SET updated_at = 't3' WHERE rowid = NEW.rowid; END`)
    const update = { before: { reserved: 0 }, after: { reserved: 6, updated_at: 't1' } }
    keptEntry(client, { id: 'e1', seq: 1, kind: 'update', ...update })
    const deletion = {
      before: { deleted_at: null, updated_at: 't1' },
      after: { deleted_at: 'd1', updated_at: 't2' },
    }
    keptEntry(client, { id: 'e2', seq: 2, kind: 'delete', ...deletion })
    const at = { tableName: 'stock', recordId: '1' }
    const second = await undo(tx, { entryId: 'e2', seq: 2, kind: 'delete', ...at, ...deletion })
    expect(second.restamped).toEqual({ updated_at: 't3' })
    const after = keptAfter(client, 'e1')
    expect(after).toEqual({ reserved: 6, updated_at: 't3' })
    const first = await undo(tx, { entryId: 'e1', seq: 1, kind: 'update', ...at, ...update, after })
    expect(first.outcome).toBe('undone')
    expect(one(client, 'SELECT reserved, deleted_at FROM stock')).toEqual({
      reserved: 0,
      deleted_at: null,
    })
  })

  test('a record someone else wrote after the run restored it is left whole', async () => {
    const { client, tx } = database()
    client.run(
      `INSERT INTO stock (item, reserved, updated_at, deleted_at) VALUES ('Oak shelf', 9, 't5', NULL)`
    )
    const deletion = {
      before: { deleted_at: null, updated_at: 't1' },
      after: { deleted_at: 'd1', updated_at: 't2' },
    }
    keptEntry(client, { id: 'e2', seq: 2, kind: 'delete', ...deletion })
    const at = { tableName: 'stock', recordId: '1' }
    const result = await undo(tx, { entryId: 'e2', seq: 2, kind: 'delete', ...at, ...deletion })
    expect(result.outcome).toBe('left')
    expect(one(client, 'SELECT reserved, updated_at FROM stock')).toEqual({
      reserved: 9,
      updated_at: 't5',
    })
  })
})

describe('undoRecordWrite on a record frozen by a waiting approval', () => {
  test('is refused by the lock, so the record and its entry stay (counted among those left)', async () => {
    const { client, atomicDb: db } = database()
    client.run(`INSERT INTO stock (item, reserved) VALUES ('Oak shelf', 6)`)
    journalEntry(client, 'e1', 1)
    // Another run waits on a request freezing the record; it stands without its automation.
    client.run('PRAGMA foreign_keys = OFF')
    client.run(
      `INSERT INTO system_automation_runs (id, automation_id, status, created_at) VALUES ('run-2', 'a1', 'waiting-approval', 0)`
    )
    client.run(
      `INSERT INTO system_automation_approval_requests (id, run_id, step_index, status, record_table, record_id, record_lock, created_at)
       VALUES ('q1', 'run-2', 0, 'pending', 'stock', '1', 1, 0)`
    )
    client.run('PRAGMA foreign_keys = ON')
    generateApprovalLockTriggers('stock', 'stock', 'sqlite').forEach((statement) =>
      client.run(statement)
    )
    const outcome = await Effect.runPromise(
      Effect.result(
        runWriteJournalMembers.undoRecordWrite(
          db,
          sqlite
        )({
          entryId: 'e1',
          runId: 'run-1',
          seq: 1,
          appId: 'atelier',
          tables: TABLES,
          tableName: 'stock',
          recordId: '1',
          kind: 'update',
          before: { reserved: 0 },
          after: { reserved: 6 },
        })
      )
    )
    // The undo is not an engine write: it never sets the lock aside.
    expect(outcome._tag).toBe('Failure')
    expect(
      outcome._tag === 'Failure' ? findConstraintViolation(outcome.failure.cause) : undefined
    ).toBe('approval-lock')
    expect(one(client, 'SELECT reserved FROM stock')).toEqual({ reserved: 6 })
    expect(one(client, 'SELECT COUNT(*) AS n FROM system_automation_run_writes')).toEqual({ n: 1 })
    expect(
      client
        .query<{ name: string }, []>(
          `SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'stock'`
        )
        .all()
    ).toHaveLength(2)
  })
})

/** Append one entry to run-1's journal, bounded at `writes` entries. */
const append = (db: PortableDb, writes: number) =>
  Effect.runPromise(
    runWriteJournalMembers.appendRunWrite(
      db,
      sqlite
    )({
      runId: 'run-1',
      tableName: 'stock',
      recordId: '1',
      kind: 'update',
      previous: '{}',
      bytes: 2,
      bounds: { writes, bytes: 1000 },
    })
  )

describe('appendRunWrite', () => {
  test('allocates each entry the next position, and parallel appends never share one', async () => {
    const { client, db } = database()
    const ids = await Promise.all([append(db, 10), append(db, 10), append(db, 10)])
    expect(ids.every((id) => typeof id === 'string')).toBe(true)
    const seqs = client
      .query<{ seq: number }, []>('SELECT seq FROM system_automation_run_writes ORDER BY seq')
      .all()
      .map((row) => row.seq)
    expect(seqs).toEqual([1, 2, 3])
  })

  test('refuses the entry past the bound, in the same statement', async () => {
    const { client, db } = database()
    expect(await append(db, 1)).toBeString()
    expect(await append(db, 1)).toBeUndefined()
    expect(one(client, 'SELECT COUNT(*) AS n FROM system_automation_run_writes')).toEqual({ n: 1 })
  })
})
