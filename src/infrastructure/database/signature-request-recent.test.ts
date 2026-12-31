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
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'
import { SignatureRequestRepositoryLive } from './repositories/signatures/signature-request-repository-live'
import type { PortableDb } from './drizzle/db'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'

/**
 * The operator's list read on a real SQLite database, migrated by the real
 * migrations: newest request first, each with her signers in order under the
 * names the send kept, and nothing the list never shows.
 */

const dialect = dialectOf('sqlite')
const dir = mkdtempSync(join(tmpdir(), 'sovrium-signature-recent-'))
let sqlite: BunSqlite
let db: PortableDb

beforeAll(async () => {
  const path = join(dir, 'recent.db')
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  sqlite = new BunSqlite(path)
  sqlite.exec('PRAGMA foreign_keys = ON')
  db = drizzle({ client: sqlite }) as unknown as PortableDb
})

afterAll(() => {
  sqlite?.close()
  rmSync(dir, { recursive: true, force: true })
})

const run = <A, E>(
  effect: Effect.Effect<A, E, SignatureRequestRepository | OrganizationBoundary>,
  reach: OrganizationReach = NEUTRAL_REACH
) =>
  Effect.runPromise(
    effect.pipe(
      withinReach(reach),
      Effect.provide(
        SignatureRequestRepositoryLive.pipe(
          Layer.provide(Layer.succeed(Database, { client: db, dialect }))
        )
      )
    )
  )

const FIRST = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b80'
const SECOND = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b81'

/** Open a sequential request on `recordId` for Ada then Grace, sent at `nowMs`. */
const open = (requestId: string, recordId: string, nowMs: number) =>
  run(
    Effect.gen(function* () {
      yield* (yield* SignatureRequestRepository).open({
        ...{ requestId, flowName: 'employment_contract', tableName: 'contracts', recordId },
        ...{ order: 'sequential', statements: { en: 'I accept.' }, documentKey: 'doc.pdf' },
        ...{ documentHash: 'a'.repeat(64), nowMs, expiresAtMs: nowMs + 86_400_000 },
        identityKind: 'email-otp',
        signers: [
          {
            ...{ name: 'employee', position: 0, field: 'employee_signature' },
            ...{ email: 'ada@example.com', displayName: 'Ada Lovelace' },
          },
          {
            ...{ name: 'manager', position: 1, field: 'manager_signature' },
            ...{ email: 'grace@example.com', displayName: 'Grace Hopper' },
          },
        ],
        invited: [0],
        sentEvent: { type: 'sent', at: new Date(nowMs).toISOString(), data: {} },
      })
    })
  )

/** The id of the newest request `reach` is answered. */
const newest = async (reach: OrganizationReach) =>
  (
    await run(
      Effect.flatMap(SignatureRequestRepository, (requests) => requests.recent(1)),
      reach
    )
  ).map((request) => request.id)

describe('the list of recent signing requests', () => {
  test('answers the newest first, each with her signers in order and their display names', async () => {
    const now = Date.now()
    await open(FIRST, '1', now - 60_000)
    await open(SECOND, '2', now)
    const recent = await run(
      Effect.flatMap(SignatureRequestRepository, (requests) => requests.recent(10))
    )
    expect(recent.map((request) => request.id)).toEqual([SECOND, FIRST])
    expect(recent[0]?.signers.map((signer) => [signer.displayName, signer.status])).toEqual([
      ['Ada Lovelace', 'invited'],
      ['Grace Hopper', 'waiting'],
    ])
    expect(JSON.stringify(recent)).not.toContain('ada@example.com')
  })

  test('honours its limit', async () => {
    const recent = await run(
      Effect.flatMap(SignatureRequestRepository, (requests) => requests.recent(1))
    )
    expect(recent.map((request) => request.id)).toEqual([SECOND])
  })

  test('counts the newest among those of the organisation its reader is held to', async () => {
    const app = { auth: { organizations: {} }, tables: [{ name: 'contracts' }] }
    sqlite.run("UPDATE system_signature_requests SET organization_id = 'org-a' WHERE id = ?", [
      SECOND,
    ])
    sqlite.run("UPDATE system_signature_requests SET organization_id = 'org-b' WHERE id = ?", [
      FIRST,
    ])
    expect(await newest(reachOfOrganization(app, { id: 'org-b' }))).toEqual([FIRST])
    expect(await newest(reachOfStaff(app))).toEqual([SECOND])
  })
})
