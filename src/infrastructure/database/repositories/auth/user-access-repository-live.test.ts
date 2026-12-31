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
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { Effect, Option } from 'effect'
import { UserAccessRepository } from '@/application/ports/repositories/auth/user-access-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { organizationErasingIn } from '@/domain/errors/organization-erasing-error'
import {
  NEUTRAL_REACH,
  reachOfInstanceJob,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { inheritScopeAssignments } from '@/infrastructure/auth/better-auth/invitation-scope-queries'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { markErasing } from '@/infrastructure/database/organizations/organization-hold'
import { UserAccessRepositoryLive } from './user-access-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * Access grants on a real SQLite database, in an app serving several customer
 * organisations: a grant is filed under the organisation of the records it
 * opens, and the role it gives stays there.
 */

const APP = { auth: { organizations: {} }, tables: [{ name: 'projects' }] }
const inA = reachOfOrganization(APP, { id: 'org-a' })
const inB = reachOfOrganization(APP, { id: 'org-b' })
const staff = reachOfStaff(APP)
const PROJECTS = { tableName: 'projects', primaryKey: 'id' }

const dir = mkdtempSync(join(tmpdir(), 'sovrium-access-organizations-'))
let sqlite: BunSqlite
let db: PortableDb

beforeAll(async () => {
  const path = join(dir, 'access.db')
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  sqlite = new BunSqlite(path)
  sqlite.exec(
    `CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT, organization_id TEXT, deleted_at INTEGER);
     INSERT INTO projects VALUES (1, 'Bridge', 'org-a', NULL), (2, 'Quay', 'org-b', NULL), (3, 'Pier', 'org-a', NULL)`
  )
  for (const id of ['org-a', 'org-b']) {
    sqlite.run('INSERT INTO auth_organization (id, name, slug, created_at) VALUES (?, ?, ?, 0)', [
      ...[id, id, id],
    ])
  }
  // A grant is stored only for, and by, an account that exists.
  for (const id of ['root', 'ada', 'bea', 'cleo', 'dora', 'elsa']) {
    sqlite.run(
      `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
       VALUES (?, ?, ?, 1, 0, 0)`,
      [id, id, `${id}@harbour.example`]
    )
  }
  db = drizzle({ client: sqlite }) as unknown as PortableDb
})

afterAll(() => {
  sqlite?.close()
  rmSync(dir, { recursive: true, force: true })
})

const runIn = <A, E>(
  reach: OrganizationReach,
  use: (repo: UserAccessRepository['Service']) => Effect.Effect<A, E, OrganizationBoundary>
) =>
  Effect.runPromise(
    Effect.flatMap(UserAccessRepository, use).pipe(
      withinReach(reach),
      Effect.provide(UserAccessRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
    )
  )

const grantOf = (userId: string, recordIds: readonly string[]) => ({
  ...{ userId, tableSlug: 'projects', role: 'lead', recordIds },
})
const filedFor = (userId: string) =>
  sqlite
    .query<{ readonly org: string | null; readonly ids: string }, [string]>(
      'SELECT organization_id AS org, record_ids AS ids FROM system_user_access WHERE user_id = ? ORDER BY organization_id'
    )
    .all(userId)

const refusal = async (attempt: Promise<unknown>) =>
  organizationErasingIn(await attempt.catch((error: unknown) => error))

describe('access grants in an app serving customer organisations', () => {
  test('are filed under the organisation of the records, one grant for each', async () => {
    await runIn(staff, (repo) => repo.mintGrant(grantOf('ada', ['1']), 'root'))
    await runIn(staff, (repo) => repo.mintGrant(grantOf('ada', ['2']), 'root'))
    await runIn(inA, (repo) => repo.mintGrant(grantOf('ada', ['3']), 'root'))
    expect(filedFor('ada')).toEqual([
      { org: 'org-a', ids: '["1","3"]' },
      { org: 'org-b', ids: '["2"]' },
    ])
  })

  test('are listed, read and erased by the people of their organisation, and by staff', async () => {
    const all = await runIn(staff, (repo) => repo.list({ userId: 'ada' }))
    expect(all).toHaveLength(2)
    const [hers] = await runIn(inB, (repo) => repo.list({ userId: 'ada' }))
    expect(hers?.recordIds).toEqual(['2'])
    const other = all.find(({ id }) => id !== hers?.id)!.id
    expect(Option.isNone(await runIn(inB, (repo) => repo.get(other)))).toBe(true)
    expect(Option.isNone(await runIn(inB, (repo) => repo.remove(other)))).toBe(true)
    expect(Option.isNone(await runIn(inB, (repo) => repo.update(other, { role: 'x' })))).toBe(true)
    expect(
      await runIn(inB, (repo) =>
        repo.revokeRecord({ userId: 'ada', tableSlug: 'projects', recordId: '1' })
      )
    ).toBe(false)
    expect(filedFor('ada')).toHaveLength(2)
  })

  test('name records of one organisation, those the caller reaches', async () => {
    const found = (reach: OrganizationReach, ids: readonly string[]) =>
      runIn(reach, (repo) => repo.findRecordIds(PROJECTS, ids))
    expect(await found(inA, ['1', '2'])).toEqual(['1'])
    expect(await found(inA, ['2'])).toEqual([])
    expect(await found(staff, ['2', '1'])).toEqual(['2'])
    expect(await found(staff, ['1', '3'])).toEqual(['1', '3'])
    expect(await found(NEUTRAL_REACH, ['1', '2'])).toEqual(['1', '2'])
    const labels = await runIn(inB, (repo) =>
      repo.labelRecords({ ...PROJECTS, labelField: 'name' }, ['1', '2'])
    )
    expect(labels).toEqual([{ id: '2', label: 'Quay' }])
  })

  test('move with the records a change names', async () => {
    const { row } = await runIn(reachOfInstanceJob(APP), (repo) =>
      repo.mintGrant(grantOf('bea', ['1']), 'root')
    )
    await runIn(staff, (repo) => repo.update(row.id, { recordIds: ['2'] }))
    expect(filedFor('bea')).toEqual([{ org: 'org-b', ids: '["2"]' }])
    // Onto an organisation where she holds one under that role, the two fold.
    const again = await runIn(staff, (repo) => repo.mintGrant(grantOf('bea', ['1']), 'root'))
    const folded = await runIn(staff, (repo) => repo.update(again.row.id, { recordIds: ['2'] }))
    expect(Option.getOrThrow(folded).id).toBe(row.id)
    expect(filedFor('bea')).toHaveLength(1)
  })

  test('are inherited by an invited person inside each organisation', async () => {
    const written = await inheritScopeAssignments(
      { db, dialect: 'sqlite' },
      { inviterId: 'ada', inviteeId: 'cleo', role: 'member', strict: true }
    )
    expect(written).toBe(2)
    expect(filedFor('cleo').map(({ org }) => org)).toEqual(['org-a', 'org-b'])
  })
  test('are given in no organisation whose erasure has begun, minted, moved or inherited', async () => {
    const { row } = await runIn(staff, (repo) => repo.mintGrant(grantOf('dora', ['1']), 'root'))
    await markErasing({ client: db, dialect: dialectOf('sqlite') }, 'org-b', new Date())
    const minted = runIn(staff, (repo) => repo.mintGrant(grantOf('dora', ['2']), 'root'))
    expect(await refusal(minted)).toBe(true)
    const moved = runIn(staff, (repo) => repo.update(row.id, { recordIds: ['2'] }))
    expect(await refusal(moved)).toBe(true)
    expect(filedFor('dora')).toEqual([{ org: 'org-a', ids: '["1"]' }])

    const inherited = { inviterId: 'ada', inviteeId: 'elsa', role: 'member', strict: true }
    expect(await inheritScopeAssignments({ db, dialect: 'sqlite' }, inherited)).toBe(1)
    expect(filedFor('elsa').map(({ org }) => org)).toEqual(['org-a'])
  })
})
