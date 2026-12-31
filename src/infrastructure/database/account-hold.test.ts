/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect, Layer } from 'effect'
import { accountGoneIn } from '@/domain/errors/account-gone-error'
import { NO_ENCRYPTED_COLUMNS } from '@/domain/models/app/tables/write-only-field-service'
import { endSessionOfErasedImpersonator } from '@/infrastructure/auth/better-auth/impersonator-confirmation'
import { Database, dialectOf, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import {
  holdAuthor,
  holdAuthorAnd,
  holdNamedPeople,
  openWrite,
  writeWhileAccountExists,
} from './account-hold'
import { runInOneTransaction } from './repositories/tables/record-write-unit-repository-live'
import { executeRawOn } from './sql/dialect-execute'
import { batchCreateRecords } from './table-queries/batch/batch-create'
import { batchDeleteRecords } from './table-queries/batch/batch-delete'
import { createRecord, updateRecord } from './table-queries/crud/crud-write'
import { withPromiseTransaction } from './transaction'
import type { AdmittedReferences } from '@/application/ports/repositories/tables/record-write-references'
import type { Session } from '@/infrastructure/auth/better-auth/schema'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { TenantDatabase } from '@/infrastructure/database/table-queries/statement/tenant-relation'

/**
 * Who a write is confirmed for, on a real SQLite file of the canal association:
 * Mia has an account, so has Lock-keeper (an agent, kept as a user) and Noé
 * (banned); Léa's was erased. The locks PostgreSQL takes are walked by the
 * account specs.
 */
const PEOPLE = [
  { id: 'mia', email: 'mia@canal.example', type: 'user', banned: 0 },
  { id: 'agent-7', email: 'lock-keeper@agents.sovrium.local', type: 'agent', banned: 0 },
  { id: 'noe', email: 'noe@canal.example', type: 'user', banned: 1 },
] as const

/** A write that names nothing beside its row, in a table storing plain text. */
const PLAIN = {
  encrypted: NO_ENCRYPTED_COLUMNS,
  references: [] as unknown as AdmittedReferences,
}

const sessionOf = (userId: string) => ({ userId }) as unknown as Readonly<Session>

describe('the account a write is made for', () => {
  let client: BunSqlite
  let asked: string[]
  let database: DatabaseService & TenantDatabase

  beforeEach(() => {
    client = new BunSqlite(':memory:')
    migrate(drizzle({ client }), {
      migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite'),
    })
    client.run('CREATE TABLE visits (id INTEGER PRIMARY KEY, site TEXT, created_by TEXT)')
    for (const { id, email, type, banned } of PEOPLE) {
      client.run(
        `INSERT INTO auth_user (id, name, email, email_verified, type, banned, created_at, updated_at)
         VALUES (?, ?, ?, 1, ?, ?, 0, 0)`,
        [id, id, email, type, banned]
      )
    }
    asked = []
    database = {
      client: makeSerializedSqliteClient(client, {
        logQuery: (query: string) => void asked.push(query),
      }) as unknown as PortableDb,
      dialect: beyondOrganizations(dialectOf('sqlite')),
    }
  })

  afterEach(() => client.close())

  /** How many statements asked whether an account is still there. */
  const confirmations = () => asked.filter((query) => /SELECT id FROM "?auth_user/i.test(query))
  const sites = () =>
    client
      .query<{ site: string }, []>('SELECT site FROM visits ORDER BY site')
      .all()
      .map(({ site }) => site)

  const create = (author: string, site: string) =>
    createRecord(database.client, database.dialect)(sessionOf(author), 'visits', { site }, PLAIN)

  test.each([
    ['a person', 'mia', 1],
    ['a client connected for a person, writing as her', 'mia', 1],
    ['an agent of its own, kept as a user', 'agent-7', 1],
    ['a banned person whose run goes on', 'noe', 1],
    ['a visitor, on a page, a booking link or an edit link', 'guest', 0],
    ['the engine, a run nobody started or a seed', 'system', 0],
  ])('%s goes on writing', async (_who, author, statements) => {
    await Effect.runPromise(create(author, 'Lock 48'))
    expect(sites()).toEqual(['Lock 48'])
    expect(confirmations()).toHaveLength(statements)
  })

  test('an account that is gone writes nothing, on each road, and says so', async () => {
    client.run(`INSERT INTO visits (id, site) VALUES (1, 'Lock 50')`)
    const { client: db, dialect } = database
    const lea = sessionOf('lea')
    const written = { encrypted: NO_ENCRYPTED_COLUMNS }
    const options = { appId: 'canal', tables: [] as never }
    const roads: readonly Effect.Effect<unknown, unknown>[] = [
      create('lea', 'Lock 51'),
      updateRecord(db, dialect)(lea, 'visits', '1', { ...written, fields: { site: 'Lock 52' } }),
      batchCreateRecords(db, dialect)(lea, 'visits', [{ site: 'Lock 53' }], written),
      batchDeleteRecords(db, dialect)(lea, 'visits', ['1'], options),
    ]
    for (const road of roads)
      expect(accountGoneIn(await Effect.runPromise(Effect.flip(road)))).toBe(true)
    expect(sites()).toEqual(['Lock 50'])
  })

  test('a batch asks once, whatever the number of records', async () => {
    const records = Array.from({ length: 250 }, (_, index) => ({ site: `Lock ${String(index)}` }))
    await Effect.runPromise(
      batchCreateRecords(database.client, database.dialect)(sessionOf('mia'), 'visits', records, {
        encrypted: NO_ENCRYPTED_COLUMNS,
      })
    )
    expect(sites()).toHaveLength(250)
    expect(confirmations()).toHaveLength(1)
  })

  /** One record per writer, each a write of its own on the unit's transaction. */
  const inUnit = (author: string | undefined, writers: readonly string[]) =>
    runInOneTransaction(database, (bound) => Layer.succeed(Database, bound))(
      author,
      Effect.flatMap(Database, ({ client: db, dialect }) =>
        Effect.forEach(writers, (writer, index) =>
          createRecord(db, beyondOrganizations(dialect))(
            sessionOf(writer),
            'visits',
            { site: `Lock ${String(index)}` },
            PLAIN
          )
        )
      )
    ).pipe(Effect.provideService(Database, database))

  /** A row outside the record roads that keeps who made it. */
  const keepAuthor = (author: string | undefined) =>
    writeWhileAccountExists(
      database,
      author,
      (db) =>
        executeRawOn(
          'sqlite',
          db,
          sql`INSERT INTO visits (site, created_by) VALUES (${author ?? 'nobody'}, ${author ?? null})`
        ),
      (cause) => cause
    )

  const stillThere = (...names: readonly string[]) =>
    Effect.runPromise(
      withPromiseTransaction(
        database.client,
        (tx) => holdNamedPeople({ tx, dialect: database.dialect }, names),
        (cause) => cause
      )
    )

  /** What refuses a grant `author` gives to `account`. */
  const giving = (author: string, account: string) =>
    Effect.runPromise(
      withPromiseTransaction(
        database.client,
        (tx) =>
          holdAuthorAnd({ tx, dialect: database.dialect }, author, { account, field: 'user_id' }),
        (cause) => cause
      ).pipe(Effect.flip)
    )

  describe('in a unit of several writes', () => {
    test('she is asked for once, whatever the number of writes', async () => {
      await Effect.runPromise(inUnit('mia', ['mia', 'mia', 'system']))
      expect(sites()).toHaveLength(3)
      expect(confirmations()).toHaveLength(1)
    })

    test('a table seeded as several people asks once for each of them', async () => {
      await Effect.runPromise(inUnit(undefined, ['mia', 'noe', 'mia', 'noe', 'mia']))
      expect(sites()).toHaveLength(5)
      expect(confirmations()).toHaveLength(2)
    })

    test('an account that is gone runs nothing of the unit', async () => {
      const failure = await Effect.runPromise(Effect.flip(inUnit('lea', ['system'])))
      expect(accountGoneIn(failure)).toBe(true)
      expect(sites()).toEqual([])
    })
  })

  test('a write outside the records keeps who made it only while her account exists', async () => {
    await Effect.runPromise(keepAuthor('mia'))
    await Effect.runPromise(keepAuthor(undefined))
    expect(accountGoneIn(await Effect.runPromise(Effect.flip(keepAuthor('lea'))))).toBe(true)
    expect(sites()).toEqual(['mia', 'nobody'])
  })

  test('a journal finds a person by her id or her address, and no one who is gone', async () => {
    expect(await stillThere()).toBe(true)
    expect(await stillThere('mia', 'Mia@Canal.example')).toBe(true)
    expect(await stillThere('lea@canal.example')).toBe(false)
    expect(await stillThere('mia', 'lea')).toBe(false)
  })

  test('a grant names its giver and its receiver, and says which one is gone', async () => {
    expect(accountGoneIn(await giving('lea', 'mia'))).toBe(true)
    expect(await giving('mia', 'lea')).toMatchObject({
      _tag: 'ForeignKeyViolationError',
      fieldName: 'user_id',
    })
  })

  test('a borrowed session ends when the administrator who opened it is gone', async () => {
    for (const [id, by] of [
      ['kept', 'mia'],
      ['ended', 'lea'],
    ]) {
      client.run(
        `INSERT INTO auth_session (id, token, user_id, impersonated_by, expires_at, created_at, updated_at)
         VALUES (?, ?, 'noe', ?, 0, 0, 0)`,
        [id!, id!, by!]
      )
      await endSessionOfErasedImpersonator(database, { id, impersonatedBy: by })
    }
    expect(client.query('SELECT id FROM auth_session').all()).toEqual([{ id: 'kept' }])
  })
})

/** The statements `ask` sends PostgreSQL, on a runner that only keeps their words. */
const asking = async (
  ask: (on: { readonly tx: never; readonly dialect: ReturnType<typeof dialectOf> }) => unknown
) => {
  const said: string[] = []
  const tx = {
    execute: (query: Parameters<PgDialect['sqlToQuery']>[0]) => {
      said.push(new PgDialect().sqlToQuery(query).sql.replaceAll(/\s+/g, ' '))
      return Promise.resolve([{ id: 'mia', account: 'mia', organization: 'org-canal' }])
    },
  } as never
  await ask({ tx, dialect: dialectOf('postgres') })
  return said
}

describe('the statement a write opens with', () => {
  const [mia, requester] = [{ author: 'mia' }, 'mia']

  test('names no organisation, and is no longer, in an app serving none', async () => {
    const organization = undefined
    expect(await asking((on) => holdAuthor(on, { ...mia, organization }))).toEqual([
      'SELECT id FROM auth.user WHERE id = $1 FOR KEY SHARE',
    ])
    expect(await asking((on) => openWrite(on, { ...mia, organization, requester }))).toEqual([
      'SELECT set_config($1, $2, true), (SELECT id FROM auth.user WHERE id = $3 FOR KEY SHARE) AS account',
    ])
    expect(await asking((on) => holdAuthor(on, { author: undefined, organization }))).toEqual([])
  })

  test('holds the organisation it files in too, in that one statement', async () => {
    const organization = 'org-canal'
    const held = `(SELECT id FROM auth.organization WHERE id = $2 AND erasing_since IS NULL FOR KEY SHARE) AS organization`
    expect(await asking((on) => holdAuthor(on, { ...mia, organization }))).toEqual([
      `SELECT (SELECT id FROM auth.user WHERE id = $1 FOR KEY SHARE) AS account, ${held}`,
    ])
    expect(await asking((on) => openWrite(on, { ...mia, organization, requester }))).toHaveLength(1)
  })
})
