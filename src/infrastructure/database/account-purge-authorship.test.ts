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
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  erasureReach,
  resolvePurgeTableAuthorship,
  sweepAppTableAuthorship,
  type PurgeTableAuthorship,
} from './account-purge-authorship'
import { collectErasedRecords } from './account-purge-runs'
import { dialectOf } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import type { PortableTx } from './drizzle/portable-db'
import type { SerializedSqliteClient } from './drizzle/sqlite-serialized-client'

/**
 * The erasure of a person's authored rows on a real SQLite database, migrated
 * by the real migrations, when her rows link to each other: through a cycle of
 * links one of which is required, through a cycle of required links, and
 * through a link of a table to itself. Every row of hers goes, a colleague's
 * linked rows stay, and an erasure the database refuses changes nothing.
 */

const SUBJECT = 'user-mia'
const COLLEAGUE = 'user-ines'
const dialect = dialectOf('sqlite')

let dir = ''
let sqlite: BunSqlite
let db: SerializedSqliteClient

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sovrium-purge-authorship-'))
  const path = join(dir, 'app.db')
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  sqlite = new BunSqlite(path)
  sqlite.exec('PRAGMA foreign_keys = ON')
  db = makeSerializedSqliteClient(sqlite, { logQuery: () => undefined })
})

afterEach(() => {
  sqlite?.close()
  rmSync(dir, { recursive: true, force: true })
})

const authored = (
  name: string,
  links: ReadonlyArray<{ readonly column: string; readonly table: string }>
): PurgeTableAuthorship => ({ name, createdByColumns: ['author'], shedColumns: [], links })

/** Erase the subject's authored rows in one transaction, as the purge does. */
const erase = (tables: readonly PurgeTableAuthorship[]) =>
  db.transaction(async (tx) =>
    sweepAppTableAuthorship(
      { tx: tx as unknown as PortableTx, dialect },
      SUBJECT,
      tables,
      'purge-authorship'
    )
  )

/** Write rows whose links are checked at commit, as a cycle needs to be stored at all. */
const seed = (statements: readonly string[]) =>
  sqlite.transaction(() => {
    sqlite.exec('PRAGMA defer_foreign_keys = ON')
    statements.forEach((statement) => sqlite.exec(statement))
  })()

const rows = (query: string) => sqlite.query(query).all()

describe('erasing her rows when they link to each other', () => {
  test('a cycle with one required link is deleted whole, the colleague’s pair kept', async () => {
    sqlite.exec(`CREATE TABLE invoices (id INTEGER PRIMARY KEY, number TEXT NOT NULL,
      credit_note INTEGER REFERENCES credit_notes(id), author TEXT)`)
    sqlite.exec(`CREATE TABLE credit_notes (id INTEGER PRIMARY KEY, reason TEXT NOT NULL,
      invoice INTEGER NOT NULL REFERENCES invoices(id), author TEXT)`)
    seed([
      `INSERT INTO invoices VALUES (1, 'INV-0041', 1, '${COLLEAGUE}'), (2, 'INV-0042', 2, '${SUBJECT}')`,
      `INSERT INTO credit_notes VALUES (1, 'Duplicate order', 1, '${COLLEAGUE}'), (2, 'Returned kiln', 2, '${SUBJECT}')`,
    ])

    // The table holding the required link is declared first, where the cycle is met.
    await erase([
      authored('credit_notes', [{ column: 'invoice', table: 'invoices' }]),
      authored('invoices', [{ column: 'credit_note', table: 'credit_notes' }]),
    ])

    expect(rows(`SELECT id, number, credit_note FROM invoices`)).toEqual([
      { id: 1, number: 'INV-0041', credit_note: 1 },
    ])
    expect(rows(`SELECT id, reason, invoice FROM credit_notes`)).toEqual([
      { id: 1, reason: 'Duplicate order', invoice: 1 },
    ])
  })

  test('a cycle of required links is deleted whole', async () => {
    sqlite.exec(`CREATE TABLE seats (id INTEGER PRIMARY KEY,
      ticket INTEGER NOT NULL REFERENCES tickets(id), author TEXT)`)
    sqlite.exec(`CREATE TABLE tickets (id INTEGER PRIMARY KEY,
      seat INTEGER NOT NULL REFERENCES seats(id), author TEXT)`)
    seed([
      `INSERT INTO seats VALUES (1, 1, '${COLLEAGUE}'), (2, 2, '${SUBJECT}')`,
      `INSERT INTO tickets VALUES (1, 1, '${COLLEAGUE}'), (2, 2, '${SUBJECT}')`,
    ])

    await erase([
      authored('seats', [{ column: 'ticket', table: 'tickets' }]),
      authored('tickets', [{ column: 'seat', table: 'seats' }]),
    ])

    expect(rows(`SELECT id, ticket FROM seats`)).toEqual([{ id: 1, ticket: 1 }])
    expect(rows(`SELECT id, seat FROM tickets`)).toEqual([{ id: 1, seat: 1 }])
  })

  test('a link of a table to itself is deleted in one statement', async () => {
    sqlite.exec(`CREATE TABLE tasks (id INTEGER PRIMARY KEY,
      parent INTEGER REFERENCES tasks(id), author TEXT)`)
    seed([
      `INSERT INTO tasks VALUES (1, NULL, '${COLLEAGUE}'), (2, 1, '${COLLEAGUE}')`,
      `INSERT INTO tasks VALUES (3, NULL, '${SUBJECT}'), (4, 3, '${SUBJECT}'), (5, 4, '${SUBJECT}')`,
    ])

    await erase([authored('tasks', [{ column: 'parent', table: 'tasks' }])])

    expect(rows(`SELECT id, parent FROM tasks ORDER BY id`)).toEqual([
      { id: 1, parent: null },
      { id: 2, parent: 1 },
    ])
  })

  test('a row of hers a colleague’s row still requires refuses the whole erasure', async () => {
    sqlite.exec(`CREATE TABLE invoices (id INTEGER PRIMARY KEY,
      credit_note INTEGER REFERENCES credit_notes(id), author TEXT)`)
    sqlite.exec(`CREATE TABLE credit_notes (id INTEGER PRIMARY KEY,
      invoice INTEGER NOT NULL REFERENCES invoices(id), author TEXT)`)
    // Her invoice is cancelled by a colleague's credit note.
    seed([
      `INSERT INTO invoices VALUES (1, 1, '${SUBJECT}'), (2, NULL, '${SUBJECT}')`,
      `INSERT INTO credit_notes VALUES (1, 1, '${COLLEAGUE}')`,
    ])

    await expect(
      erase([
        authored('credit_notes', [{ column: 'invoice', table: 'invoices' }]),
        authored('invoices', [{ column: 'credit_note', table: 'credit_notes' }]),
      ])
    ).rejects.toThrow()

    expect(rows(`SELECT id FROM invoices ORDER BY id`)).toEqual([{ id: 1 }, { id: 2 }])
    expect(rows(`SELECT id, invoice FROM credit_notes`)).toEqual([{ id: 1, invoice: 1 }])
  })
})

/** A table with a computed field: its rows in `tasks_base`, read and written through `tasks`. */
const createTasksView = () => {
  sqlite.exec(`CREATE TABLE tasks_base (id INTEGER PRIMARY KEY,
    parent INTEGER REFERENCES tasks_base(id), author TEXT, person TEXT)`)
  sqlite.exec(`CREATE VIEW tasks AS SELECT base.*, wider.author AS created_by
    FROM tasks_base base LEFT JOIN tasks_base wider ON wider.id = base.parent`)
  sqlite.exec(`CREATE TRIGGER tasks_delete_trigger INSTEAD OF DELETE ON tasks
    BEGIN DELETE FROM tasks_base WHERE id = OLD.id; END`)
}

describe('erasing her rows of a table read through a view', () => {
  const tasks: PurgeTableAuthorship = {
    name: 'tasks',
    createdByColumns: ['created_by', 'author'],
    requiredUserColumns: ['person'],
    shedColumns: [],
    links: [{ column: 'parent', table: 'tasks' }],
  }

  test('rows that link to each other go together, whichever column makes each hers', async () => {
    createTasksView()
    seed([
      `INSERT INTO tasks_base VALUES (1, NULL, '${COLLEAGUE}', '${COLLEAGUE}')`,
      // Filed by a colleague and naming her, with one she filed under it, and one under that.
      `INSERT INTO tasks_base VALUES (2, NULL, '${COLLEAGUE}', '${SUBJECT}')`,
      `INSERT INTO tasks_base VALUES (3, 2, '${SUBJECT}', '${COLLEAGUE}')`,
      `INSERT INTO tasks_base VALUES (4, 3, '${COLLEAGUE}', '${SUBJECT}')`,
    ])

    await erase([tasks])

    expect(rows(`SELECT id FROM tasks_base`)).toEqual([{ id: 1 }])
  })

  test('a colleague’s row under one of hers refuses it all, even where a computed field shows her id', async () => {
    createTasksView()
    // The view shows her id as `created_by` of the colleague's row, which is not hers for it.
    seed([
      `INSERT INTO tasks_base VALUES (1, NULL, '${SUBJECT}', '${COLLEAGUE}')`,
      `INSERT INTO tasks_base VALUES (2, 1, '${COLLEAGUE}', '${COLLEAGUE}')`,
    ])
    expect(rows(`SELECT id FROM tasks WHERE created_by = '${SUBJECT}'`)).toEqual([{ id: 2 }])

    await expect(erase([tasks])).rejects.toThrow()

    expect(rows(`SELECT id FROM tasks_base ORDER BY id`)).toEqual([{ id: 1 }, { id: 2 }])
  })
})

describe('erasing the rows a required person field names her in', () => {
  const config = [
    {
      name: 'assignments',
      fields: [
        { name: 'person', type: 'user', required: true },
        { name: 'reviewer', type: 'user' },
        { name: 'created_by', type: 'created-by' },
      ],
    },
    {
      name: 'handovers',
      fields: [
        { name: 'from_person', type: 'user', required: true },
        { name: 'to_person', type: 'user', required: true },
      ],
    },
    {
      name: 'shifts',
      fields: [{ name: 'crew', type: 'user', allowMultiple: true, required: true }],
    },
    {
      name: 'answers',
      fields: [
        { name: 'assignment', type: 'relationship', relatedTable: 'assignments' },
        { name: 'created_by', type: 'created-by' },
      ],
    },
  ]
  const resolved = (name: string) => resolvePurgeTableAuthorship(config, name)

  test('a required one-person field deletes, an optional one and a list do not', () => {
    expect(resolved('assignments').requiredUserColumns).toEqual(['person'])
    expect(resolved('handovers').requiredUserColumns).toEqual(['from_person', 'to_person'])
    expect(resolved('shifts').requiredUserColumns).toEqual([])
    expect(erasureReach([resolved('assignments')])[0]?.createdByColumns).toEqual([
      'created_by',
      'person',
    ])
  })

  test('her assignments go, soft-deleted or authored by anyone; a row naming her optionally stays', async () => {
    sqlite.exec(`CREATE TABLE assignments (id INTEGER PRIMARY KEY, person TEXT NOT NULL,
      reviewer TEXT, created_by TEXT, deleted_at TEXT)`)
    seed([
      `INSERT INTO assignments VALUES (1, '${SUBJECT}', NULL, '${COLLEAGUE}', NULL)`,
      `INSERT INTO assignments VALUES (2, '${COLLEAGUE}', '${SUBJECT}', '${COLLEAGUE}', NULL)`,
      `INSERT INTO assignments VALUES (3, '${SUBJECT}', NULL, '${COLLEAGUE}', '2026-11-01')`,
      `INSERT INTO assignments VALUES (4, '${COLLEAGUE}', NULL, '${SUBJECT}', NULL)`,
    ])

    await erase([resolved('assignments')])

    expect(rows(`SELECT id, person, reviewer FROM assignments`)).toEqual([
      { id: 2, person: COLLEAGUE, reviewer: SUBJECT },
    ])
  })

  test('each required field of a table deletes the rows it names her in', async () => {
    sqlite.exec(`CREATE TABLE handovers (id INTEGER PRIMARY KEY,
      from_person TEXT NOT NULL, to_person TEXT NOT NULL)`)
    seed([
      `INSERT INTO handovers VALUES (1, '${SUBJECT}', '${COLLEAGUE}'), (2, '${COLLEAGUE}', '${SUBJECT}')`,
      `INSERT INTO handovers VALUES (3, '${COLLEAGUE}', 'user-noor')`,
    ])

    await erase([resolved('handovers')])

    expect(rows(`SELECT id FROM handovers`)).toEqual([{ id: 3 }])
  })

  test('her answer linking to her assignment goes with it; a colleague’s answer refuses it all', async () => {
    sqlite.exec(`CREATE TABLE assignments (id INTEGER PRIMARY KEY, person TEXT NOT NULL,
      reviewer TEXT, created_by TEXT)`)
    sqlite.exec(`CREATE TABLE answers (id INTEGER PRIMARY KEY,
      assignment INTEGER REFERENCES assignments(id), created_by TEXT)`)
    seed([
      `INSERT INTO assignments VALUES (1, '${SUBJECT}', NULL, '${COLLEAGUE}')`,
      `INSERT INTO answers VALUES (1, 1, '${SUBJECT}')`,
    ])

    await erase([resolved('assignments'), resolved('answers')])
    expect(rows(`SELECT id FROM assignments`)).toEqual([])
    expect(rows(`SELECT id FROM answers`)).toEqual([])

    seed([
      `INSERT INTO assignments VALUES (2, '${SUBJECT}', NULL, '${COLLEAGUE}')`,
      `INSERT INTO answers VALUES (2, 2, '${COLLEAGUE}')`,
    ])
    await expect(erase([resolved('assignments'), resolved('answers')])).rejects.toThrow()
    expect(rows(`SELECT id FROM assignments`)).toEqual([{ id: 2 }])
    expect(rows(`SELECT id FROM answers`)).toEqual([{ id: 2 }])
  })
})

describe('erasing the rows a composite primary key names her in', () => {
  const config = [
    {
      name: 'rosters',
      fields: [
        { name: 'member', type: 'user' },
        { name: 'slot', type: 'single-line-text' },
        { name: 'backup', type: 'user' },
      ],
      primaryKey: { type: 'composite', fields: ['member', 'slot'] },
    },
  ]

  test('a key member not marked required deletes her rows, even where SQLite keeps it nullable', async () => {
    const rosters = resolvePurgeTableAuthorship(config, 'rosters')
    expect(rosters.requiredUserColumns).toEqual(['member'])
    sqlite.exec(`CREATE TABLE rosters (member TEXT, slot TEXT, backup TEXT,
      PRIMARY KEY (member, slot))`)
    seed([
      `INSERT INTO rosters VALUES ('${SUBJECT}', 'monday', NULL)`,
      `INSERT INTO rosters VALUES ('${SUBJECT}', 'friday', '${COLLEAGUE}')`,
      `INSERT INTO rosters VALUES ('${COLLEAGUE}', 'monday', '${SUBJECT}')`,
    ])

    await erase([rosters])

    expect(rows(`SELECT member, slot, backup FROM rosters`)).toEqual([
      { member: COLLEAGUE, slot: 'monday', backup: SUBJECT },
    ])
  })

  test('the run scrub reads no record of a table keyed without an id', async () => {
    const rosters = resolvePurgeTableAuthorship(config, 'rosters')
    sqlite.exec(`CREATE TABLE rosters (member TEXT, slot TEXT, backup TEXT,
      PRIMARY KEY (member, slot))`)
    seed([`INSERT INTO rosters VALUES ('${SUBJECT}', 'monday', '${COLLEAGUE}')`])

    const records = await db.transaction(async (tx) =>
      collectErasedRecords(
        { tx: tx as unknown as PortableTx, dialect },
        SUBJECT,
        erasureReach([rosters])
      )
    )

    expect([...records.values()].flatMap((ids) => [...ids])).toEqual([])
  })
})
