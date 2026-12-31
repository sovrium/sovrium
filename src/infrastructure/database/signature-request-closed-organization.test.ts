/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SQL } from 'bun'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { OrganizationLifecycleRepository } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { reachOfOrganization } from '@/domain/models/app/auth/organization-reach-service'
import { resetDbCache } from './drizzle/db'
import { DatabaseUnownedLive } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from './drizzle/postgres-test-container'
import { OrganizationLifecycleRepositoryLive } from './repositories/auth/organization-lifecycle-repository-live'
import { SignatureRequestRepositoryLive } from './repositories/signatures/signature-request-repository-live'
import type { App } from '@/domain/models/app'

/**
 * Signing requests beside the closing of their organisation, on a real SQLite
 * database: none is opened in a closed one, and the records a closing left
 * saying their request is open are found until they no longer say it. The race
 * of the two needs two transactions at once: PostgreSQL, in a testcontainer with
 * `RUN_PG_MIGRATION_TESTS=1`.
 */

const app = {
  name: 'studio',
  auth: { strategies: [{ type: 'emailAndPassword' }], organizations: {} },
  tables: [{ name: 'contracts', fields: [{ id: 1, name: 'state', type: 'single-line-text' }] }],
  signatures: [{ name: 'contract', table: 'contracts', output: { status: 'state' } }],
} as unknown as App

const dir = mkdtempSync(join(tmpdir(), 'sovrium-signature-closed-'))
const saved = process.env.DATABASE_URL
let sqlite: BunSqlite

beforeAll(async () => {
  const path = join(dir, 'closed.db')
  process.env.DATABASE_URL = `file:${path}`
  resetDbCache()
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  sqlite = new BunSqlite(path)
  sqlite.run(
    'CREATE TABLE contracts (id INTEGER PRIMARY KEY, state TEXT, deleted_at TEXT, organization_id TEXT)'
  )
})

afterAll(() => {
  sqlite?.close()
  if (saved === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = saved
  resetDbCache()
  rmSync(dir, { recursive: true, force: true })
})

const run = <A, E>(
  organizationId: string,
  use: (repository: SignatureRequestRepository['Service']) => Effect.Effect<A, E, never>
) =>
  Effect.runPromise(
    SignatureRequestRepository.use(use).pipe(
      Effect.provide(SignatureRequestRepositoryLive.pipe(Layer.provide(DatabaseUnownedLive))),
      withinReach(reachOfOrganization(app, { id: organizationId }))
    )
  )

const openOrganization = (id: string) =>
  sqlite.run(
    `INSERT INTO auth_organization (id, name, slug, created_at) VALUES (?, ?, ?, '2026-01-01')`,
    [id, id, id]
  )

const fileRecord = (id: number, organizationId: string, state: string) =>
  sqlite.run('INSERT INTO contracts (id, state, organization_id) VALUES (?, ?, ?)', [
    id,
    state,
    organizationId,
  ])

const close = (organizationId: string) =>
  sqlite.run(
    'INSERT INTO system_organization_closures (organization_id, closed_at) VALUES (?, ?)',
    [organizationId, Date.now()]
  )

/** Open a request on record `id` of the organisation; the refusal's tag when it is refused. */
const open = (id: number, organizationId: string) =>
  run(organizationId, (requests) =>
    requests
      .open({
        ...{ requestId: `request-${String(id)}`, flowName: 'contract', tableName: 'contracts' },
        ...{ recordId: String(id), order: 'parallel', statements: { en: 'I accept.' } },
        ...{ documentHash: 'a'.repeat(64), documentKey: 'doc.pdf' },
        ...{ nowMs: Date.now(), expiresAtMs: Date.now() + 86_400_000, identityKind: 'email-otp' },
        signers: [
          {
            ...{ name: 'tenant', position: 0, field: 'signature' },
            ...{ email: 'ada@example.com', displayName: 'Ada Lovelace' },
          },
        ],
        invited: [0],
        sentEvent: { type: 'sent', at: new Date().toISOString(), data: {} },
      })
      .pipe(
        Effect.as('opened'),
        Effect.catch((refusal) => Effect.succeed(refusal._tag)),
        withinReach(reachOfOrganization(app, { id: organizationId }))
      )
  )

const held = (table: string) =>
  (sqlite.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { readonly n: number }).n

/** The records still owed the word of a closing. */
const owed = () => run('org-open', (requests) => requests.unsaidCancellations(app))

/** The same, asked for one organisation. */
const owedIn = (id: string) => run('org-open', (requests) => requests.unsaidCancellations(app, id))

describe('a signing request beside the closing of its organisation', () => {
  test('none is opened in a closed one, and nothing of it is written', async () => {
    fileRecord(1, 'org-open', '')
    fileRecord(2, 'org-gone', '')
    close('org-gone')

    expect(await open(2, 'org-gone')).toBe('SignatureOrganizationClosed')
    expect(held('system_signature_requests')).toBe(0)
    expect(held('system_signature_signers')).toBe(0)
    expect(held('system_signature_evidence')).toBe(0)

    expect(await open(1, 'org-open')).toBe('opened')
    expect(held('system_signature_requests')).toBe(1)
  })

  test('a record left saying its request is open is owed its word until it says it', async () => {
    const request = (id: string, record: number, status: string, createdAt: number) =>
      sqlite.run(
        `INSERT INTO system_signature_requests
           (id, flow_name, table_name, record_id, status, signing_order, statements, created_at, organization_id)
         VALUES (?, 'contract', 'contracts', ?, ?, 'parallel', '{}', ?,
                 (SELECT organization_id FROM contracts WHERE id = ?))`,
        [id, String(record), status, createdAt, record]
      )
    openOrganization('org-late')
    fileRecord(10, 'org-late', 'sent')
    fileRecord(11, 'org-late', 'cancelled')
    fileRecord(12, 'org-late', 'completed')
    fileRecord(13, 'org-late', 'in-progress')
    fileRecord(14, 'org-late', 'sent')
    fileRecord(15, 'org-open', 'sent')
    for (const record of [10, 11, 13, 14, 15])
      request(`r-${String(record)}`, record, 'cancelled', 1)
    // Cancelled once, then sent again and signed by everybody: nothing is owed.
    request('r-12', 12, 'cancelled', 1)
    request('r-12-again', 12, 'completed', 2)
    request('r-13-again', 13, 'sealing', 2)
    sqlite.run(`UPDATE contracts SET deleted_at = '2026-01-01' WHERE id = 14`)

    expect(await owed(), 'its organisation is open').toEqual([])
    close('org-late')
    expect(await owed()).toEqual([
      { organizationId: 'org-late', flowName: 'contract', recordId: '10' },
    ])

    expect(await owedIn('org-late')).toHaveLength(1)
    expect(await owedIn('org-open'), 'asked for another organisation').toEqual([])

    sqlite.run(`UPDATE contracts SET state = 'cancelled' WHERE id = 10`)
    expect(await owed()).toEqual([])
    sqlite.run(`UPDATE contracts SET state = 'sent' WHERE id = 10`)
    expect(await owed()).toHaveLength(1)
    sqlite.run(`UPDATE auth_organization SET erasing_since = 1 WHERE id = 'org-late'`)
    expect(await owed(), 'its erasure has begun').toEqual([])
    sqlite.run(`DELETE FROM auth_organization WHERE id = 'org-late'`)
    expect(await owed(), 'erased').toEqual([])
  })
})

/** Close it as another process does: its own transaction, on another connection. */
const closing = (organizationId: string) =>
  Effect.runPromise(
    OrganizationLifecycleRepository.use((organizations) =>
      organizations.close({
        organizationId,
        at: new Date(),
        signings: { reason: 'The organisation was closed.', evidenceKeptUntil: () => Date.now() },
        line: {
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          action: 'organization.closed',
          actor: { id: null, type: 'system', role: 'operator' },
          resource: { type: 'organization', id: organizationId },
          severity: 'critical',
          result: 'success',
          transport: 'cli',
        },
      })
    ).pipe(
      Effect.provide(OrganizationLifecycleRepositoryLive.pipe(Layer.provide(DatabaseUnownedLive)))
    )
  )

const dockerReachable = postgresContainerGate(
  'signature-request-closed-organization',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('a signing request opened while its organisation closes', () => {
  let container: Awaited<ReturnType<typeof startPostgresTestContainer>>
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const databaseUrl = container.getConnectionUri()
    process.env.DATABASE_URL = databaseUrl
    resetDbCache()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl }))
    client = new SQL(databaseUrl)
    await client.unsafe(
      'CREATE TABLE contracts (id INTEGER PRIMARY KEY, state TEXT, organization_id TEXT)'
    )
    for (const id of [1, 2]) {
      await client.unsafe(
        `INSERT INTO contracts VALUES (${String(id)}, '', 'org-${String(id)}');
         INSERT INTO auth.organization (id, name, slug, created_at)
         VALUES ('org-${String(id)}', 'Studio', 'org-${String(id)}', now())`
      )
    }
  }, 180_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
    if (saved === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = saved
    resetDbCache()
  })

  test('it is ended with the others, never left open', async () => {
    // The signers table is held: the opening has written its request and waits there.
    const opened = await client.begin(async (holder) => {
      await holder.unsafe('LOCK TABLE system.signature_signers IN SHARE MODE')
      const opening = open(1, 'org-1')
      await holder.unsafe('SELECT pg_sleep(1)')
      const closed = closing('org-1')
      await holder.unsafe('SELECT pg_sleep(1)')
      return { opening, closed }
    })
    expect(await opened.opening).toBe('opened')
    expect(await opened.closed).toMatchObject({
      first: true,
      signings: [{ flowName: 'contract', recordId: '1' }],
    })
    expect([...(await client.unsafe('SELECT status FROM system.signature_requests'))]).toEqual([
      { status: 'cancelled' },
    ])
  })

  test('one that comes after the closing is refused', async () => {
    await closing('org-2')
    expect(await open(2, 'org-2')).toBe('SignatureOrganizationClosed')
  })
})
