/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { signatureRequestEvidenceKey } from '@/domain/models/app/signatures/signature-capture-service'
import { webkitStoreDir } from '@/infrastructure/browser/webkit-session-store'
import { resetDbCache } from '@/infrastructure/database/drizzle/db'
import { authApiKeysTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { unownedDatabase } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { configuredStore } from '@/infrastructure/storage/store-identity'
import { initializeSchema } from '../schema/schema-initializer'
import { executeRawOn } from '../sql/dialect-execute'
import { eraseOrganizationData } from './organization-erasure'
import { eraseFilesOf } from './organization-erasure-files'
import { linksIntoTables } from './organization-erasure-records'
import { filesLeftOf, storesOutOfReachOf } from './organization-file-stores'
import { sweepLegalKeeps } from './organization-keep-sweep'
import type { App } from '@/domain/models/app'

/**
 * Erasing one of two organisations holding the same things, on real databases:
 * nothing of the erased one is left but what the law keeps, and the other is
 * counted before and after. PostgreSQL runs in a testcontainer with
 * `RUN_PG_MIGRATION_TESTS=1`.
 */

const text = (name: string) => ({ name, type: 'single-line-text' })
const link = (name: string, relatedTable: string, more: object = {}) => ({
  name,
  type: 'relationship',
  relatedTable,
  relationType: 'many-to-one',
  ...more,
})

const app = {
  name: 'agency',
  auth: { organizations: { table: 'customers', sharedTables: ['plans'] } },
  tables: [
    { name: 'customers', fields: [text('company')] },
    { name: 'plans', fields: [text('title')] },
    {
      name: 'projects',
      fields: [
        text('title'),
        link('parent', 'projects'),
        link('main_task', 'tasks'),
        {
          name: 'invoices',
          type: 'relationship',
          relatedTable: 'invoices',
          relationType: 'many-to-many',
        },
      ],
    },
    {
      name: 'tasks',
      fields: [
        text('title'),
        link('project', 'projects', { required: true }),
        {
          name: 'project_title',
          type: 'lookup',
          relationshipField: 'project',
          relatedField: 'title',
        },
      ],
    },
    {
      name: 'invoices',
      legalKeep: { years: 10, field: 'issued_on' },
      fields: [
        text('number'),
        { name: 'issued_on', type: 'date' },
        { name: 'document', type: 'single-attachment' },
        link('project', 'projects'),
      ],
    },
    {
      name: 'visits',
      fields: [
        text('purpose'),
        link('project', 'projects', { onDelete: 'cascade' }),
        link('invoice', 'invoices', { onDelete: 'cascade' }),
        { name: 'customer', type: 'integer' },
      ],
      foreignKeys: [
        {
          name: 'fk_visit_customer',
          fields: ['customer'],
          referencedTable: 'customers',
          referencedFields: ['id'],
          onDelete: 'cascade',
        },
      ],
    },
    {
      name: 'quotes',
      fields: [text('reference'), link('project', 'projects', { required: true })],
    },
  ],
} as unknown as App

const rows = (statement: ReturnType<typeof sql>) => {
  const { client, dialect } = unownedDatabase()
  return executeRawOn(dialect.kind, client, statement)
}

const system = (table: string) => unownedDatabase().dialect.sql.systemTableRef(table)
const auth = (table: string) => unownedDatabase().dialect.sql.authTableRef(table)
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

/** Where the desktop app keeps what it signed in to for one organisation. */
const dataDir = mkdtempSync(join(tmpdir(), 'sovrium-organization-erasure-data-'))
const savedDataDir = process.env['SOVRIUM_DATA_DIR']
beforeAll(() => {
  process.env['SOVRIUM_DATA_DIR'] = dataDir
})
afterAll(() => {
  if (savedDataDir === undefined) delete process.env['SOVRIUM_DATA_DIR']
  else process.env['SOVRIUM_DATA_DIR'] = savedDataDir
  rmSync(dataDir, { recursive: true, force: true })
})
const webkitSessionOf = (organizationId: string) =>
  webkitStoreDir(dataDir, { name: 'supplier-portal', organizationId })

const table = (name: string) => sql`${sql.identifier(name)}`

const idOf = async (from: string, column: string, value: string): Promise<string> => {
  const [row] = await rows(
    sql`SELECT id FROM ${table(from)} WHERE ${sql.identifier(column)} = ${value}`
  )
  return String(row?.['id'])
}

/** One organisation, `word` standing in everything it holds. */
const fill = async (word: string) => {
  const organization_id = `org-${word}`
  const now = instant('2026-12-01T09:00:00.000Z')
  const user = `user-${word}`
  await add(auth('user'), {
    id: user,
    name: word,
    email: `${user}@example.com`,
    email_verified: true,
    ...(unownedDatabase().dialect.kind === 'sqlite' ? { created_at: now, updated_at: now } : {}),
  })
  await add(auth('organization'), {
    id: organization_id,
    name: word,
    slug: organization_id,
    created_at: now,
  })
  await add(auth('member'), {
    id: `member-${word}`,
    organization_id,
    user_id: user,
    role: 'owner',
    created_at: now,
  })
  await unownedDatabase()
    .client.insert(authApiKeysTable())
    .values({
      id: `key-${word}`,
      key: `hash-${word}`,
      referenceId: user,
      organizationId: organization_id,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
  await add(table('customers'), { company: word, organization_id })
  await add(table('projects'), { title: word, organization_id })
  const project = await idOf('projects', 'title', word)
  await add(table('projects'), { title: `${word} child`, parent: project, organization_id })
  await add(table('tasks_base'), { title: word, project, organization_id })
  const task = await idOf('tasks', 'title', word)
  await rows(sql`UPDATE ${table('projects')} SET main_task = ${task} WHERE id = ${project}`)
  const issued = { [`${word}-due`]: '2010-05-04', [`${word}-recent`]: '2026-05-04' }
  for (const [number, issued_on] of Object.entries(issued)) {
    await add(table('invoices'), {
      number,
      issued_on,
      project,
      document: `${number}.pdf`,
      organization_id,
    })
  }
  const invoice = await idOf('invoices', 'number', `${word}-recent`)
  await add(table('projects_invoices'), { project_id: project, invoice_id: invoice })
  for (const key of [`${word}-due.pdf`, `${word}-recent.pdf`, `${word}-loose.pdf`]) {
    await add(system('file_storage_metadata'), {
      id: key,
      key,
      filename: key,
      mime_type: 'application/pdf',
      size: 4,
      storage_provider: 'bytea',
      created_at: now,
      organization_id,
    })
  }
  // One activity line names the organisation, the other was filed before it was asked to.
  const line = { action: 'update', table_name: 'projects', record_id: project, created_at: now }
  await add(system('activity_logs'), { id: `log-${word}`, ...line, organization_id })
  await add(system('activity_logs'), { id: `old-log-${word}`, ...line })
  await add(system('record_comments'), {
    id: `comment-${word}`,
    record_id: project,
    table_id: 'projects',
    content: word,
    created_at: now,
    updated_at: now,
  })
  await add(system('ai_conversations'), {
    id: `chat-${word}`,
    user_id: user,
    created_at: now,
    updated_at: now,
    organization_id,
  })
  await add(system('ai_messages'), {
    id: `message-${word}`,
    conversation_id: `chat-${word}`,
    role: 'user',
    content: word,
    created_at: now,
  })
  await add(system('browser_sessions'), {
    name: 'supplier-portal',
    jar: 'sealed',
    updated_at: now,
    organization_id,
  })
  mkdirSync(webkitSessionOf(organization_id), { recursive: true })
  await add(system('signature_requests'), {
    id: `signature-${word}`,
    flow_name: 'approve',
    table_name: 'projects',
    record_id: project,
    signing_order: 'parallel',
    statements: '{}',
    created_at: now,
    organization_id,
  })
  return { organization_id, project, invoice, user }
}

/** How many rows of each kind one organisation holds, and the browser session kept on disk for it. */
const countsOf = async (word: string) => {
  const organization = `org-${word}`
  const count = async (statement: ReturnType<typeof sql>) =>
    Number((await rows(sql`SELECT COUNT(*) AS n FROM ${statement}`))[0]?.['n'])
  const named = (from: ReturnType<typeof sql>) =>
    count(sql`${from} WHERE organization_id = ${organization}`)
  return {
    customers: await named(table('customers')),
    projects: await named(table('projects')),
    tasks: await named(table('tasks_base')),
    invoices: await named(table('invoices')),
    files: await named(system('file_storage_metadata')),
    members: await named(auth('member')),
    keys: await named(auth('api_key')),
    history: await count(sql`${system('activity_logs')} WHERE id LIKE ${`%log-${word}`}`),
    comments: await count(sql`${system('record_comments')} WHERE content = ${word}`),
    chats: await named(system('ai_conversations')),
    messages: await count(sql`${system('ai_messages')} WHERE content = ${word}`),
    signatures: await named(system('signature_requests')),
    sessions: await named(system('browser_sessions')),
    webkitSessions: existsSync(webkitSessionOf(organization)) ? 1 : 0,
    organization: await count(sql`${auth('organization')} WHERE id = ${organization}`),
  }
}

const FULL = {
  customers: 1,
  projects: 2,
  tasks: 1,
  invoices: 2,
  files: 3,
  members: 1,
  keys: 1,
  history: 2,
  comments: 1,
  chats: 1,
  messages: 1,
  signatures: 1,
  sessions: 1,
  webkitSessions: 1,
  organization: 1,
}

const nothing = Object.fromEntries(
  Object.keys(FULL).map((name) => [name, 0])
) as unknown as typeof FULL

const close = (organizationId: string) =>
  add(system('organization_closures'), {
    organization_id: organizationId,
    closed_at: instant('2026-12-02T09:00:00.000Z'),
  })

/** The line of the audit log a closing or an erasure writes with itself. */
const lineOf = (action: string, organizationId: string) => ({
  id: crypto.randomUUID(),
  timestamp: new Date().toISOString(),
  action,
  actor: { id: null, type: 'system' as const, role: 'operator' as const },
  resource: { type: 'organization', id: organizationId },
  severity: 'critical' as const,
  result: 'success' as const,
  transport: 'cli' as const,
})

/** Whether its erasure has begun: from then on, nothing new is filed in it. */
const hasBegun = async (organizationId: string) => {
  const organizations = unownedDatabase().dialect.sql.authTableRef('organization')
  const [row] = await rows(
    sql`SELECT erasing_since FROM ${organizations} WHERE id = ${organizationId}`
  )
  return (row?.['erasing_since'] ?? null) !== null
}

const erase = (organizationId: string) =>
  eraseOrganizationData(unownedDatabase(), app, {
    organizationId,
    at: new Date(),
    line: lineOf('organization.erased', organizationId),
  })

const scenes = () => {
  test('erasing one deletes all it holds but what the law keeps, and nothing of the other', async () => {
    const [gone] = [await fill('gone'), await fill('stays')]
    expect(await countsOf('gone')).toEqual(FULL)
    expect(await countsOf('stays')).toEqual(FULL)
    await close(gone.organization_id)
    await erase(gone.organization_id)

    expect(await countsOf('stays')).toEqual(FULL)
    expect(await countsOf('gone')).toEqual({ ...nothing, invoices: 2, files: 2 })
    // What stays no longer names what went.
    expect(
      await rows(sql`SELECT project FROM invoices WHERE organization_id = ${gone.organization_id}`)
    ).toEqual([{ project: null }, { project: null }])
    expect(
      await rows(sql`SELECT project_id FROM projects_invoices WHERE invoice_id = ${gone.invoice}`)
    ).toEqual([])
    // Her account is hers, not the organisation's.
    expect(await rows(sql`SELECT name FROM ${auth('user')} WHERE id = ${gone.user}`)).toEqual([
      { name: 'gone' },
    ])
    const [closing] = await rows(
      sql`SELECT erased_at FROM ${system('organization_closures')} WHERE organization_id = ${gone.organization_id}`
    )
    expect(closing?.['erased_at']).not.toBeNull()
  })

  test('the daily sweep deletes a kept record once its years are over, with its file', async () => {
    const now = new Date('2026-12-23T12:00:00.000Z')
    expect(await sweepLegalKeeps(unownedDatabase(), app, now)).toEqual({ invoices: 1 })
    expect(await countsOf('gone')).toEqual({ ...nothing, invoices: 1, files: 1 })
    // An organisation still open keeps its own old records.
    expect(await countsOf('stays')).toEqual(FULL)
    expect(await sweepLegalKeeps(unownedDatabase(), app, now)).toEqual({ invoices: 0 })
  })

  test('a record of another organisation outlives what it links to, and a required link stops the erasure', async () => {
    const [gone, stays] = [await fill('linked'), await idOf('projects', 'title', 'stays')]
    const other = 'org-stays'
    const visit = {
      project: gone.project,
      invoice: gone.invoice,
      customer: await idOf('customers', 'company', 'linked'),
    }
    await add(table('visits'), { purpose: 'across', organization_id: other, ...visit })
    await add(table('visits'), { purpose: 'inside', organization_id: other, project: stays })
    for (const reference of ['Q1', 'Q2']) {
      await add(table('quotes'), { reference, organization_id: other, project: gone.project })
    }
    await close(gone.organization_id)
    const before = await countsOf('linked')

    expect(await erase(gone.organization_id)).toEqual({
      kind: 'held',
      links: [{ table: 'quotes', fields: ['project'], records: 2 }],
    })
    expect(await countsOf('linked')).toEqual(before)
    expect(await hasBegun(gone.organization_id), 'nothing was deleted: it has not begun').toBe(
      false
    )
    const across = sql`SELECT project, invoice, customer FROM visits WHERE purpose = 'across'`
    expect((await rows(across)).map(({ project }) => String(project))).toEqual([gone.project])

    // A replace of its projects alone is stopped by the same links; one of its tasks, by none.
    const into = (tables: readonly string[]) =>
      linksIntoTables(unownedDatabase(), app, { organizationId: gone.organization_id, tables })
    expect(await into(['projects'])).toContainEqual({
      ...{ table: 'quotes', fields: ['project'], records: 2 },
    })
    expect(await into(['tasks'])).toEqual([])

    await rows(sql`UPDATE quotes SET project = ${stays}`)
    expect(await erase(gone.organization_id)).toEqual({ kind: 'erased', first: true })
    expect(await countsOf('linked')).toEqual({ ...nothing, invoices: 2, files: 2 })
    expect(await rows(across)).toEqual([{ project: null, invoice: null, customer: null }])
    expect(await rows(sql`SELECT project FROM visits WHERE purpose = 'inside'`)).toEqual([
      { project: Number(stays) },
    ])
    expect(await rows(sql`SELECT reference FROM quotes ORDER BY reference`)).toHaveLength(2)
  })

  test('more records than one batch all go, and erasing again finishes the rest', async () => {
    const { organization_id } = await fill('large')
    for (let index = 0; index < 1100; index += 1) {
      await add(table('projects'), { title: `large ${index}`, organization_id })
    }
    await close(organization_id)
    await erase(organization_id)
    await erase(organization_id)
    expect(await countsOf('large')).toEqual({ ...nothing, invoices: 2, files: 2 })
    expect(await countsOf('stays')).toEqual(FULL)
  }, 60_000)

  test('nothing goes while a file of it is in a store out of reach', async () => {
    const { organization_id } = await fill('stored')
    await close(organization_id)
    const files = system('file_storage_metadata')
    const move = (provider: string, store: string | null) =>
      rows(
        sql`UPDATE ${files} SET storage_provider = ${provider}, store = ${store} WHERE key = 'stored-loose.pdf'`
      )
    await move('s3', 's3:files.example/retired')
    const before = await countsOf('stored')

    expect(await erase(organization_id)).toEqual({
      kind: 'out-of-reach',
      stores: ['s3:files.example/retired'],
    })
    expect(await countsOf('stored')).toEqual(before)
    expect(await hasBegun(organization_id), 'nothing was deleted: it has not begun').toBe(false)

    await move('bytea', null)
    expect(await erase(organization_id)).toEqual({ kind: 'erased', first: true })
  })

  test('a file still being replaced is left, once, until its replacement is given up on', async () => {
    const { organization_id } = await fill('replaced')
    await close(organization_id)
    const [holds, owed] = [system('replace_holds'), system('owed_object_deletes')]
    const created_at = instant(new Date().toISOString())
    const store = configuredStore()?.identity ?? ''
    const file = { key: 'replaced-loose.pdf', store, created_at }
    // Two servers sending the same file, neither of which has recorded its send.
    for (const token of ['first', 'second']) {
      await add(holds, { token, ...file, organization_id })
    }
    expect(await erase(organization_id)).toEqual({ kind: 'unfinished', files: 1 })
    expect(await hasBegun(organization_id), 'it goes on until a later run ends it').toBe(true)
    await add(owed, { ...file, token: 'owed', organization_id })
    expect(await filesLeftOf(unownedDatabase(), organization_id)).toBe(1)
    await rows(sql`DELETE FROM ${owed} WHERE token = 'owed'`)

    await rows(sql`UPDATE ${holds} SET created_at = ${instant('2026-12-01T09:00:00.000Z')}`)
    expect(await erase(organization_id)).toEqual({ kind: 'erased', first: true })
  })

  test('nothing goes while a replacement left halfway names a store out of reach', async () => {
    const { organization_id } = await fill('halfway')
    await close(organization_id)
    const store = 'local:/srv/studio/retired'
    const created_at = instant('2026-12-01T09:00:00.000Z')
    const hold = { token: 'halfway', key: 'halfway-loose.pdf', store, created_at }
    await add(system('replace_holds'), { ...hold, sent: true, organization_id })
    const before = await countsOf('halfway')

    expect(await erase(organization_id)).toEqual({ kind: 'out-of-reach', stores: [store] })
    expect(await countsOf('halfway')).toEqual(before)
    // An export reads the files as they stand, none of which is there.
    expect(await storesOutOfReachOf(unownedDatabase(), organization_id)).toEqual([])

    await rows(sql`DELETE FROM ${system('replace_holds')} WHERE token = 'halfway'`)
    expect(await erase(organization_id)).toEqual({ kind: 'erased', first: true })
  })

  test('a file still being sent for the first time is left until it has landed or is given up on', async () => {
    const { organization_id } = await fill('arriving')
    await close(organization_id)
    const files = system('file_storage_metadata')
    const now = instant(new Date().toISOString())
    const claim = (key: string, storage_provider: string, created_at: unknown) =>
      add(files, {
        ...{ id: key, key, filename: 'plan.pdf', mime_type: 'application/pdf', size: 4 },
        ...{ storage_provider, created_at, organization_id },
      })
    // One being sent, one of a signing request that goes, and one not sent yet, which never will be.
    await claim('arriving-plan.pdf', 'claim:bytea:one:sent', now)
    const mark = signatureRequestEvidenceKey('signature-arriving', 'mark.png')
    await claim(mark, 'claim:bytea:two:sent', now)
    await claim('arriving-later.pdf', 'claim:bytea:three', now)
    const left = async () =>
      (await rows(sql`SELECT key FROM ${files} WHERE organization_id = ${organization_id}`)).map(
        ({ key }) => key
      )

    expect(await erase(organization_id)).toEqual({ kind: 'unfinished', files: 2 })
    expect(await left()).toEqual(expect.arrayContaining(['arriving-plan.pdf', mark]))
    expect(await left()).not.toContain('arriving-later.pdf')

    // The first lands and is a file like any other; the server of the second never comes back.
    await rows(sql`UPDATE ${files} SET storage_provider = 'bytea' WHERE key = 'arriving-plan.pdf'`)
    expect(
      await filesLeftOf(unownedDatabase(), organization_id, ['arriving-plan.pdf']),
      'one passed over that landed before the count'
    ).toBe(2)
    await rows(
      sql`UPDATE ${files} SET created_at = ${instant('2026-12-01T09:00:00.000Z')} WHERE key = ${mark}`
    )
    expect(await erase(organization_id)).toEqual({ kind: 'erased', first: true })
    expect(await left()).not.toContain('arriving-plan.pdf')
    expect(await left()).not.toContain(mark)
  })

  test('a file given to another organisation once its key was read stays there', async () => {
    const { organization_id } = await fill('giving')
    await close(organization_id)
    const files = system('file_storage_metadata')
    const { client, dialect } = unownedDatabase()
    // The keys are read, then their rows deleted in a transaction: it is given just before that.
    const overtaken = new Proxy(client, {
      get: (target, member) =>
        member === 'transaction'
          ? async (...given: Parameters<typeof target.transaction>) => {
              await rows(
                sql`UPDATE ${files} SET organization_id = 'org-stays' WHERE key = 'giving-loose.pdf'`
              )
              return target.transaction(...given)
            }
          : Reflect.get(target, member, target),
    })

    const left = await eraseFilesOf({ client: overtaken, dialect }, app, organization_id)
    expect(left, 'nothing of it is left to wait for').toEqual([])
    const given = sql`FROM ${files} WHERE key = 'giving-loose.pdf'`
    expect(await rows(sql`SELECT organization_id ${given}`)).toEqual([
      { organization_id: 'org-stays' },
    ])
    await rows(sql`DELETE ${given}`)
  })
}

const saved = process.env.DATABASE_URL
const restoreDatabase = () => {
  if (saved === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = saved
  resetDbCache()
}

describe('erasing an organisation, on SQLite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-organization-erasure-'))
  const path = join(dir, 'erasure.db')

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
  'organization-erasure',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('erasing an organisation, on PostgreSQL', () => {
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
