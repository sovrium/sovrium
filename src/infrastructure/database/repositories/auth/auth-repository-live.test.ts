/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { AuthRepositoryLive } from './auth-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const NOW = Date.now()
const DAY = 86_400_000

/** An in-memory SQLite database migrated by the shipped migrations, with four accounts. */
const migratedDatabase = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  const accounts: readonly (readonly [string, boolean, number | null])[] = [
    ['u-active', false, null],
    ['u-banned', true, null],
    ['u-ban-lifted', true, NOW - DAY],
    ['u-ban-running', true, NOW + DAY],
  ]
  for (const [id, banned, banExpires] of accounts) {
    client.run(
      `INSERT INTO auth_user (id, name, email, email_verified, banned, ban_expires, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?, ?, ?)`,
      [id, id, `${id}@example.test`, banned ? 1 : 0, banExpires, NOW, NOW]
    )
  }
  return orm as unknown as PortableDb
}

const activeOf = (db: PortableDb, userIds: readonly string[]) =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* (yield* AuthRepository).activeUserIdsOf(userIds)
    }).pipe(
      Effect.provide(AuthRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
    )
  )

describe('activeUserIdsOf', () => {
  test('answers, in one read, the accounts that exist and carry no ban in force', async () => {
    const db = migratedDatabase()
    const active = await activeOf(db, [
      'u-active',
      'u-banned',
      'u-ban-lifted',
      'u-ban-running',
      'u-erased',
    ])
    expect([...active].toSorted()).toEqual(['u-active', 'u-ban-lifted'])
  })

  test('reads nothing for no account', async () => {
    expect((await activeOf(migratedDatabase(), [])).size).toBe(0)
  })
})

/** Two customers: the first with two people, the second with one; one account in neither. */
const twoCustomers = () => {
  const db = migratedDatabase()
  const { $client: client } = db as unknown as { readonly $client: SqliteDatabase }
  for (const id of ['first', 'second']) {
    client.run(`INSERT INTO auth_organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)`, [
      id,
      id,
      id,
      NOW,
    ])
  }
  for (const [user, organization] of [
    ['u-active', 'first'],
    ['u-ban-lifted', 'first'],
    ['u-ban-running', 'second'],
  ] as const) {
    client.run(
      `INSERT INTO auth_member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'member', ?)`,
      [`m-${user}`, organization, user, NOW]
    )
  }
  client.run(`UPDATE auth_user SET banned = 0`)
  return db
}

const app = {
  auth: { organizations: {} },
  tables: [{ name: 'jobs' }],
}

const chosenIn = (reach: OrganizationReach) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const auth = yield* AuthRepository
      const offered = yield* auth.listAccountChoices(100)
      const named = yield* auth.colleaguesAmong(['u-active', 'u-ban-running', 'u-banned'])
      return { offered: offered.map(({ id }) => id).toSorted(), named: [...named].toSorted() }
    }).pipe(
      withinReach(reach),
      Effect.provide(AuthRepositoryLive),
      Effect.provideService(Database, { client: twoCustomers(), dialect: dialectOf('sqlite') })
    )
  )

describe('the people a caller may choose', () => {
  test('are the people of the organisation she works in', async () => {
    expect(await chosenIn(reachOfOrganization(app, { id: 'first' }))).toEqual({
      offered: ['u-active', 'u-ban-lifted'],
      named: ['u-active'],
    })
  })

  test('are nobody when she works in none, and everybody for staff or without organisations', async () => {
    expect(await chosenIn(reachOfNobody(app))).toEqual({ offered: [], named: [] })
    for (const reach of [reachOfStaff(app), NEUTRAL_REACH]) {
      const { offered, named } = await chosenIn(reach)
      expect(offered).toHaveLength(4)
      expect(named).toHaveLength(3)
    }
  })
})

/** Everybody a member but `u-banned`, an administrator belonging to none. */
const withRoles = () => {
  const db = twoCustomers()
  const { $client: client } = db as unknown as { readonly $client: SqliteDatabase }
  client.run(`UPDATE auth_user SET role = CASE id WHEN 'u-banned' THEN 'admin' ELSE 'member' END`)
  return db
}

const holding = (input: Parameters<AuthRepository['Service']['findActiveAccountsWithRoles']>[0]) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const found = yield* (yield* AuthRepository).findActiveAccountsWithRoles(input)
      return found.map(({ id }) => id)
    }).pipe(
      Effect.provide(AuthRepositoryLive),
      Effect.provideService(Database, { client: withRoles(), dialect: dialectOf('sqlite') })
    )
  )

describe('the accounts holding a role inside one organisation', () => {
  test('are cut to the limit once those of another are left out, staff beside them', async () => {
    const inside = { organizationId: 'second', roles: ['member'] }
    expect(await holding({ roles: [], inside, limit: 1 })).toEqual(['u-ban-running'])
    expect(await holding({ roles: ['admin'], inside, limit: 9 })).toEqual([
      'u-ban-running',
      'u-banned',
    ])
    expect(await holding({ roles: ['member'], limit: 9 })).toHaveLength(3)
    expect(await holding({ roles: [], inside: { ...inside, roles: [] }, limit: 9 })).toEqual([])
  })
})
