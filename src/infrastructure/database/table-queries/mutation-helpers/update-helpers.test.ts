/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { sql, type SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { StaleWriteError } from '@/domain/errors'
import { markedSheetWrite } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-write-validation'
import { NO_ENCRYPTED_COLUMNS } from '@/domain/models/app/tables/write-only-field-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import {
  buildUpdateSetClauseCRUD,
  executeRecordUpdateCRUD,
  lockTokenToEnforce,
  sheetSummariesSet,
  storedRecordCarriesToken,
} from './update-helpers'
import type { PortableTx } from '@/infrastructure/database'
import type { SerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'

/**
 * The optimistic-lock check is part of the UPDATE statement itself.
 *
 * On SQLite two requests cannot interleave inside one handler, so no end-to-end
 * spec can tell a check-then-write from a single compare-and-set. This holds
 * the property at the write seam instead: against a real SQLite connection, the
 * guarded write issues ONE statement — the UPDATE carrying the token in its
 * `WHERE` — and nothing reads the row before it.
 */

const STORED_AT = '2026-10-06T09:15:42.123Z'

describe('executeRecordUpdateCRUD with an optimistic-lock token (SQLite)', () => {
  let client: BunSqlite
  let db: SerializedSqliteClient
  let statements: string[]
  let priorDatabaseUrl: string | undefined

  beforeAll(() => {
    priorDatabaseUrl = process.env['DATABASE_URL']
    delete process.env['DATABASE_URL']
  })

  afterAll(() => {
    if (priorDatabaseUrl !== undefined) process.env['DATABASE_URL'] = priorDatabaseUrl
  })

  beforeEach(() => {
    client = new BunSqlite(':memory:')
    client.run('CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT, updated_at TEXT)')
    client.run(`INSERT INTO tasks (id, title, updated_at) VALUES (1, 'Draft', '${STORED_AT}')`)
    statements = []
    db = makeSerializedSqliteClient(client, {
      logQuery: (query: string) => {
        statements.push(query)
      },
    })
  })

  afterEach(() => {
    client.close()
  })

  const write = (expectedUpdatedAtMs: number) =>
    db.transaction((tx) =>
      executeRecordUpdateCRUD(
        tx as unknown as PortableTx,
        beyondOrganizations(dialectOf('sqlite')),
        { tableName: 'tasks', recordId: '1', expectedUpdatedAtMs },
        buildUpdateSetClauseCRUD(
          { dialect: beyondOrganizations(dialectOf('sqlite')), tableName: 'records' },
          [['title', 'Edited']],
          {},
          NO_ENCRYPTED_COLUMNS
        )
      )
    )

  test('a stale token writes nothing, in exactly one statement that carries the check', async () => {
    const error = await write(Date.parse(STORED_AT) - 1).then(
      () => undefined,
      (failure: unknown) => failure
    )

    expect(error).toBeInstanceOf(StaleWriteError)
    expect(statements).toHaveLength(1)
    expect(statements[0]).toStartWith('UPDATE')
    expect(statements[0]).toContain('julianday("updated_at")')
    expect(client.query('SELECT title FROM tasks WHERE id = 1').get()).toEqual({ title: 'Draft' })
  })

  test('the matching token writes, and the UPDATE is the first statement — nothing reads before it', async () => {
    const row = await write(Date.parse(STORED_AT))

    expect(row['title']).toBe('Edited')
    expect(statements[0]).toStartWith('UPDATE')
    expect(statements[0]).toContain('julianday("updated_at")')
  })

  test('without a token the UPDATE carries no check', async () => {
    await db.transaction((tx) =>
      executeRecordUpdateCRUD(
        tx as unknown as PortableTx,
        beyondOrganizations(dialectOf('sqlite')),
        { tableName: 'tasks', recordId: '1' },
        buildUpdateSetClauseCRUD(
          { dialect: beyondOrganizations(dialectOf('sqlite')), tableName: 'records' },
          [['title', 'Edited']],
          {},
          NO_ENCRYPTED_COLUMNS
        )
      )
    )

    expect(statements[0]).not.toContain('updated_at')
  })

  test('the token compares at millisecond precision whatever its offset notation', async () => {
    client.run(`UPDATE tasks SET updated_at = '2026-10-06T11:15:42.123+02:00' WHERE id = 1`)
    const row = await write(Date.parse(STORED_AT))

    expect(row['title']).toBe('Edited')
    expect(await db.all(sql`SELECT title FROM tasks WHERE id = 1`).then((rows) => rows[0])).toEqual(
      { title: 'Edited' }
    )
  })
})

describe('executeRecordUpdateCRUD conditioned on a sheet document version', () => {
  let client: BunSqlite
  let db: SerializedSqliteClient
  let statements: string[]

  beforeEach(() => {
    client = new BunSqlite(':memory:')
    client.run('CREATE TABLE budgets (id INTEGER PRIMARY KEY, workbook TEXT)')
    client.run(`INSERT INTO budgets (id, workbook) VALUES (1, NULL), (2, '{"version":3}')`)
    statements = []
    db = makeSerializedSqliteClient(client, {
      logQuery: (query: string) => {
        statements.push(query)
      },
    })
  })

  afterEach(() => {
    client.close()
  })

  const writeOn = (recordId: string, version: number, workbook: string) =>
    db.transaction((tx) =>
      executeRecordUpdateCRUD(
        tx as unknown as PortableTx,
        beyondOrganizations(dialectOf('sqlite')),
        { tableName: 'budgets', recordId, fieldVersions: [{ column: 'workbook', version }] },
        buildUpdateSetClauseCRUD(
          { dialect: beyondOrganizations(dialectOf('sqlite')), tableName: 'records' },
          [['workbook', workbook]],
          {},
          NO_ENCRYPTED_COLUMNS
        )
      )
    )

  const stored = (id: number) =>
    client.query(`SELECT workbook FROM budgets WHERE id = ${id}`).get() as { workbook: unknown }

  test('an empty column holds a document at version 0, and the matching version writes', async () => {
    await writeOn('1', 0, '{"version":1}')
    await writeOn('2', 3, '{"version":4}')
    expect(stored(1).workbook).toBe('{"version":1}')
    expect(stored(2).workbook).toBe('{"version":4}')
    expect(statements[0]).toContain('json_extract("workbook", \'$.version\')')
  })

  test('a version another batch moved writes nothing and fails as a stale write', async () => {
    const error = await writeOn('2', 2, '{"version":3,"lost":true}').then(
      () => undefined,
      (failure: unknown) => failure
    )
    expect(error).toBeInstanceOf(StaleWriteError)
    expect(stored(2).workbook).toBe('{"version":3}')
  })

  test('on PostgreSQL the condition reads the version with ->> in the same UPDATE', async () => {
    const queries: string[] = []
    const tx = {
      execute: (query: Parameters<PgDialect['sqlToQuery']>[0]) => {
        queries.push(new PgDialect().sqlToQuery(query).sql)
        return []
      },
    }
    const error = await executeRecordUpdateCRUD(
      tx as unknown as PortableTx,
      beyondOrganizations(dialectOf('postgres')),
      { tableName: 'budgets', recordId: '2', fieldVersions: [{ column: 'workbook', version: 2 }] },
      buildUpdateSetClauseCRUD(
        { dialect: beyondOrganizations(dialectOf('postgres')), tableName: 'records' },
        [['workbook', '{}']],
        {},
        NO_ENCRYPTED_COLUMNS
      )
    ).then(
      () => undefined,
      (failure: unknown) => failure
    )
    expect(error).toBeInstanceOf(StaleWriteError)
    expect(queries[0]).toStartWith('UPDATE')
    expect(queries[0]).toContain(`COALESCE(("workbook"->>'version')::bigint, 0) = $`)
  })
})

describe('the summary recorded beside a sheet document', () => {
  const summary = { version: 4, cells: 1, bytes: 90, sheets: [{ id: 's', name: 'S', cells: 1 }] }

  test('is set in the same UPDATE on SQLite, keeping the other fields’ summaries', async () => {
    const client = new BunSqlite(':memory:')
    client.run(
      'CREATE TABLE budgets (id INTEGER PRIMARY KEY, workbook TEXT, notes TEXT, _sheet_summaries TEXT)'
    )
    client.run(
      `INSERT INTO budgets (id, _sheet_summaries) VALUES (1, NULL), (2, '{"3":{"version":7},"9":{"version":1}}')`
    )
    const db = makeSerializedSqliteClient(client, { logQuery: () => undefined })
    const write = (recordId: string) =>
      db.transaction((tx) =>
        executeRecordUpdateCRUD(
          tx as unknown as PortableTx,
          beyondOrganizations(dialectOf('sqlite')),
          { tableName: 'budgets', recordId },
          sql.join(
            [
              buildUpdateSetClauseCRUD(
                { dialect: beyondOrganizations(dialectOf('sqlite')), tableName: 'records' },
                [['workbook', '{}']],
                {},
                NO_ENCRYPTED_COLUMNS
              ),
              sheetSummariesSet('sqlite', [{ key: '2', summary }], ['2', '3']),
            ],
            sql.raw(', ')
          )
        )
      )
    await write('1')
    await write('2')
    const read = (id: number) =>
      JSON.parse(
        (
          client.query(`SELECT _sheet_summaries FROM budgets WHERE id = ${id}`).get() as {
            _sheet_summaries: string
          }
        )._sheet_summaries
      ) as unknown
    expect(read(1)).toEqual({ '2': summary })
    // Field 3's summary is kept; field 9 is no longer a declared sheet, so its entry goes.
    expect(read(2)).toEqual({ '3': { version: 7 }, '2': summary })
    client.close()
  })

  test('on PostgreSQL it merges with jsonb_set under the field id, keeping declared entries', () => {
    const query = new PgDialect().sqlToQuery(
      sheetSummariesSet('postgres', [{ key: '2', summary }], ['2', '3']) as SQL
    )
    expect(query.sql).toBe(
      `"_sheet_summaries" = jsonb_set((SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb) FROM jsonb_each(COALESCE("_sheet_summaries", '{}'::jsonb)) WHERE key IN ($1, $2)), ARRAY[$3::text], $4::text::jsonb)`
    )
    expect(query.params).toEqual(['2', '3', '2', JSON.stringify(summary)])
  })

  test('a sheet document the engine computed is stored as the text its batch serialised', () => {
    const serialized = '{"version":1,"sheets":[],"edits":[]}'
    const marked = markedSheetWrite({ version: 1, sheets: [], edits: [] }, {
      expectedVersion: 0,
      history: {},
      summary: {},
      summaryKey: '2',
      summaryKeys: ['2'],
      serialized,
    } as unknown as Parameters<typeof markedSheetWrite>[1])
    const query = new PgDialect().sqlToQuery(
      buildUpdateSetClauseCRUD(
        { dialect: beyondOrganizations(dialectOf('postgres')), tableName: 'records' },
        [['workbook', marked]],
        {},
        NO_ENCRYPTED_COLUMNS
      ) as SQL
    )
    expect(query.sql).toBe(`"workbook" = $1::text::jsonb`)
    expect(query.params).toEqual([serialized])
  })
})

describe('lockTokenToEnforce', () => {
  const stored = { id: 1, updated_at: new Date(STORED_AT) }

  test('enforces a readable token against a record that tracks updated_at', () => {
    expect(lockTokenToEnforce(STORED_AT, stored)).toBe(Date.parse(STORED_AT))
  })

  test('skips when no token was sent', () => {
    expect(lockTokenToEnforce(undefined, stored)).toBeUndefined()
  })

  test('skips when the record is absent', () => {
    expect(lockTokenToEnforce(STORED_AT, undefined)).toBeUndefined()
  })

  test('skips when the table does not track updated_at', () => {
    expect(lockTokenToEnforce(STORED_AT, { id: 1 })).toBeUndefined()
    expect(lockTokenToEnforce(STORED_AT, { id: 1, updated_at: null })).toBeUndefined()
  })

  test('skips an unparseable token rather than block the write', () => {
    expect(lockTokenToEnforce('not a date', stored)).toBeUndefined()
  })
})

describe('storedRecordCarriesToken', () => {
  test('compares a stored Date or ISO string with the token to the millisecond', () => {
    const tokenMs = Date.parse(STORED_AT)
    expect(storedRecordCarriesToken({ updated_at: new Date(STORED_AT) }, tokenMs)).toBe(true)
    expect(storedRecordCarriesToken({ updated_at: '2026-10-06T11:15:42.123+02:00' }, tokenMs)).toBe(
      true
    )
    expect(storedRecordCarriesToken({ updated_at: STORED_AT }, tokenMs + 1)).toBe(false)
  })
})
