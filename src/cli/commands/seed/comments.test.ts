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
import { reachOfOrganization } from '@/domain/models/app/auth/organization-reach-service'
import { resetDbCache } from '@/infrastructure/database/drizzle/db'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { withinReachOf } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { writeSeedComments } from './comments'
import { seedDatabase } from './database'
import { emptyKeyIndex, withKey, type SeedResolveContext } from './resolve'
import type { App } from '@/domain/models/app'

/** The threads a run writes, on a real database: whose each comment is. */

const app = {
  name: 'agency',
  auth: { organizations: { sharedTables: ['plans'] } },
  tables: [
    { name: 'projects', fields: [] },
    { name: 'plans', fields: [] },
  ],
} as unknown as App

const saved = process.env.DATABASE_URL
const dir = mkdtempSync(join(tmpdir(), 'sovrium-seed-comments-'))
const path = join(dir, 'comments.db')

beforeAll(async () => {
  process.env.DATABASE_URL = `file:${path}`
  resetDbCache()
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
})

afterAll(() => {
  if (saved === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = saved
  resetDbCache()
  rmSync(dir, { recursive: true, force: true })
})

const comment = (content: string, replies: readonly unknown[] = []) => ({
  content,
  at: new Date('2026-12-01T09:00:00.000Z'),
  replies,
})

/** A run seeding `organizationId`, with one thread on a record of it and one on a shared table. */
const runSeeding = (organizationId: string) => {
  const { client, dialect } = seedDatabase()
  const reach = reachOfOrganization(app, { id: organizationId })
  const context = {
    client,
    dialect: withinReachOf(dialect, reach),
    plan: {
      order: ['projects', 'plans'],
      tables: [],
      comments: [
        { table: 'projects', key: 'site', comments: [comment('Ready?', [comment('Yes.')])] },
        { table: 'plans', key: 'basic', comments: [comment('New price.')] },
      ],
    },
    tables: [],
    seedDir: dir,
    accounts: new Map(),
  } as unknown as SeedResolveContext
  return { app, context, reach }
}

const openOrganization = (id: string, erasingSince: number | null) => {
  const { client, dialect } = seedDatabase()
  return executeRawOn(
    'sqlite',
    client,
    sql`INSERT INTO ${dialect.sql.authTableRef('organization')} (id, name, slug, created_at, erasing_since)
        VALUES (${id}, ${id}, ${id}, '2026-12-01', ${erasingSince})`
  )
}

describe('the comment threads of a seed run', () => {
  test('are refused in an organisation being erased', async () => {
    await openOrganization('org-leaving', 1)
    const index = withKey(emptyKeyIndex, 'projects', 'site', 7)
    await expect(writeSeedComments(runSeeding('org-leaving'), index)).rejects.toThrow(
      'This organisation is being erased.'
    )
    const { client, dialect } = seedDatabase()
    const kept = await executeRawOn(
      'sqlite',
      client,
      sql`SELECT id FROM ${dialect.sql.systemTableRef('record_comments')}`
    )
    expect(kept).toHaveLength(0)
  })

  test('belong to the organisation of their record, and to none on a shared table', async () => {
    const { client, dialect } = seedDatabase()
    await openOrganization('org-a', null)
    const index = withKey(withKey(emptyKeyIndex, 'projects', 'site', 1), 'plans', 'basic', 1)

    expect(await writeSeedComments(runSeeding('org-a'), index)).toEqual([
      'comment threads: wrote 2 (3 comments), left 0 that already held comments',
    ])
    const written = await executeRawOn(
      'sqlite',
      client,
      sql`SELECT content, organization_id FROM ${dialect.sql.systemTableRef('record_comments')} ORDER BY content`
    )
    expect(written.map((row) => [row['content'], row['organization_id']])).toEqual([
      ['New price.', null],
      ['Ready?', 'org-a'],
      ['Yes.', 'org-a'],
    ])
  })
})
