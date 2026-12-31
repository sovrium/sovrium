/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { resetDbCache } from '@/infrastructure/database/drizzle/db'
import { unownedDatabase } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { initializeSchema } from '../schema/schema-initializer'
import { executeRawOn } from '../sql/dialect-execute'
import { generateJunctionTableName, junctionKeyColumns } from '../sql/sql-junction-tables'
import {
  forgetSampleNotesOf,
  noteSampleAccounts,
  noteSampleRecords,
  settleSampleAccountNotes,
} from './sample-notes-sql'
import { planSampleRemoval, removeSamples } from './sample-removal'
import type { App } from '@/domain/models/app'
import type { SampleRemovalReport } from '@/domain/models/app/tables/sample-removal-service'

/**
 * Removing the sample records and accounts of an app that also holds a
 * person's own, on real databases: a run that fails changes nothing, and one
 * that succeeds deletes nothing of hers, the records a sample account wrote
 * included. PostgreSQL runs in a testcontainer with `RUN_PG_MIGRATION_TESTS=1`.
 */

const appOf = (more: readonly object[] = []) =>
  ({
    name: 'quillmoor',
    auth: {},
    tables: [
      {
        name: 'clients',
        fields: [
          { name: 'name', type: 'single-line-text' },
          {
            name: 'parent',
            type: 'relationship',
            relatedTable: 'clients',
            relationType: 'many-to-one',
          },
          { name: 'seller', type: 'user' },
          { name: 'created_by', type: 'created-by' },
          ...more,
        ],
      },
      {
        name: 'invoices',
        fields: [
          { name: 'number', type: 'single-line-text' },
          {
            ...{ name: 'client', type: 'relationship', relatedTable: 'clients' },
            ...{ relationType: 'many-to-one', onDelete: 'cascade' },
          },
          { name: 'signer', type: 'user', required: true },
        ],
      },
    ],
  }) as unknown as App

const app = appOf()

const rows = (statement: ReturnType<typeof sql>) => {
  const { client, dialect } = unownedDatabase()
  return executeRawOn(dialect.kind, client, statement)
}
const system = (table: string) => unownedDatabase().dialect.sql.systemTableRef(table)
const auth = (table: string) => unownedDatabase().dialect.sql.authTableRef(table)
const now = () =>
  unownedDatabase().dialect.kind === 'sqlite' ? Date.now() : new Date().toISOString()

const add = async (
  into: ReturnType<typeof sql>,
  values: Readonly<Record<string, unknown>>
): Promise<void> => {
  const names = Object.keys(values).map((name) => sql.identifier(name))
  const bound = Object.values(values).map((value) => sql`${value}`)
  await rows(
    sql`INSERT INTO ${into} (${sql.join(names, sql`, `)}) VALUES (${sql.join(bound, sql`, `)})`
  )
}

const addUser = (id: string, role: string) =>
  add(auth('user'), {
    ...{ id, name: id, email: `${id}@quillmoor.example`, email_verified: true, role },
    ...{ created_at: now(), updated_at: now() },
  })

const clientId = async (name: string): Promise<string> =>
  String((await rows(sql`SELECT id FROM clients WHERE name = ${name}`))[0]?.['id'])

const addClient = async (name: string, more: Readonly<Record<string, unknown>> = {}) => {
  await add(sql`clients`, { name, created_by: 'paul', ...more })
  return clientId(name)
}

const names = async (statement: ReturnType<typeof sql>): Promise<readonly string[]> =>
  (await rows(statement)).map((row) => String(Object.values(row)[0]))

const everything = async () => ({
  clients: await names(sql`SELECT name FROM clients ORDER BY name`),
  invoices: await names(sql`SELECT number FROM invoices ORDER BY number`),
  users: await names(sql`SELECT id FROM ${auth('user')} ORDER BY id`),
  notes: await names(sql`SELECT kind FROM ${system('sample_records')} ORDER BY kind`),
  authors: await names(sql`SELECT created_by FROM clients ORDER BY name`),
  audit: (await rows(sql`SELECT action FROM ${system('audit_log')}`)).length,
})

const entryOf = async (report: SampleRemovalReport) => ({
  id: crypto.randomUUID(),
  timestamp: new Date().toISOString(),
  action: 'sample_records.removed',
  actor: { id: null, type: 'system' as const, role: 'operator' as const },
  resource: { type: 'record', id: 'sample-records' },
  severity: 'warning' as const,
  result: 'success' as const,
  transport: 'cli' as const,
  metadata: { accounts: report.accounts.removed },
})

const scenes = () => {
  test('a run that fails at its last step changes nothing', async () => {
    await addUser('marthe', 'admin')
    for (const id of ['paul', 'ines']) await addUser(id, 'member')
    await noteSampleAccounts(
      unownedDatabase(),
      ['paul@quillmoor.example', 'ines@quillmoor.example', 'gone@quillmoor.example'],
      undefined
    )
    await settleSampleAccountNotes(unownedDatabase(), [
      'paul@quillmoor.example',
      'ines@quillmoor.example',
      'gone@quillmoor.example',
    ])

    // Two samples pointing at one another, one her invoice names, and one pointing at hers.
    const own = await addClient('Harbour Road', { seller: 'paul' })
    const alder = await addClient('Alder')
    const birch = await addClient('Birch', { parent: alder })
    await rows(sql`UPDATE clients SET parent = ${birch} WHERE id = ${alder}`)
    const named = await addClient('Cedar')
    const points = await addClient('Dogwood', { parent: own })
    await add(sql`invoices`, { number: 'F-1', client: named, signer: 'marthe' })
    await add(sql`invoices`, { number: 'F-2', client: own, signer: 'ines' })
    await noteSampleRecords(unownedDatabase(), {
      table: 'clients',
      ids: [alder, birch, named, points],
    })
    await add(system('record_comments'), {
      ...{ id: 'c1', record_id: own, table_id: 'clients', user_id: 'paul', content: 'Call back' },
      ...{ created_at: now(), updated_at: now() },
    })

    const before = await everything()
    expect(before.notes).toEqual(['account', 'account', 'record', 'record', 'record', 'record'])
    const plan = await planSampleRemoval(unownedDatabase(), { app })
    expect(plan.report).toMatchObject({
      ...{ dryRun: true, removed: 3, staying: 1 },
      // Cedar stays and she wrote on it too: Harbour Road and Cedar name Paul.
      accounts: { removed: 1, staying: 1, named: 2 },
    })
    expect(plan.verdicts.map(({ account, stays }) => [account.id, stays])).toEqual([
      ['ines', 'required'],
      ['paul', undefined],
    ])
    expect(await everything()).toEqual(before)

    const failing = removeSamples(unownedDatabase(), { app }, plan, async () => {
      throw new Error('the entry could not be written')
    })
    await expect(failing).rejects.toThrow('the entry could not be written')
    expect(await everything()).toEqual(before)
  })

  test('takes the samples, and leaves every record of hers, naming nobody', async () => {
    const plan = await planSampleRemoval(unownedDatabase(), { app })
    const done = await removeSamples(unownedDatabase(), { app }, plan, entryOf)

    expect(done).toEqual({ ...plan.report, dryRun: false })
    expect(await everything()).toEqual({
      clients: ['Cedar', 'Harbour Road'],
      invoices: ['F-1', 'F-2'],
      users: ['ines', 'marthe'],
      // Ines still goes the day no record of hers must name her.
      notes: ['account'],
      authors: ['null', 'null'],
      audit: expect.any(Number),
    })
    expect(await rows(sql`SELECT seller FROM clients WHERE name = 'Harbour Road'`)).toEqual([
      { seller: null },
    ])
    expect(
      await rows(sql`SELECT content, user_id FROM ${system('record_comments')} WHERE id = 'c1'`)
    ).toEqual([{ content: 'Call back', user_id: null }])
    expect(
      await names(
        sql`SELECT action FROM ${system('audit_log')} WHERE action = 'sample_records.removed'`
      )
    ).toEqual(['sample_records.removed'])
    // The invoice still points at the client it was filed under.
    expect(
      await names(
        sql`SELECT c.name FROM invoices i JOIN clients c ON c.id = i.client ORDER BY i.number`
      )
    ).toEqual(['Cedar', 'Harbour Road'])
  })

  test('without sign-in, no account is judged and each keeps its note', async () => {
    const closed = { ...app, auth: undefined } as App
    // A load stopped before this account existed left its address alone.
    await noteSampleAccounts(unownedDatabase(), ['late@quillmoor.example'], undefined)
    await noteSampleRecords(unownedDatabase(), {
      table: 'clients',
      ids: [await addClient('Elm', { created_by: null })],
    })

    const plan = await planSampleRemoval(unownedDatabase(), { app: closed })
    // The account that does not exist is not counted.
    expect(plan.verdicts.map(({ account, stays }) => [account.id, stays])).toEqual([
      ['ines', 'no-sign-in'],
    ])
    const done = await removeSamples(unownedDatabase(), { app: closed }, plan, entryOf)
    expect(done).toMatchObject({ removed: 1, accounts: { removed: 0, staying: 1, named: 0 } })
    const left = await everything()
    expect(left.clients).toEqual(['Cedar', 'Harbour Road'])
    expect(left.users).toEqual(['ines', 'marthe'])
    expect(left.notes).toEqual(['account', 'account'])

    // Nothing is left but them, and they are still known as the seed's.
    const again = await planSampleRemoval(unownedDatabase(), { app: closed })
    expect([again.noted, again.report.accounts.staying]).toEqual([true, 1])
  })

  test('a later migration keeps the records nobody wrote', async () => {
    // A changed type rebuilds the table on SQLite, and alters it on PostgreSQL.
    const grown = appOf([{ name: 'town', type: 'single-line-text', default: 'Hull' }])
    await Effect.runPromise(initializeSchema(grown))
    expect((await everything()).clients).toEqual(['Cedar', 'Harbour Road'])
    const shrunk = appOf([
      { name: 'town', type: 'single-line-text', required: true, default: 'Hull' },
    ])
    await Effect.runPromise(initializeSchema(shrunk))
    expect((await everything()).authors).toEqual(['null', 'null'])
  })
}

const agency = {
  name: 'agency',
  auth: { organizations: { table: 'customers' } },
  tables: [
    { name: 'customers', fields: [{ name: 'company', type: 'single-line-text' }] },
    {
      name: 'projects',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'brief', type: 'single-attachment' },
        { name: 'approval', type: 'signature' },
        { name: 'notes', type: 'rich-text' },
      ],
    },
  ],
} as unknown as App

const planner = {
  name: 'planner',
  tables: [
    { name: 'networks', fields: [{ name: 'name', type: 'single-line-text' }] },
    {
      name: 'posts',
      fields: [
        { name: 'name', type: 'single-line-text' },
        {
          ...{ name: 'networks', type: 'relationship', relatedTable: 'networks' },
          relationType: 'many-to-many',
        },
      ],
    },
    {
      name: 'front_page',
      fields: [
        { name: 'name', type: 'single-line-text' },
        {
          ...{ name: 'pinned', type: 'relationship', relatedTable: 'posts' },
          relationType: 'many-to-one',
        },
      ],
    },
  ],
} as unknown as App

const addNamed = async (table: string, name: string, more: Record<string, unknown> = {}) => {
  await add(sql`${sql.identifier(table)}`, { name, ...more })
  return names(sql`SELECT id FROM ${sql.identifier(table)} WHERE name = ${name}`).then(
    ([id]) => id ?? ''
  )
}

const settingScenes = () => {
  test('a setting keeps the sample it points at, and none it is only joined to', async () => {
    const network = await addNamed('networks', 'Village group')
    const hers = await addNamed('networks', 'Hers')
    const posts = [
      await addNamed('posts', 'Joined to a setting'),
      await addNamed('posts', 'Joined to hers'),
      await addNamed('posts', 'Pinned'),
    ]
    const [joined, joinedToHers, pinned] = posts
    const front = await addNamed('front_page', 'Front page', { pinned })
    const junction = generateJunctionTableName(planner.tables![1]!, {
      ...{ name: 'networks', relatedTable: 'networks' },
    })
    const [post, related] = junctionKeyColumns('posts', 'networks')
    const join = (of: string | undefined, to: string) =>
      add(sql`${sql.identifier(junction)}`, { [post]: of, [related]: to })
    await join(joined, network)
    await join(joinedToHers, hers)
    await noteSampleRecords(unownedDatabase(), { table: 'posts', ids: posts })
    await noteSampleRecords(unownedDatabase(), {
      ...{ table: 'networks', ids: [network], kind: 'setting', organizationId: 'elsewhere' },
    })
    await noteSampleRecords(unownedDatabase(), {
      ...{ table: 'front_page', ids: [front], kind: 'setting' },
    })

    const plan = await planSampleRemoval(unownedDatabase(), { app: planner })
    expect(plan.report).toMatchObject({ removed: 1, staying: 2 })
    await removeSamples(unownedDatabase(), { app: planner }, plan, entryOf)
    expect(await names(sql`SELECT name FROM posts ORDER BY name`)).toEqual([
      'Joined to hers',
      'Pinned',
    ])
    // The settings are still known as such: a later seed joins its samples to them again.
    expect(
      await names(sql`SELECT kind FROM ${system('sample_records')} ORDER BY table_name`)
    ).toEqual(['setting', 'setting'])

    await forgetSampleNotesOf(unownedDatabase(), 'networks')
    expect(await names(sql`SELECT table_name FROM ${system('sample_records')}`)).toEqual([
      'front_page',
    ])
  })
}

const addFile = (key: string, organization_id: string | null) =>
  add(system('file_storage_metadata'), {
    ...{ id: key, key, filename: key, mime_type: 'application/pdf', size: 4 },
    ...{ storage_provider: 'bytea', created_at: now(), organization_id },
  })

const image = (key: string) => `<img src="/api/buckets/documents/files/${key}">`

const organizationScenes = () => {
  test('takes the files its samples hold, and no other organisation’s', async () => {
    await addFile('own.pdf', 'harbour')
    await addFile('mark.png', 'harbour')
    await addFile('shown.png', 'harbour')
    await addFile('kept.pdf', 'harbour')
    await addFile('before.pdf', null)
    await addFile('theirs.pdf', 'quay')
    const projects = [
      { title: 'Roof', brief: 'own.pdf', approval: '{"image":"mark.png"}' },
      { title: 'Yard', brief: 'before.pdf', notes: image('shown.png') },
      { title: 'Shed', brief: 'theirs.pdf' },
      { title: 'Gate', brief: 'kept.pdf' },
    ]
    for (const project of projects) {
      await add(sql`projects`, { ...project, organization_id: 'harbour' })
    }
    const ids = await names(sql`SELECT id FROM projects`)
    // Her own project only shows the brief of a sample: the file is spared.
    await add(sql`projects`, {
      ...{ title: 'Hers', notes: image('kept.pdf'), organization_id: 'harbour' },
    })
    await noteSampleRecords(unownedDatabase(), {
      ...{ table: 'projects', ids, organizationId: 'harbour' },
    })

    const scope = { app: agency, organizationId: 'harbour' }
    const plan = await planSampleRemoval(unownedDatabase(), scope)
    const done = await removeSamples(unownedDatabase(), scope, plan, entryOf)
    expect(done.removed).toBe(4)
    expect(await names(sql`SELECT title FROM projects`)).toEqual(['Hers'])
    expect(
      await names(sql`SELECT key FROM ${system('file_storage_metadata')} ORDER BY key`)
    ).toEqual(['kept.pdf', 'shown.png', 'theirs.pdf'])
  })

  test('an account is noted under an open organisation, and under none being erased', async () => {
    for (const id of ['harbour', 'quay']) {
      await add(auth('organization'), { id, name: id, slug: id, created_at: now() })
    }
    await rows(sql`UPDATE ${auth('organization')} SET erasing_since = ${now()} WHERE id = 'quay'`)
    await noteSampleAccounts(unownedDatabase(), ['paul@quillmoor.example'], 'harbour')
    await expect(
      noteSampleAccounts(unownedDatabase(), ['ines@quillmoor.example'], 'quay')
    ).rejects.toThrow()
    expect(
      await names(sql`SELECT email FROM ${system('sample_records')} WHERE kind = 'account'`)
    ).toEqual(['paul@quillmoor.example'])
  })
}

const originalDatabaseUrl = process.env.DATABASE_URL
const restoreDatabase = () => {
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = originalDatabaseUrl
  resetDbCache()
}

const onSqlite = (title: string, of: App, scenesOf: () => void) =>
  describe(`${title}, on SQLite`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-sample-removal-'))
    const path = join(dir, 'samples.db')

    beforeAll(async () => {
      process.env.DATABASE_URL = `file:${path}`
      resetDbCache()
      await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
      await Effect.runPromise(initializeSchema(of))
    })

    afterAll(() => {
      restoreDatabase()
      rmSync(dir, { recursive: true, force: true })
    })

    scenesOf()
  })

const dockerReachable = postgresContainerGate(
  'sample-removal',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const onPostgres = (title: string, of: App, scenesOf: () => void) =>
  describe.skipIf(!dockerReachable)(`${title}, on PostgreSQL`, () => {
    let container: Awaited<ReturnType<typeof startPostgresTestContainer>>

    beforeAll(async () => {
      container = await startPostgresTestContainer()
      const databaseUrl = container.getConnectionUri()
      process.env.DATABASE_URL = databaseUrl
      resetDbCache()
      await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl }))
      await Effect.runPromise(initializeSchema(of))
    }, 180_000)

    afterAll(async () => {
      restoreDatabase()
      await container?.stop()
    })

    scenesOf()
  })

for (const onEngine of [onSqlite, onPostgres]) {
  onEngine('removing the samples', app, scenes)
  onEngine('removing the samples of one organisation', agency, organizationScenes)
  onEngine('removing the samples beside settings', planner, settingScenes)
}
