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
import { is, sql, SQL } from 'drizzle-orm'
import { Effect, Stream } from 'effect'
import { exportOrganizationAsOperator } from '@/application/use-cases/auth/export-organization'
import { readZipEntries } from '@/application/use-cases/automations/action-handlers/file/zip-read'
import { resetDbCache } from '@/infrastructure/database/drizzle/db'
import { unownedDatabase } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { initializeSchema } from '@/infrastructure/database/schema/schema-initializer'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { createDomainRuntime } from './domain-runtime'
import { runOnDomain, servicesOfNobody } from './request-services'
import type { App } from '@/domain/models/app'

/**
 * The export of one organisation, read a few records at a time over the
 * install's own services, on both databases. PostgreSQL runs in a
 * testcontainer with `RUN_PG_MIGRATION_TESTS=1`.
 */

const app = {
  name: 'agency',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    organizations: { table: 'customers', sharedTables: ['plans'] },
  },
  tables: [
    { id: 1, name: 'customers', fields: [{ id: 1, name: 'company', type: 'single-line-text' }] },
    { id: 2, name: 'plans', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
    {
      id: 3,
      name: 'projects',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'brief', type: 'single-attachment' },
      ],
    },
  ],
} as unknown as App

const [OURS, THEIRS] = ['org-ours', 'org-theirs']
const NOW = '2026-12-01T09:00:00.000Z'

const rows = (statement: ReturnType<typeof sql>) => {
  const { client, dialect } = unownedDatabase()
  return executeRawOn(dialect.kind, client, statement)
}
const named = (name: string) => sql`${sql.identifier(name)}`
const system = (name: string) => unownedDatabase().dialect.sql.systemTableRef(name)
const instant = () =>
  unownedDatabase().dialect.kind === 'sqlite' ? Date.parse(NOW) : new Date(NOW).toISOString()

/** A value of a JSON column, as each database stores one. */
const json = (value: unknown) =>
  unownedDatabase().dialect.kind === 'sqlite'
    ? sql`${JSON.stringify(value)}`
    : sql`(${JSON.stringify(value)}::text)::jsonb`

const add = async (
  into: ReturnType<typeof sql>,
  values: Readonly<Record<string, unknown>>
): Promise<void> => {
  const names = Object.keys(values).map((name) => sql.identifier(name))
  const bound = Object.values(values).map((value) => (is(value, SQL) ? value : sql`${value}`))
  await rows(
    sql`INSERT INTO ${into} (${sql.join(names, sql`, `)}) VALUES (${sql.join(bound, sql`, `)})`
  )
}

/** A project of `organization`, with a comment, a history line and a file no store holds. */
const addProject = async (title: string, organization: string) => {
  await add(named('projects'), { title, brief: `${title}.pdf`, organization_id: organization })
  const [row] = await rows(sql`SELECT id FROM projects WHERE title = ${title}`)
  const record_id = String(row?.['id'])
  await add(system('record_comments'), {
    id: `comment-${title}`,
    record_id,
    table_id: 'projects',
    content: `about ${title}`,
    created_at: instant(),
    updated_at: instant(),
  })
  await add(system('activity_logs'), {
    id: `history-${title}`,
    action: 'update',
    table_name: 'projects',
    record_id,
    changes: json({
      before: { title: `${title} before`, organization_id: organization },
      after: { title, organization_id: organization },
    }),
    created_at: unownedDatabase().dialect.kind === 'sqlite' ? Date.now() : new Date().toISOString(),
  })
}

const seed = async () => {
  for (const [id, name] of [
    [OURS, 'Ours'],
    [THEIRS, 'Theirs'],
  ] as const) {
    await add(unownedDatabase().dialect.sql.authTableRef('organization'), {
      id,
      name,
      slug: id,
      created_at: instant(),
    })
  }
  for (const number of [1, 2, 3, 4, 5]) {
    await addProject(`Quartzite${String(number)}`, OURS)
    await addProject(`Feldspar${String(number)}`, THEIRS)
  }
}

interface ExportedRecord {
  readonly fields: Readonly<Record<string, unknown>>
}

/** Every file of the archive of `id`, two records at a time. */
const exported = async (id: string) => {
  const runtime = createDomainRuntime(app)
  try {
    const context = servicesOfNobody(await runtime.context(), app)
    const archive = await runOnDomain(context, exportOrganizationAsOperator(app, id, 2))
    if (archive === undefined) return undefined
    const chunks = await runOnDomain(context, Stream.runCollect(archive.bytes))
    const entries = readZipEntries(new Uint8Array(Buffer.concat(chunks))) ?? []
    return {
      leftOut: await runOnDomain(context, archive.filesLeftOut),
      files: new Map(entries.map(({ name, bytes }) => [name, Buffer.from(bytes).toString()])),
    }
  } finally {
    await runtime.dispose()
  }
}

const scenes = () => {
  test('every record of it is written once, in its order, with what stands on it', async () => {
    const archive = await exported(OURS)
    const files = archive?.files ?? new Map<string, string>()
    expect([...files.keys()]).toEqual([
      'organization.json',
      'members.json',
      'records/projects.json',
      'records/projects-2.json',
      'records/projects-3.json',
    ])
    const records = [...files]
      .filter(([name]) => name.startsWith('records/'))
      .flatMap(([, text]) => JSON.parse(text) as readonly ExportedRecord[])
    expect(records.map(({ fields }) => fields['title'])).toEqual([
      'Quartzite1',
      'Quartzite2',
      'Quartzite3',
      'Quartzite4',
      'Quartzite5',
    ])
    expect(records[2]).toMatchObject({
      fields: { brief: { name: 'Quartzite3.pdf', file: null } },
      comments: [{ content: 'about Quartzite3' }],
      history: [{ action: 'update', changes: { before: { title: 'Quartzite3 before' } } }],
    })
    expect(archive?.leftOut.toSorted()).toEqual(
      [1, 2, 3, 4, 5].map((number) => `Quartzite${String(number)}.pdf`)
    )
  })

  test('nothing of another organisation is in it, nor the column that keeps them apart', async () => {
    const told = [...((await exported(OURS))?.files.values() ?? [])].join('\n')
    expect(told).not.toMatch(/Feldspar|org-theirs|organization_id/)
    expect(JSON.parse((await exported(THEIRS))!.files.get('organization.json')!)).toMatchObject({
      id: THEIRS,
      name: 'Theirs',
    })
  })

  test('an organisation that does not exist has no archive', async () => {
    expect(await exported('org-unknown')).toBeUndefined()
  })
}

const saved = process.env.DATABASE_URL
const restoreDatabase = () => {
  if (saved === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = saved
  resetDbCache()
}

describe('an organisation exported, on SQLite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-organization-export-'))
  const path = join(dir, 'export.db')

  beforeAll(async () => {
    process.env.DATABASE_URL = `file:${path}`
    resetDbCache()
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
    await Effect.runPromise(initializeSchema(app))
    await seed()
  })

  afterAll(() => {
    restoreDatabase()
    rmSync(dir, { recursive: true, force: true })
  })

  scenes()
})

const dockerReachable = postgresContainerGate(
  'organization-export',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('an organisation exported, on PostgreSQL', () => {
  let container: Awaited<ReturnType<typeof startPostgresTestContainer>>

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const databaseUrl = container.getConnectionUri()
    process.env.DATABASE_URL = databaseUrl
    resetDbCache()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl }))
    await Effect.runPromise(initializeSchema(app))
    await seed()
  }, 180_000)

  afterAll(async () => {
    restoreDatabase()
    await container?.stop()
  })

  scenes()
})
