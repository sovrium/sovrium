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
import { Effect, Layer } from 'effect'
import { OrganizationMemberRepository } from '@/application/ports/repositories/auth/organization-member-repository'
import {
  CALLER_FACT_KINDS,
  CallerFactsMemo,
  IdentityStamp,
  type CallerFactKind,
  type StampedSession,
} from '@/application/ports/services/identity-stamp'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { findUserAttributesById } from '@/application/use-cases/auth/find-user-attributes'
import { findUserEmailById } from '@/application/use-cases/auth/find-user-email'
import { resolveOrganizationStanding } from '@/application/use-cases/auth/organization-standing'
import { loadContextWithKnownEmail } from '@/application/use-cases/tables/permissions/row-level-enforcement'
import { getUserAccessRoles, getUserGroups } from '@/application/use-cases/tables/user-groups'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { resetDialectCache } from '@/infrastructure/database/drizzle/dialect-schema'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { AuthRepositoryLive } from '@/infrastructure/database/repositories/auth/auth-repository-live'
import { OrganizationMemberRepositoryLive } from '@/infrastructure/database/repositories/auth/organization-member-repository-live'
import { OrganizationRepositoryLive } from '@/infrastructure/database/repositories/auth/organization-repository-live'
import { DataSourceRepositoryLive } from '@/infrastructure/database/repositories/tables/data-source-repository-live'
import { makeIdentityStampLive } from './identity-stamp-live'
import type { App } from '@/domain/models/app'
import type { PortableDb } from '@/infrastructure/database/drizzle/portable-db'

/**
 * The identity stamp's coverage, OBSERVED: everything the session middleware
 * and the readers remember under the stamp is actually run against a migrated
 * database through the real repositories, every statement it issues is
 * recorded, and the tables those statements touched (the stamp's own row
 * aside) must be exactly the tables whose writes move the stamp. A reader that
 * starts remembering a fact read from a new table fails here until the table
 * gets its triggers; a trigger on a table nothing reads fails here too.
 */

const RULE_ON_ASSIGNMENTS = {
  read: {
    when: { field: 'depot_id', operator: 'in' as const, value: '$currentUser.assignments.depots' },
  },
}

/** An app whose customers are organisations. */
const SERVING_ORGANIZATIONS = {
  name: 'rota',
  auth: { organizations: {} },
  tables: [],
} as unknown as App

/**
 * Read, and rightly without a trigger: her organisation's own row gives its
 * name, which the standing does not keep, and its closing or its removal moves
 * the stamp through its closure or its members.
 */
const READ_FOR_NOTHING_KEPT = ['auth_organization'] as const

/** The tables a statement names: SQLite spells `auth.x` and `system.x` as `auth_x` and `system_x`. */
const tablesIn = (statement: string): readonly string[] =>
  [...statement.matchAll(/[`"]((?:auth|system)_[a-z_]+)[`"]/g)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]]
  )

describe('identity stamp coverage', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-identity-coverage-'))
  const path = join(dir, 'coverage.db')
  const priorUrl = process.env['DATABASE_URL']
  let client: BunSqlite

  beforeAll(async () => {
    process.env['DATABASE_URL'] = `file:${path}`
    resetDialectCache()
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
    client = new BunSqlite(path)
    const now = Date.now()
    client.run(
      `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at, role, attributes)
       VALUES ('u1', 'Nadia', 'nadia@rota.example', 0, ${now}, ${now}, 'member', '{"site":"Lille"}')`
    )
    client.run(
      `INSERT INTO auth_session (id, expires_at, token, created_at, updated_at, user_id)
       VALUES ('s1', ${now + 86_400_000}, 'tok', ${now}, ${now}, 'u1')`
    )
    client.run(
      `INSERT INTO auth_organization (id, name, slug, created_at) VALUES ('o1', 'Rota', 'rota', ${now})`
    )
    client.run(
      `INSERT INTO auth_team (id, name, organization_id, created_at, updated_at)
       VALUES ('g1', 'night-crew', 'o1', ${now}, ${now})`
    )
    client.run(
      `INSERT INTO auth_member (id, organization_id, user_id, role, created_at)
       VALUES ('mb1', 'o1', 'u1', 'member', ${now})`
    )
    client.run(`INSERT INTO auth_team_member (id, team_id, user_id) VALUES ('m1', 'g1', 'u1')`)
    client.run(
      `INSERT INTO system_user_access (id, user_id, table_slug, record_ids, role, created_at)
       VALUES ('a1', 'u1', 'depots', '["lille"]', 'depot-lead', ${now})`
    )
  })

  afterAll(() => {
    client?.close()
    if (priorUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorUrl
    resetDialectCache()
    rmSync(dir, { recursive: true, force: true })
  })

  test('the tables identity resolution reads are exactly the tables whose writes move the stamp', async () => {
    // GIVEN: a client recording every statement, and a caller memory recording every fact it is asked
    const statements: string[] = []
    const recorded = drizzle({
      client: new BunSqlite(path),
      logger: { logQuery: (query) => statements.push(query) },
    })
    const kinds = new Set<CallerFactKind>()
    const layer = Layer.mergeAll(
      AuthRepositoryLive,
      DataSourceRepositoryLive,
      OrganizationRepositoryLive,
      makeIdentityStampLive(undefined)
    ).pipe(
      Layer.provideMerge(
        Layer.succeed(
          Database,
          Database.of({
            // The test's own recording client, over the same migrated file.
            client: recorded as unknown as PortableDb,
            dialect: dialectOf('sqlite'),
          })
        )
      ),
      Layer.merge(
        Layer.succeed(
          CallerFactsMemo,
          CallerFactsMemo.of({
            remember: (fact, _userId, read) => {
              kinds.add(fact.kind)
              return read
            },
          })
        )
      )
    )

    // WHEN: the session is read with the stamp, and every remembered fact is resolved
    const program = Effect.gen(function* () {
      const stamp = yield* IdentityStamp
      const session = yield* stamp.readSession('tok')
      // The app judges the stored role after it is read; the read is what is observed.
      yield* getUserRole('u1', {})
      yield* getUserGroups('u1')
      yield* getUserAccessRoles('u1')
      yield* findUserEmailById('u1')
      yield* findUserAttributesById('u1')
      const context = yield* loadContextWithKnownEmail(
        { userId: 'u1', role: 'member', isUnrestricted: false },
        RULE_ON_ASSIGNMENTS
      )
      const standing = yield* resolveOrganizationStanding(SERVING_ORGANIZATIONS, {
        ...{ userId: 'u1', isAdministrator: true, activeOrganizationId: 'o1' },
      })
      return { session, context, standing }
    })
    const { session, context, standing } = await Effect.runPromise(
      program.pipe(Effect.provide(layer), withinReach(NEUTRAL_REACH))
    )

    // THEN: each read answered, so each statement really ran
    expect(session?.session.userId).toBe('u1')
    expect(session?.stamp).toBeGreaterThan(0)
    expect(context.assignments?.get('depots')).toEqual(['lille'])
    expect(standing).toEqual({ kind: 'one', id: 'o1', role: 'member' })

    // AND: every fact the memory knows was asked for
    expect([...kinds].toSorted()).toEqual([...CALLER_FACT_KINDS].toSorted())

    // AND: the tables read, the stamp aside, are the triggered tables
    const read = new Set(statements.flatMap(tablesIn))
    expect(read.has('system_identity_stamp')).toBe(true)
    read.delete('system_identity_stamp')
    READ_FOR_NOTHING_KEPT.forEach((table) => read.delete(table))
    const triggered = new Set(
      (
        client
          .query(
            `SELECT DISTINCT tbl_name FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%system_identity_stamp%'`
          )
          .all() as { tbl_name: string }[]
      ).map((row) => row.tbl_name)
    )
    expect([...read].toSorted()).toEqual([...triggered].toSorted())
  })

  test('a memory started from the stamped read knows her role without reading it again', async () => {
    // GIVEN: a client recording every statement, over the same migrated file
    const statements: string[] = []
    const recorded = drizzle({
      client: new BunSqlite(path),
      logger: { logQuery: (query) => statements.push(query) },
    })
    const layer = makeIdentityStampLive(undefined).pipe(
      Layer.provide(
        Layer.succeed(
          Database,
          Database.of({
            client: recorded as unknown as PortableDb,
            dialect: dialectOf('sqlite'),
          })
        )
      )
    )

    const readAgain: Effect.Effect<string | undefined> = Effect.die('the role was read again')

    // WHEN: the session is read with the stamp, and the proven cookie starts being remembered
    const program = Effect.gen(function* () {
      const stamp = yield* IdentityStamp
      const read = yield* stamp.readSession('tok')
      if (read === undefined) return yield* Effect.die('the session was not found')
      const facts = yield* stamp.remember('tok.signature', read)
      const role = yield* facts.remember({ kind: 'role' }, 'u1', readAgain)
      const othersRole = yield* facts.remember({ kind: 'role' }, 'u2', Effect.succeed('live'))
      return { read, role, othersRole }
    })
    const { read, role, othersRole } = await Effect.runPromise(program.pipe(Effect.provide(layer)))

    // THEN: her role came with the stamp, in the one statement issued
    expect(read.role).toBe('member')
    expect(role).toBe('member')
    expect(statements).toHaveLength(1)

    // AND: the memory answers for her alone
    expect(othersRole).toBe('live')
  })

  test('a cookie whose memory stood is read without her groups until the stamp moves, and a move forgets the memories under the older stamp', async () => {
    // GIVEN: a client recording every statement, and a session the library never refreshes
    const statements: string[] = []
    const recorded = drizzle({
      client: new BunSqlite(path),
      logger: { logQuery: (query) => statements.push(query) },
    })
    const layer = makeIdentityStampLive(undefined).pipe(
      Layer.provide(
        Layer.succeed(
          Database,
          Database.of({
            client: recorded as unknown as PortableDb,
            dialect: dialectOf('sqlite'),
          })
        )
      )
    )
    const window = { expiresInSeconds: 7 * 86_400, updateAgeSeconds: 86_400, refreshes: false }
    const COOKIE = 'tok.signature'
    const lastStatement = (): string => statements.at(-1) ?? ''

    const program = Effect.gen(function* () {
      const stamp = yield* IdentityStamp
      const readOrDie = Effect.filterOrElse(
        stamp.readSession('tok', COOKIE),
        (read): read is StampedSession => read !== undefined,
        () => Effect.die('the session was not found')
      )
      // WHEN: the proven cookie is remembered, and a later request's recall stands
      yield* stamp.remember(COOKIE, yield* readOrDie)
      const stood = yield* stamp.recall(COOKIE, yield* readOrDie, window)
      // AND: the next request reads the session with the stamp
      const expected = yield* readOrDie
      const facts = yield* stamp.recall(COOKIE, expected, window)
      const readAgain: Effect.Effect<readonly string[]> = Effect.die('the groups were read again')
      const groups =
        facts === undefined ? undefined : yield* facts.remember({ kind: 'groups' }, 'u1', readAgain)
      const expectedStatement = lastStatement()
      // AND: the stamp moves; the next read finds another stamp
      client.run('UPDATE system_identity_stamp SET value = value + 1')
      const moved = yield* readOrDie
      // AND: a read after the move asks the groups as for a cookie with no memory
      yield* readOrDie
      return { stood, expected, groups, expectedStatement, moved, after: lastStatement() }
    })
    const outcome = await Effect.runPromise(program.pipe(Effect.provide(layer)))

    // THEN: a memory stood, and the read after it left her groups to the memory
    expect(outcome.stood).toBeDefined()
    expect(outcome.expected.groups).toBeUndefined()
    expect(outcome.groups).toEqual(['night-crew'])
    expect(outcome.expectedStatement).toContain('CASE WHEN')
    // AND: the read that found another stamp read her groups in the same statement
    expect(outcome.moved.groups).toEqual(['night-crew'])
    // AND: the memory under the older stamp was forgotten: nothing is expected to stand
    expect(outcome.after).not.toContain('CASE WHEN')
  })

  test('her remembered standing in an organisation costs no read while it holds, and ends with a change of her role or her removal', async () => {
    // GIVEN: an organisation with an owner and a second person, who works in it
    const now = Date.now()
    client.run(
      `INSERT INTO auth_organization (id, name, slug, created_at) VALUES ('o2', 'Condé', 'conde', ${now})`
    )
    for (const [userId, role] of [
      ['owner2', 'owner'],
      ['u2', 'member'],
    ] as const) {
      client.run(
        `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at, role)
         VALUES ('${userId}', 'Salomé', '${userId}@conde.example', 1, ${now}, ${now}, 'member')`
      )
      client.run(
        `INSERT INTO auth_member (id, organization_id, user_id, role, created_at)
         VALUES ('m-${userId}', 'o2', '${userId}', '${role}', ${now})`
      )
    }
    client.run(
      `INSERT INTO auth_session (id, expires_at, token, created_at, updated_at, user_id, active_organization_id)
       VALUES ('s2', ${now + 86_400_000}, 'tok2', ${now}, ${now}, 'u2', 'o2')`
    )
    const statements: string[] = []
    const recorded = drizzle({
      client: new BunSqlite(path),
      logger: { logQuery: (query) => statements.push(query) },
    })
    const layer = Layer.mergeAll(
      OrganizationRepositoryLive,
      OrganizationMemberRepositoryLive,
      makeIdentityStampLive(undefined)
    ).pipe(
      Layer.provide(
        Layer.succeed(
          Database,
          Database.of({
            client: recorded as unknown as PortableDb,
            dialect: dialectOf('sqlite'),
          })
        )
      )
    )
    const window = { expiresInSeconds: 7 * 86_400, updateAgeSeconds: 86_400, refreshes: false }
    const COOKIE = 'tok2.signature'

    /** One request of hers: her session and the stamp are read, then her standing is asked for. */
    const nextRequest = Effect.gen(function* () {
      const stamp = yield* IdentityStamp
      const read = yield* stamp.readSession('tok2', COOKIE)
      if (read === undefined) return yield* Effect.die('the session was not found')
      const facts =
        (yield* stamp.recall(COOKIE, read, window)) ?? (yield* stamp.remember(COOKIE, read))
      const before = statements.length
      const standing = yield* resolveOrganizationStanding(SERVING_ORGANIZATIONS, {
        userId: 'u2',
        isAdministrator: false,
        activeOrganizationId: read.session.activeOrganizationId,
      }).pipe(Effect.provideService(CallerFactsMemo, facts))
      return { standing, reads: statements.length - before }
    })

    // WHEN: she asks twice, is made an owner, asks, is removed, and asks again
    const target = { organizationId: 'o2', memberId: 'm-u2', ownerId: 'owner2' }
    const program = Effect.gen(function* () {
      const people = yield* OrganizationMemberRepository
      const first = yield* nextRequest
      const second = yield* nextRequest
      yield* people.changeRole(target, 'owner')
      const promoted = yield* nextRequest
      const outcome = yield* people.remove(target)
      const removed = yield* nextRequest
      return { first, second, promoted, outcome, removed }
    })
    const seen = await Effect.runPromise(program.pipe(Effect.provide(layer)))

    // THEN: the second request answered from what the first learned
    expect(seen.first.standing).toEqual({ kind: 'one', id: 'o2', role: 'member' })
    expect(seen.first.reads).toBeGreaterThan(0)
    expect(seen.second).toEqual({ standing: seen.first.standing, reads: 0 })

    // AND: each act is known on the very next request
    expect(seen.promoted.standing).toEqual({ kind: 'one', id: 'o2', role: 'owner' })
    expect(seen.outcome).toMatchObject({ userId: expect.any(String) })
    expect(seen.removed.standing).toEqual({ kind: 'none' })
  })
})
