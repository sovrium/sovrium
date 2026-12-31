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
import { organizationErasingIn } from '@/domain/errors/organization-erasing-error'
import { resetDbCache } from '@/infrastructure/database/drizzle/db'
import { unownedDatabase } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { initializeSchema } from '../schema/schema-initializer'
import { executeRawOn } from '../sql/dialect-execute'
import { deleteTableRecordsOf } from './organization-erasure-records'
import { markErasing } from './organization-hold'
import { findOrganizationMismatches } from './organization-mismatches'
import { assignRecordsTo, countUnassignedRecords } from './organization-unassigned-records'
import type { App } from '@/domain/models/app'

/**
 * The records of no organisation, counted and given to one, and the rows a
 * seed run replaces in one organisation, on real databases. PostgreSQL runs in
 * a testcontainer with `RUN_PG_MIGRATION_TESTS=1`.
 */

const app = {
  name: 'agency',
  auth: { organizations: { table: 'customers', sharedTables: ['plans'] } },
  tables: [
    { name: 'customers', fields: [{ name: 'company', type: 'single-line-text' }] },
    { name: 'plans', fields: [{ name: 'title', type: 'single-line-text' }] },
    {
      name: 'projects',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'brief', type: 'single-attachment' },
      ],
    },
  ],
} as unknown as App

const rows = (statement: ReturnType<typeof sql>) => {
  const { client, dialect } = unownedDatabase()
  return executeRawOn(dialect.kind, client, statement)
}

const system = (name: string) => unownedDatabase().dialect.sql.systemTableRef(name)
const instant = (at: string) =>
  unownedDatabase().dialect.kind === 'sqlite' ? Date.parse(at) : new Date(at).toISOString()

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

const table = (name: string) => sql`${sql.identifier(name)}`
const NOW = '2026-12-01T09:00:00.000Z'

/** A project written before the app served organisations, its comment and its file. */
const addProject = async (title: string, organization_id: string | null) => {
  await add(table('projects'), { title, brief: `${title}.pdf`, organization_id })
  const [row] = await rows(sql`SELECT id FROM projects WHERE title = ${title}`)
  await add(system('file_storage_metadata'), {
    id: `${title}.pdf`,
    key: `${title}.pdf`,
    filename: `${title}.pdf`,
    mime_type: 'application/pdf',
    size: 4,
    storage_provider: 'bytea',
    created_at: instant(NOW),
    organization_id,
  })
  await add(system('record_comments'), {
    id: `comment-${title}`,
    record_id: String(row?.['id']),
    table_id: 'projects',
    content: title,
    created_at: instant(NOW),
    updated_at: instant(NOW),
    organization_id,
  })
}

/** The person who posts the comments that carry a file. */
const addAuthor = () =>
  add(unownedDatabase().dialect.sql.authTableRef('user'), {
    id: 'ada',
    name: 'Ada Lovelace',
    email: 'ada@agency.example',
    email_verified: unownedDatabase().dialect.kind === 'sqlite' ? 0 : false,
    created_at: instant(NOW),
    updated_at: instant(NOW),
  })

/** A photo on the comment of the project `title`, listed as that organisation's. */
const addPhoto = async (title: string, organization_id: string) => {
  const key = `photo-${title}`
  await add(system('file_storage_metadata'), {
    id: key,
    key,
    filename: 'photo.png',
    mime_type: 'image/png',
    size: 4,
    storage_provider: 'bytea',
    created_at: instant(NOW),
    organization_id,
  })
  await add(system('record_comment_attachments'), {
    id: key,
    comment_id: `comment-${title}`,
    user_id: 'ada',
    storage_key: key,
    name: 'photo.png',
    type: 'image/png',
    size: 4,
    position: 0,
    created_at: instant(NOW),
  })
}

const valuesOf = async (from: ReturnType<typeof sql>, column: string) =>
  (await rows(sql`SELECT ${sql.identifier(column)} AS value FROM ${from}`)).map((row) =>
    String(row['value'])
  )

const ownersOf = async (from: ReturnType<typeof sql>, column: string) =>
  Object.fromEntries(
    (
      await rows(sql`SELECT ${sql.identifier(column)} AS name, organization_id FROM ${from}
        ORDER BY ${sql.identifier(column)}`)
    ).map((row) => [row['name'], row['organization_id']])
  )

const addOrganization = (id: string, name: string) =>
  add(unownedDatabase().dialect.sql.authTableRef('organization'), {
    ...{ id, name, slug: id },
    created_at: instant(NOW),
  })

const scenes = () => {
  test('the records of none are counted by table, a shared table left out', async () => {
    await add(table('plans'), { title: 'Standard' })
    await addProject('older', null)
    await addProject('theirs', 'org-theirs')
    expect(await countUnassignedRecords(unownedDatabase(), app)).toEqual([
      { table: 'projects', count: 1 },
    ])
  })

  test('an organisation and a record left without the other are both named', async () => {
    await addOrganization('org-ours', 'Ours')
    await add(table('customers'), { company: 'Nobody', organization_id: 'org-unknown' })
    const found = await findOrganizationMismatches(unownedDatabase(), app)
    expect(found?.withoutRecord).toEqual({ shown: [{ id: 'org-ours', name: 'Ours' }], total: 1 })
    expect(found?.withoutOrganization.total).toBe(1)
  })

  test('assigning gives them, their comments and their files, and moves nothing else', async () => {
    await addOrganization('org-theirs', 'Theirs')
    expect(await assignRecordsTo(unownedDatabase(), app, 'org-ours')).toEqual([
      { table: 'projects', count: 1 },
    ])
    const expected = { older: 'org-ours', theirs: 'org-theirs' }
    expect(await ownersOf(table('projects'), 'title')).toEqual(expected)
    expect(await ownersOf(system('record_comments'), 'content')).toEqual(expected)
    expect(await ownersOf(system('file_storage_metadata'), 'key')).toEqual({
      'older.pdf': 'org-ours',
      'theirs.pdf': 'org-theirs',
    })
    expect(await countUnassignedRecords(unownedDatabase(), app)).toEqual([])
    expect(await assignRecordsTo(unownedDatabase(), app, 'org-theirs')).toEqual([])
  })

  test('replacing the rows of one organisation takes the files of their comments, and nothing of the others', async () => {
    await addAuthor()
    await addPhoto('older', 'org-ours')
    await addPhoto('theirs', 'org-theirs')
    await deleteTableRecordsOf(unownedDatabase(), app, {
      organizationId: 'org-ours',
      tableName: 'projects',
    })
    expect(await ownersOf(table('projects'), 'title')).toEqual({ theirs: 'org-theirs' })
    expect(await ownersOf(system('record_comments'), 'content')).toEqual({ theirs: 'org-theirs' })
    expect(await valuesOf(system('record_comment_attachments'), 'storage_key')).toEqual([
      'photo-theirs',
    ])
    const listed = await valuesOf(system('file_storage_metadata'), 'key')
    expect(listed.filter((key) => key.startsWith('photo-'))).toEqual(['photo-theirs'])
  })

  test('nothing is given to an organisation whose erasure has begun', async () => {
    await addOrganization('org-leaving', 'Leaving')
    await addProject('late', null)
    await markErasing(unownedDatabase(), 'org-leaving', new Date(NOW))
    const refused = await assignRecordsTo(unownedDatabase(), app, 'org-leaving').catch(
      (error: unknown) => error
    )
    expect(organizationErasingIn(refused)).toBe(true)
    expect(await ownersOf(table('projects'), 'title')).toMatchObject({ late: null })
  })
}

const saved = process.env.DATABASE_URL
const restoreDatabase = () => {
  if (saved === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = saved
  resetDbCache()
}

describe('the records of no organisation, on SQLite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-organization-unassigned-'))
  const path = join(dir, 'unassigned.db')

  beforeAll(async () => {
    process.env.DATABASE_URL = `file:${path}`
    resetDbCache()
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
    await Effect.runPromise(initializeSchema(app))
  })

  afterAll(() => {
    restoreDatabase()
    rmSync(dir, { recursive: true, force: true })
  })

  scenes()
})

const dockerReachable = postgresContainerGate(
  'organization-unassigned-records',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('the records of no organisation, on PostgreSQL', () => {
  let container: Awaited<ReturnType<typeof startPostgresTestContainer>>

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const databaseUrl = container.getConnectionUri()
    process.env.DATABASE_URL = databaseUrl
    resetDbCache()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl }))
    await Effect.runPromise(initializeSchema(app))
  }, 180_000)

  afterAll(async () => {
    restoreDatabase()
    await container?.stop()
  })

  scenes()
})
