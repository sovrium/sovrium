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
import { eq, sql } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import {
  OrganizationLifecycleRepository,
  type NamedOrganization,
} from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { auditLogTable } from '@/infrastructure/audit-log/audit-log-table'
import { startingOrganizationOver } from '@/infrastructure/auth/better-auth/starting-organization'
import { resetDbCache } from '@/infrastructure/database/drizzle/db'
import {
  authApiKeysTable,
  authMembersTable,
  authOrganizationsTable,
  authSessionsTable,
  authUsersTable,
  fileStorageMetadataTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { DatabaseUnownedLive, unownedDatabase } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import {
  evidenceInstant,
  evidenceTable,
  isoOfStoredInstant,
  readChainOn,
} from '@/infrastructure/database/signature-evidence-queries'
import { requestRowOn } from '@/infrastructure/database/signature-request-queries'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { OrganizationLifecycleRepositoryLive } from './organization-lifecycle-repository-live'

/**
 * Closing an organisation against real databases, the same scenes on both.
 * PostgreSQL runs in a testcontainer with `RUN_PG_MIGRATION_TESTS=1`.
 */

const run = <A, E>(
  call: (repository: typeof OrganizationLifecycleRepository.Service) => Effect.Effect<A, E>
): Promise<A> =>
  Effect.runPromise(
    OrganizationLifecycleRepository.use(call).pipe(
      Effect.provide(OrganizationLifecycleRepositoryLive.pipe(Layer.provide(DatabaseUnownedLive)))
    )
  )

const addPerson = async (): Promise<string> => {
  const id = crypto.randomUUID()
  await unownedDatabase()
    .client.insert(authUsersTable())
    .values({ id, name: 'Nadia', email: `${id}@example.com`, emailVerified: true })
  return id
}

/** An organisation of these people, the first its owner, each joining a day after the last. */
const addOrganization = async (people: readonly string[], joinedDay = 1): Promise<string> => {
  const { client } = unownedDatabase()
  const id = crypto.randomUUID()
  await client.insert(authOrganizationsTable()).values({ id, name: 'Agency', slug: `org-${id}` })
  for (const [index, userId] of people.entries()) {
    await client.insert(authMembersTable()).values({
      id: crypto.randomUUID(),
      organizationId: id,
      userId,
      role: index === 0 ? 'owner' : 'member',
      createdAt: new Date(Date.UTC(2026, 0, joinedDay)),
    })
  }
  return id
}

/** The day the evidence of a request ended by a closing may go. */
const KEPT_UNTIL = '2032-01-01T00:00:00.000Z'

/** What a closing here ends the open signing requests with. */
const signings = {
  reason: 'The organisation was closed.',
  evidenceKeptUntil: (flowName: string) =>
    flowName === 'approve' ? Date.parse(KEPT_UNTIL) : Number.NaN,
}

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

/** What every closing here carries: how its signing requests end, and its line. */
const closingOf = (organizationId: string) => ({
  organizationId,
  signings,
  line: lineOf('organization.closed', organizationId),
})

/** A signing request filed under `organizationId`, standing at `status`. */
const addRequest = async (organizationId: string | null, status: string): Promise<string> => {
  const { client, dialect } = unownedDatabase()
  const id = crypto.randomUUID()
  await executeRawOn(
    dialect.kind,
    client,
    sql`INSERT INTO ${evidenceTable(dialect, 'signature_requests')}
          (id, flow_name, table_name, record_id, status, signing_order, statements, created_at,
           organization_id)
        VALUES (${id}, 'approve', 'agreements', ${`record-of-${id}`}, ${status}, 'parallel',
                ${dialect.sql.bindJsonb({})}, ${evidenceInstant(dialect, Date.now())},
                ${organizationId})`
  )
  return id
}

/** Where a signing request stands, until when it is kept, and what its evidence says. */
const requestOf = async (id: string) => {
  const { client, dialect } = unownedDatabase()
  const row = await requestRowOn(client, dialect, id)
  const chain = await readChainOn(client, dialect, id)
  return {
    status: row?.['status'],
    keptUntil: isoOfStoredInstant(row?.['keep_until']),
    events: chain.map(({ canonicalBytes }) => {
      const { type, data } = JSON.parse(new TextDecoder().decode(canonicalBytes)) as {
        readonly type: string
        readonly data: unknown
      }
      return { type, data }
    }),
  }
}

/** A session of hers, and a key, both working in `organizationId`. */
const signIn = async (userId: string, organizationId: string) => {
  const { client } = unownedDatabase()
  const id = crypto.randomUUID()
  await client.insert(authSessionsTable()).values({
    id,
    userId,
    token: id,
    expiresAt: new Date(Date.now() + 60_000),
    activeOrganizationId: organizationId,
  })
  await client.insert(authApiKeysTable()).values({
    id: crypto.randomUUID(),
    key: crypto.randomUUID(),
    referenceId: userId,
    organizationId,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  return id
}

const chosenBy = async (sessionId: string) => {
  const sessions = authSessionsTable()
  const [session] = await unownedDatabase()
    .client.select({ id: sessions.activeOrganizationId })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
  return session?.id
}

const keysOf = async (userId: string) => {
  const keys = authApiKeysTable()
  const held = await unownedDatabase()
    .client.select({ id: keys.organizationId })
    .from(keys)
    .where(eq(keys.referenceId, userId))
  return held.map(({ id }) => id)
}

/** Where a new session of hers starts, once she chose `last`. */
const startsIn = async (userId: string, last: string | null) => {
  const { client } = unownedDatabase()
  const users = authUsersTable()
  await client.update(users).set({ lastOrganizationId: last }).where(eq(users.id, userId))
  return startingOrganizationOver({ organizations: {} } as never, client)!(userId)
}

const FIRST_DAY = new Date('2026-05-04T09:00:00.000Z')

const scenes = () => {
  test('closing ends what gave access to it, and leaves its people working in none', async () => {
    const [owner, both] = [await addPerson(), await addPerson()]
    const closing = await addOrganization([owner, both], 1)
    const later = await addOrganization([both], 3)
    const sessions = { owner: await signIn(owner, closing), both: await signIn(both, closing) }
    const elsewhere = await signIn(both, later)

    const closed = await run((repository) =>
      repository.close({ ...closingOf(closing), ownerId: owner, at: FIRST_DAY })
    )
    expect(closed).toMatchObject({ closedAt: FIRST_DAY, first: true })
    expect((closed as { readonly people: readonly string[] }).people.toSorted()).toEqual(
      [owner, both].toSorted()
    )
    expect(await chosenBy(sessions.owner)).toBeNull()
    // Hers to choose: another of her organisations is still open, and she is not moved there.
    expect(await chosenBy(sessions.both)).toBeNull()
    expect(await chosenBy(elsewhere)).toBe(later)
    expect(await keysOf(owner)).toEqual([])
    expect(await keysOf(both)).toEqual([later])
  })

  test('closing it again keeps the first date, and ends nothing more', async () => {
    const owner = await addPerson()
    const id = await addOrganization([owner])
    await run((repository) => repository.close({ ...closingOf(id), at: FIRST_DAY }))
    expect(
      await run((repository) => repository.close({ ...closingOf(id), at: new Date() }))
    ).toEqual({ closedAt: FIRST_DAY, first: false, people: [], signings: [] })
    expect(await run((repository) => repository.find(id))).toMatchObject({ status: 'closed' })
  })

  test('its line is written with it, and one that cannot be written leaves it open', async () => {
    const owner = await addPerson()
    const id = await addOrganization([owner])
    const session = await signIn(owner, id)
    const other = { ...closingOf(await addOrganization([await addPerson()])), at: FIRST_DAY }
    await run((repository) => repository.close(other))
    const closing = { ...closingOf(id), at: FIRST_DAY }

    // The id of a line already there: the audit log refuses it.
    await expect(
      run((repository) =>
        repository.close({ ...closing, line: { ...closing.line, id: other.line.id } })
      )
    ).rejects.toThrow()
    expect(await run((repository) => repository.find(id))).toMatchObject({ status: 'open' })
    expect(await chosenBy(session)).toBe(id)
    expect(await keysOf(owner)).toEqual([id])

    await run((repository) => repository.close(closing))
    await run((repository) => repository.close({ ...closingOf(id), at: FIRST_DAY }))
    const auditLog = auditLogTable()
    const lines = await unownedDatabase()
      .client.select({ id: auditLog.id })
      .from(auditLog)
      .where(eq(auditLog.resourceId, id))
    expect(lines).toEqual([{ id: closing.line.id }])
  })

  test('the signing requests still open end cancelled, with the reason and the date they are kept until', async () => {
    const [closing, open] = [
      await addOrganization([await addPerson()]),
      await addOrganization([await addPerson()]),
    ]
    const hers = {
      pending: await addRequest(closing, 'pending'),
      signing: await addRequest(closing, 'signing'),
      sealing: await addRequest(closing, 'sealing'),
      completed: await addRequest(closing, 'completed'),
    }
    const [theirs, nobodys] = [await addRequest(open, 'pending'), await addRequest(null, 'pending')]

    const closed = await run((repository) =>
      repository.close({ ...closingOf(closing), at: FIRST_DAY })
    )
    const { signings: ended } = closed as { readonly signings: readonly unknown[] }
    expect(ended).toHaveLength(2)
    for (const id of [hers.pending, hers.signing]) {
      expect(ended).toContainEqual({ flowName: 'approve', recordId: `record-of-${id}` })
      expect(await requestOf(id)).toEqual({
        ...{ status: 'cancelled', keptUntil: KEPT_UNTIL },
        events: [{ type: 'cancelled', data: { reason: signings.reason } }],
      })
    }
    for (const [id, status] of [
      [hers.sealing, 'sealing'],
      [hers.completed, 'completed'],
      [theirs, 'pending'],
      [nobodys, 'pending'],
    ] as const) {
      expect(await requestOf(id)).toEqual({ status, keptUntil: undefined, events: [] })
    }
  })

  test('it is closed by its id, and its files stand as filed under a closed one', async () => {
    const [closing, open] = [
      await addOrganization([await addPerson()]),
      await addOrganization([await addPerson()]),
    ]
    const files = [
      { key: `${closing}-brief.txt`, organizationId: closing },
      { key: `${open}-brief.txt`, organizationId: open },
      { key: `${open}-shared.txt`, organizationId: null },
    ]
    await unownedDatabase()
      .client.insert(fileStorageMetadataTable())
      .values(
        files.map((file) => ({
          ...{ ...file, filename: 'brief.txt', mimeType: 'text/plain', size: 1 },
          ...{ storageProvider: 'local', storagePath: file.key },
        }))
      )
    await run((repository) => repository.close({ ...closingOf(closing), at: FIRST_DAY }))
    const closed = async (named: NamedOrganization) =>
      run((repository) => repository.isClosed(named))
    expect(await closed({ organizationId: closing })).toBe(true)
    expect(await closed({ organizationId: open })).toBe(false)
    const keys = [...files.map(({ key }) => key), 'no-such-key']
    expect(
      await Promise.all(keys.map((key) => run((repository) => repository.standingOfFile(key))))
    ).toEqual(['closed', 'recorded', 'recorded', 'unrecorded'])
  })

  test('nobody but an owner closes it as one, and an unknown one is absent', async () => {
    const [owner, member] = [await addPerson(), await addPerson()]
    const id = await addOrganization([owner, member])
    for (const closing of [
      { organizationId: id, ownerId: member },
      { organizationId: id, ownerId: await addPerson() },
      { organizationId: crypto.randomUUID() },
    ]) {
      expect(
        await run((repository) =>
          repository.close({ ...closingOf(closing.organizationId), ...closing, at: FIRST_DAY })
        )
      ).toBe('absent')
    }
    expect(await run((repository) => repository.find(id))).toMatchObject({ status: 'open' })
  })

  test('a new session starts in the one she chose last, while she is in it and it is open', async () => {
    const [owner, both] = [await addPerson(), await addPerson()]
    const first = await addOrganization([owner, both], 1)
    const second = await addOrganization([owner, both], 2)
    expect(await startsIn(both, null)).toBe(first)
    expect(await startsIn(both, second)).toBe(second)
    expect(await startsIn(both, await addOrganization([owner]))).toBe(first)
    await run((repository) => repository.close({ ...closingOf(first), at: FIRST_DAY }))
    expect(await startsIn(both, first)).toBe(second)
  })

  test('one opened for her is the one she works in at once, when she has no other', async () => {
    const [newcomer, busy] = [await addPerson(), await addPerson()]
    const hers = await addOrganization([busy])
    const page = await signIn(newcomer, hers)
    const elsewhere = await signIn(busy, hers)
    const opened = await addOrganization([newcomer, busy])
    for (const person of [newcomer, busy]) {
      await run((repository) => repository.workInFirst(person, opened))
    }
    expect(await chosenBy(page)).toBe(opened)
    expect(await chosenBy(elsewhere)).toBe(hers)

    await run((repository) => repository.close({ ...closingOf(hers), at: FIRST_DAY }))
    await run((repository) => repository.workInFirst(busy, opened))
    expect(await chosenBy(elsewhere)).toBe(opened)
  })
}

const saved = process.env.DATABASE_URL
const restoreDatabase = () => {
  if (saved === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = saved
  resetDbCache()
}

describe('the life of an organisation, on SQLite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-organization-lifecycle-'))
  const path = join(dir, 'lifecycle.db')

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
  'organization-lifecycle-repository-live',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('the life of an organisation, on PostgreSQL', () => {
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
