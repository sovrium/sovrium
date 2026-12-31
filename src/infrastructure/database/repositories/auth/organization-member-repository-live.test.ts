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
import { eq, inArray } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import { OrganizationInvitationRepository } from '@/application/ports/repositories/auth/organization-invitation-repository'
import { OrganizationMemberRepository } from '@/application/ports/repositories/auth/organization-member-repository'
import {
  invitations as invitationsPg,
  oauthClients as clientsPg,
  oauthConsents as consentsPg,
} from '@/infrastructure/auth/better-auth/schema'
import { resetDbCache } from '@/infrastructure/database/drizzle/db'
import {
  authApiKeysTable,
  authMembersTable,
  authOrganizationsTable,
  authSessionsTable,
  authUsersTable,
  organizationClosuresTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { DatabaseUnownedLive, unownedDatabase } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import {
  invitations as invitationsSqlite,
  oauthClients as clientsSqlite,
  oauthConsents as consentsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/auth-tables'
import { OrganizationInvitationRepositoryLive } from './organization-invitation-repository-live'
import { OrganizationMemberRepositoryLive } from './organization-member-repository-live'

/**
 * The people of an organisation against real databases, the same scenes on
 * both: an organisation keeps an owner and never holds more people than the
 * operator's number, whoever leaves or joins at the same moment. PostgreSQL
 * runs in a testcontainer with `RUN_PG_MIGRATION_TESTS=1`.
 */

const ROUNDS = 10

const run = <A, E>(
  call: (repository: typeof OrganizationMemberRepository.Service) => Effect.Effect<A, E>
): Promise<A> =>
  Effect.runPromise(
    OrganizationMemberRepository.use(call).pipe(
      Effect.provide(OrganizationMemberRepositoryLive.pipe(Layer.provide(DatabaseUnownedLive)))
    )
  )

const invitationsTable = () => resolveDialectSchema(invitationsPg, invitationsSqlite)

/** A person with an account. */
const addPerson = async (name: string): Promise<string> => {
  const id = crypto.randomUUID()
  await unownedDatabase()
    .client.insert(authUsersTable())
    .values({ id, name, email: `${name}-${id}@example.com`, emailVerified: true })
  return id
}

/** An organisation whose people are `roles`, in that order. */
const addOrganization = async (roles: readonly ('owner' | 'member')[]) => {
  const { client } = unownedDatabase()
  const id = crypto.randomUUID()
  await client.insert(authOrganizationsTable()).values({ id, name: 'Agency', slug: `org-${id}` })
  const people: { readonly userId: string; readonly memberId: string }[] = []
  for (const [index, role] of roles.entries()) {
    const userId = await addPerson(`person${index}`)
    const memberId = crypto.randomUUID()
    await client
      .insert(authMembersTable())
      .values({ id: memberId, organizationId: id, userId, role })
    people.push({ userId, memberId })
  }
  return { id, people }
}

const rolesIn = async (organizationId: string): Promise<readonly string[]> => {
  const members = authMembersTable()
  const rows = await unownedDatabase()
    .client.select({ role: members.role })
    .from(members)
    .where(eq(members.organizationId, organizationId))
  return rows.map(({ role }) => role).toSorted()
}

const consentsTable = () => resolveDialectSchema(consentsPg, consentsSqlite)

/** A key and a connected client of `userId`, both working in `organizationId`. */
const giveKeyAndClient = async (userId: string, organizationId: string) => {
  const { client } = unownedDatabase()
  const clientId = crypto.randomUUID()
  await client.insert(authApiKeysTable()).values({
    id: crypto.randomUUID(),
    key: crypto.randomUUID(),
    referenceId: userId,
    organizationId,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  await client
    .insert(resolveDialectSchema(clientsPg, clientsSqlite))
    .values({ id: crypto.randomUUID(), clientId, redirectUris: [] })
  await client.insert(consentsTable()).values({
    id: crypto.randomUUID(),
    userId,
    clientId,
    referenceId: organizationId,
    scopes: ['openid'],
  })
}

/** The organisations the keys and the connected clients of `userId` work in. */
const worksIn = async (userId: string) => {
  const { client } = unownedDatabase()
  const keys = authApiKeysTable()
  const consents = consentsTable()
  const held = await client
    .select({ id: keys.organizationId })
    .from(keys)
    .where(eq(keys.referenceId, userId))
  const connected = await client
    .select({ id: consents.referenceId })
    .from(consents)
    .where(eq(consents.userId, userId))
  return { keys: held.map(({ id }) => id), clients: connected.map(({ id }) => id) }
}

/** A refusal by its name, and any membership that ended as `gone`. */
const outcomeOf = (outcome: string | { readonly userId: string }) =>
  typeof outcome === 'string' ? outcome : 'gone'

const scenes = () => {
  test('leaving ends her keys and clients of that organisation, and no other', async () => {
    const left = await addOrganization(['owner', 'member'])
    const kept = await addOrganization(['owner'])
    const [owner, member] = left.people
    await giveKeyAndClient(member!.userId, left.id)
    await giveKeyAndClient(member!.userId, kept.id)
    await giveKeyAndClient(owner!.userId, left.id)
    expect(await run((repository) => repository.leave(left.id, member!.userId))).toEqual({
      userId: member!.userId,
    })
    expect(await worksIn(member!.userId)).toEqual({ keys: [kept.id], clients: [kept.id] })
    expect(await worksIn(owner!.userId)).toEqual({ keys: [left.id], clients: [left.id] })
  })

  test('its banned people and the invitations into it are its own', async () => {
    const { client } = unownedDatabase()
    const hers = await addOrganization(['owner', 'member'])
    const theirs = await addOrganization(['owner', 'member'])
    const banned = theirs.people[1]!.userId
    await client
      .update(authUsersTable())
      .set({ banned: true })
      .where(eq(authUsersTable().id, banned))
    expect(await run((repository) => repository.countBanned(hers.id))).toBe(0)
    expect(await run((repository) => repository.countBanned(theirs.id))).toBe(1)

    const asked = [hers.people[0]!.userId, banned]
    expect(await run((repository) => repository.among(hers.id, asked))).toEqual([asked[0]!])

    const now = new Date()
    const oldest = new Date(now.getTime() - 3 * 86_400_000)
    const waiting = { status: 'pending', expiresAt: new Date(now.getTime() + 60_000) }
    const sent = [
      { ...waiting, createdAt: now },
      { ...waiting, createdAt: oldest },
      { ...waiting, createdAt: oldest, expiresAt: oldest },
      { ...waiting, createdAt: oldest, status: 'accepted' },
    ]
    await client.insert(invitationsTable()).values(
      sent.map((invitation) => ({
        id: crypto.randomUUID(),
        organizationId: theirs.id,
        email: `${crypto.randomUUID()}@example.com`,
        role: 'member',
        inviterId: theirs.people[0]!.userId,
        ...invitation,
      }))
    )
    const summary = (organizationId: string) =>
      Effect.runPromise(
        OrganizationInvitationRepository.use((repository) =>
          repository.summariseWaiting(organizationId, now)
        ).pipe(
          Effect.provide(
            OrganizationInvitationRepositoryLive.pipe(Layer.provide(DatabaseUnownedLive))
          )
        )
      )
    expect(await summary(theirs.id)).toEqual({ count: 2, oldest })
    expect(await summary(hers.id)).toEqual({ count: 0, oldest: undefined })
  })

  test('two owners leaving at once leave one of them, every time', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const { id, people } = await addOrganization(['owner', 'owner'])
      const outcomes = await Promise.all(
        people.map(({ userId }) => run((repository) => repository.leave(id, userId)))
      )
      expect(outcomes.map(outcomeOf).toSorted()).toEqual(['gone', 'last-owner'])
      expect(await rolesIn(id)).toEqual(['owner'])
    }
  })

  test('two owners removing each other leave one of them', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const { id, people } = await addOrganization(['owner', 'owner'])
      const [first, second] = people
      const outcomes = await Promise.all([
        run((repository) =>
          repository.remove({
            organizationId: id,
            memberId: second!.memberId,
            ownerId: first!.userId,
          })
        ),
        run((repository) =>
          repository.remove({
            organizationId: id,
            memberId: first!.memberId,
            ownerId: second!.userId,
          })
        ),
      ])
      // The second one asked owns nothing by the time she is heard.
      expect(outcomes.map(outcomeOf).toSorted()).toEqual(['absent', 'gone'])
      expect(await rolesIn(id)).toEqual(['owner'])
    }
  })

  test('the last owner is not demoted, and hands over by naming another first', async () => {
    const { id, people } = await addOrganization(['owner', 'member'])
    const [owner, member] = people
    const change = (memberId: string, role: 'owner' | 'member') =>
      run((repository) =>
        repository.changeRole({ organizationId: id, memberId, ownerId: owner!.userId }, role)
      )
    expect(await change(owner!.memberId, 'member')).toBe('last-owner')
    expect(await change(member!.memberId, 'owner')).toMatchObject({
      member: { userId: member!.userId, role: 'owner' },
      previousRole: 'member',
    })
    expect(await change(owner!.memberId, 'member')).toMatchObject({ member: { role: 'member' } })
    expect(await rolesIn(id)).toEqual(['member', 'owner'])
  })

  test('a member changes nobody, and somebody of another organisation is not found', async () => {
    const { id, people } = await addOrganization(['owner', 'member'])
    const elsewhere = await addOrganization(['owner'])
    const [owner, member] = people
    const byMember = { organizationId: id, memberId: owner!.memberId, ownerId: member!.userId }
    expect(await run((repository) => repository.remove(byMember))).toBe('absent')
    const other = {
      organizationId: id,
      memberId: elsewhere.people[0]!.memberId,
      ownerId: owner!.userId,
    }
    expect(await run((repository) => repository.remove(other))).toBe('absent')
    expect(await rolesIn(elsewhere.id)).toEqual(['owner'])
  })

  test('leaving clears the choice on her sessions of that organisation only', async () => {
    const { id, people } = await addOrganization(['owner', 'member'])
    const { userId } = people[1]!
    const { client } = unownedDatabase()
    const sessions = authSessionsTable()
    for (const activeOrganizationId of [id, 'another']) {
      await client.insert(sessions).values({
        id: crypto.randomUUID(),
        token: crypto.randomUUID(),
        userId,
        expiresAt: new Date(Date.now() + 60_000),
        activeOrganizationId,
      })
    }
    expect(await run((repository) => repository.leave(id, userId))).toEqual({ userId })
    const left = await client
      .select({ active: sessions.activeOrganizationId })
      .from(sessions)
      .where(eq(sessions.userId, userId))
    expect(left.map(({ active }) => active ?? '-').toSorted()).toEqual(['-', 'another'])
  })

  test('two people joining for one place: one stays, the other’s invitation waits again', async () => {
    const { client } = unownedDatabase()
    const invitations = invitationsTable()
    for (let round = 0; round < ROUNDS; round += 1) {
      const { id, people } = await addOrganization(['owner', 'member', 'member'])
      const joining = people.slice(1)
      const outcomes = await Promise.all(
        joining.map(async ({ userId }) => {
          const invitationId = crypto.randomUUID()
          await client.insert(invitations).values({
            id: invitationId,
            organizationId: id,
            email: `${userId}@example.com`,
            role: 'member',
            status: 'accepted',
            expiresAt: new Date(Date.now() + 60_000),
            inviterId: people[0]!.userId,
          })
          return run((repository) =>
            repository.settleJoining({ organizationId: id, userId, invitationId, limit: 2 })
          )
        })
      )
      expect(outcomes.toSorted()).toEqual(['full', 'kept'])
      expect(await rolesIn(id)).toEqual(['member', 'owner'])
      const statuses = await client
        .select({ status: invitations.status })
        .from(invitations)
        .where(eq(invitations.organizationId, id))
      expect(statuses.map(({ status }) => status).toSorted()).toEqual(['accepted', 'pending'])
    }
  })

  test('one person opening two at once keeps one, and one within her number is kept', async () => {
    const { client } = unownedDatabase()
    const organizations = authOrganizationsTable()
    for (let round = 0; round < ROUNDS; round += 1) {
      const userId = await addPerson('opener')
      const opened = await Promise.all(
        ['Agency', 'Workshop'].map(async (name) => {
          const id = crypto.randomUUID()
          await client.insert(organizations).values({ id, name, slug: `org-${id}` })
          await client
            .insert(authMembersTable())
            .values({ id: crypto.randomUUID(), organizationId: id, userId, role: 'owner' })
          return id
        })
      )
      const settle = (organizationId: string, limit: number) =>
        run((repository) => repository.settleOpening({ organizationId, userId, limit }))
      expect(await settle(opened[0]!, 2)).toBe('kept')
      const outcomes = await Promise.all(opened.map((id) => settle(id, 1)))
      expect(outcomes.toSorted()).toEqual(['full', 'kept'])
      const left = await client
        .select({ id: organizations.id })
        .from(organizations)
        .where(inArray(organizations.id, opened))
      expect(left).toEqual([{ id: opened[outcomes.indexOf('kept')]! }])
    }
  })

  test('an organisation that has closed takes no invitation, and keeps those it had', async () => {
    const { client } = unownedDatabase()
    const invitations = invitationsTable()
    const { id, people } = await addOrganization(['owner'])
    const invite = () =>
      Effect.runPromise(
        OrganizationInvitationRepository.use((repository) =>
          repository.invite({
            ...{ organizationId: id, email: 'lea@example.com', role: 'member' as const },
            ...{ inviterId: people[0]!.userId, expiresAt: new Date(Date.now() + 60_000) },
          })
        ).pipe(
          Effect.provide(
            OrganizationInvitationRepositoryLive.pipe(Layer.provide(DatabaseUnownedLive))
          )
        )
      )
    const first = await invite()
    await client
      .insert(organizationClosuresTable())
      .values({ organizationId: id, closedAt: new Date(), openedAt: new Date() })
    expect(await invite()).toBeUndefined()
    const kept = await client
      .select({ id: invitations.id, status: invitations.status })
      .from(invitations)
      .where(eq(invitations.organizationId, id))
    expect(kept).toEqual([{ id: first!, status: 'pending' }])
  })

  test('a page holds owners first, then by name, with the total', async () => {
    const { id } = await addOrganization(['member', 'member', 'owner'])
    const { members, total, waitingInvitations } = await run((repository) =>
      repository.list(id, { limit: 2, offset: 0 })
    )
    expect(total).toBe(3)
    expect(waitingInvitations).toBeUndefined()
    expect(members.map(({ name, role }) => [name, role])).toEqual([
      ['person2', 'owner'],
      ['person0', 'member'],
    ])
  })

  test('asked for a date, a page counts the invitations of that organisation still waiting then', async () => {
    const { id, people } = await addOrganization(['owner'])
    const other = await addOrganization(['owner'])
    const now = Date.now()
    const invitation = (organizationId: string, minutes: number, status = 'pending') => ({
      ...{ id: crypto.randomUUID(), organizationId, email: `${crypto.randomUUID()}@example.com` },
      ...{ role: 'member', status, inviterId: people[0]!.userId },
      expiresAt: new Date(now + minutes * 60_000),
    })
    await unownedDatabase()
      .client.insert(invitationsTable())
      .values([
        ...[invitation(id, 5), invitation(id, 10), invitation(id, -5)],
        ...[invitation(id, 5, 'canceled'), invitation(other.id, 5)],
      ])
    const page = { limit: 1, offset: 0 }
    const read = await run((repository) => repository.list(id, page, new Date(now)))
    expect(read).toMatchObject({ total: 1, waitingInvitations: 2 })
  })
}

const saved = process.env.DATABASE_URL
const restoreDatabase = () => {
  if (saved === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = saved
  resetDbCache()
}

describe('the people of an organisation, on SQLite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-organization-members-'))
  const path = join(dir, 'members.db')

  beforeAll(async () => {
    process.env.DATABASE_URL = `file:${path}`
    resetDbCache()
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  })

  afterAll(() => {
    restoreDatabase()
    rmSync(dir, { recursive: true, force: true })
  })

  scenes()
})

const dockerReachable = postgresContainerGate(
  'organization-member-repository-live',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('the people of an organisation, on PostgreSQL', () => {
  let container: Awaited<ReturnType<typeof startPostgresTestContainer>>

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const databaseUrl = container.getConnectionUri()
    process.env.DATABASE_URL = databaseUrl
    resetDbCache()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl }))
  }, 180_000)

  afterAll(async () => {
    restoreDatabase()
    await container?.stop()
  })

  scenes()
})
