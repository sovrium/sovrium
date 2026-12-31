/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect, Layer } from 'effect'
import {
  OrganizationRepository,
  type StaffOrganizationQuery,
} from '@/application/ports/repositories/auth/organization-repository'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { OrganizationRepositoryLive } from './organization-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const sqlite = new SqliteDatabase(':memory:')
const client = drizzle({ client: sqlite })

const read = <A, E>(asked: Effect.Effect<A, E, OrganizationRepository>) =>
  Effect.runPromise(
    asked.pipe(
      Effect.provide(
        OrganizationRepositoryLive.pipe(
          Layer.provide(
            Layer.succeed(Database, {
              client: client as unknown as PortableDb,
              dialect: dialectOf('sqlite'),
            })
          )
        )
      )
    )
  )

const closedOneOf = (userId: string, organizationId: string) =>
  read(
    OrganizationRepository.use((repository) =>
      repository.findClosedMembership(userId, organizationId)
    )
  )

const list = (query: Partial<StaffOrganizationQuery>) =>
  read(
    OrganizationRepository.use((repository) =>
      repository.listForStaff({ limit: 50, offset: 0, ...query } as StaffOrganizationQuery)
    )
  )

const idsOf = async (query: Partial<StaffOrganizationQuery>) => {
  const { organizations, total } = await list(query)
  return { ids: organizations.map(({ id }) => id), total }
}

const inOrder = async (query: Partial<StaffOrganizationQuery>) => (await idsOf(query)).ids

beforeAll(() => {
  migrate(client, { migrationsFolder: join(process.cwd(), 'drizzle/sqlite') })
})

describe('the list of organisations held to one', () => {
  beforeAll(() => {
    sqlite.run(
      `INSERT INTO auth_organization (id, name, slug, created_at) VALUES
        ('org-a', 'Atelier A', 'a', 1), ('org-b', 'Bureau B', 'b', 1)`
    )
    sqlite.run(
      `INSERT INTO system_organization_closures (organization_id, opened_at, closed_at, erased_at)
       VALUES ('org-c', 1, 2, 3)`
    )
  })

  test('holds that one alone, whatever its state', async () => {
    expect(await idsOf({})).toEqual({ ids: ['org-a', 'org-b', 'org-c'], total: 3 })
    expect(await idsOf({ only: 'org-b' })).toEqual({ ids: ['org-b'], total: 1 })
    expect(await idsOf({ only: 'org-c' })).toEqual({ ids: ['org-c'], total: 1 })
  })

  test('counts every owner, and lists the address of each one who has it', async () => {
    sqlite.run(
      `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at) VALUES
        ('u1', 'Ada', 'ada@x.test', 1, 1, 1), ('u2', 'Bob', 'bob@x.test', 1, 1, 1)`
    )
    sqlite.run(
      `INSERT INTO auth_member (id, organization_id, user_id, role, created_at) VALUES
        ('m1', 'org-a', 'u2', 'owner', 1), ('m2', 'org-a', 'u1', 'owner', 1),
        ('m3', 'org-b', 'u1', 'member', 1)`
    )
    const { organizations } = await list({})
    expect(
      organizations.map(({ owners, ownerCount, memberCount }) => [owners, ownerCount, memberCount])
    ).toEqual([
      [['ada@x.test', 'bob@x.test'], 2, 2],
      [[], 0, 1],
      [[], 0, 0],
    ])
  })
})

describe('whose the records of a page are', () => {
  test('names those that still have a name, each once', async () => {
    const names = await read(
      OrganizationRepository.use((repository) =>
        repository.namesOf(['org-b', 'org-a', 'org-b', 'org-c', 'org-of-nobody'])
      )
    )
    expect([...names].toSorted()).toEqual([
      ['org-a', 'Atelier A'],
      ['org-b', 'Bureau B'],
    ])
  })

  test('asks for nothing when no organisation is on the page', async () => {
    const names = await read(OrganizationRepository.use((repository) => repository.namesOf([])))
    expect(names.size).toBe(0)
  })

  test('knows the erased ones by their id', async () => {
    expect(await read(OrganizationRepository.use(({ listErasedIds }) => listErasedIds))).toEqual([
      'org-c',
    ])
  })
})

describe('the order of the list', () => {
  beforeAll(() => {
    sqlite.run(
      `INSERT INTO auth_organization (id, name, slug, created_at) VALUES
        ('org-d', 'dormer D', 'd', 9), ('org-e', 'Bureau B', 'e', 4)`
    )
    sqlite.run(
      `INSERT INTO system_organization_closures (organization_id, opened_at, closed_at, erased_at)
       VALUES ('org-b', 1, 7, NULL), ('org-d', 9, 5, NULL), ('org-f', NULL, 6, 8)`
    )
  })

  test('by name, whatever its case, those erased last in either direction', async () => {
    const byName = ['org-a', 'org-b', 'org-e', 'org-d', 'org-f', 'org-c']
    expect(await inOrder({})).toEqual(byName)
    expect(await inOrder({ sort: 'nameLabel', order: 'asc' })).toEqual(byName)
    expect(await inOrder({ sort: 'nameLabel', order: 'desc' })).toEqual([
      'org-d',
      'org-b',
      'org-e',
      'org-a',
      'org-f',
      'org-c',
    ])
  })

  test('by closing date, those still open last in either direction', async () => {
    expect(await inOrder({ sort: 'closedAt', order: 'asc' })).toEqual([
      'org-c',
      'org-d',
      'org-f',
      'org-b',
      'org-a',
      'org-e',
    ])
    expect(await inOrder({ sort: 'closedAt', order: 'desc' })).toEqual([
      'org-b',
      'org-f',
      'org-d',
      'org-c',
      'org-a',
      'org-e',
    ])
  })

  test('by opening date, an erased one dated from what is left of it', async () => {
    expect(await inOrder({ sort: 'createdAt', order: 'desc' })).toEqual([
      'org-d',
      'org-f',
      'org-e',
      'org-a',
      'org-b',
      'org-c',
    ])
  })

  test('a page follows the order over them all, and the total stays the true one', async () => {
    expect(await idsOf({ sort: 'closedAt', order: 'desc', limit: 2, offset: 1 })).toEqual({
      ids: ['org-f', 'org-d'],
      total: 6,
    })
    expect(await idsOf({ sort: 'closedAt', status: 'open' })).toEqual({
      ids: ['org-a', 'org-e'],
      total: 2,
    })
    expect(await idsOf({ status: 'erased' })).toEqual({ ids: ['org-f', 'org-c'], total: 2 })
    expect(await idsOf({ search: 'bureau', order: 'desc' })).toEqual({
      ids: ['org-b', 'org-e'],
      total: 2,
    })
  })

  test('says where each stands, and when it opened and closed', async () => {
    const { organizations } = await list({})
    expect(
      organizations.map(({ id, name, status, createdAt, closedAt }) => [
        id,
        name,
        status,
        createdAt.getTime(),
        closedAt?.getTime() ?? null,
      ])
    ).toContainEqual(['org-f', null, 'erased', 6, 6])
    expect(organizations.map(({ status }) => status)).toEqual([
      'open',
      'closed',
      'open',
      'closed',
      'erased',
      'erased',
    ])
  })
})

describe('the membership of a closed organisation', () => {
  beforeAll(() => {
    sqlite.run(
      `INSERT INTO auth_user (id, name, email, created_at, updated_at) VALUES ('ana', 'Ana', 'ana@a.example', 1, 1)`
    )
    sqlite.run(
      `INSERT INTO auth_organization (id, name, slug, created_at) VALUES
        ('org-open', 'Open', 'open', 1), ('org-shut', 'Shut', 'shut', 1), ('org-other', 'Other', 'other', 1)`
    )
    sqlite.run(
      `INSERT INTO auth_member (id, organization_id, user_id, role, created_at) VALUES
        ('ana-open', 'org-open', 'ana', 'member', 1), ('ana-shut', 'org-shut', 'ana', 'owner', 1)`
    )
    sqlite.run(
      `INSERT INTO system_organization_closures (organization_id, opened_at, closed_at)
       VALUES ('org-shut', 1, 2), ('org-other', 1, 2)`
    )
  })

  test('is told to the person who belonged to it', async () => {
    expect(await closedOneOf('ana', 'org-shut')).toMatchObject({ id: 'org-shut', name: 'Shut' })
  })

  test('is nothing for one still open, one she never belonged to, or an unknown one', async () => {
    expect(await closedOneOf('ana', 'org-open')).toBeUndefined()
    expect(await closedOneOf('ana', 'org-other')).toBeUndefined()
    expect(await closedOneOf('ana', 'nowhere')).toBeUndefined()
  })
})
