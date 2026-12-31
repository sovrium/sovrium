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
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import { eraseSignatureSigner } from '@/application/use-cases/signatures/erase-signature-signer'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  opensCommitment,
  parseCanonicalEvent,
  verifyChainEvents,
} from '@/domain/models/app/signatures/signature-evidence-chain-service'
import { Database, dialectOf } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'
import { SignatureEvidenceRepositoryLive } from './repositories/signatures/signature-evidence-repository-live'
import { SignatureRequestRepositoryLive } from './repositories/signatures/signature-request-repository-live'
import { readChainOn } from './signature-evidence-queries'
import type { PortableDb } from './drizzle/db'
import type { SignatureEvidenceRepository } from '@/application/ports/repositories/signatures/signature-evidence-repository'

/**
 * A decline's reason on a real SQLite database, migrated by the real
 * migrations (and so guarded by their triggers): the chain records only a
 * salted commitment to it, the reason itself sits on a subject row of the
 * signer whose salt opens that commitment, and her erasure takes it away
 * while the chain still verifies.
 */

const dialect = dialectOf('sqlite')
const dir = mkdtempSync(join(tmpdir(), 'sovrium-signature-decline-'))
let sqlite: BunSqlite
let db: PortableDb

beforeAll(async () => {
  const path = join(dir, 'decline.db')
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  sqlite = new BunSqlite(path)
  sqlite.exec('PRAGMA foreign_keys = ON')
  db = drizzle({ client: sqlite }) as unknown as PortableDb
  sqlite.run('CREATE TABLE contracts (id INTEGER PRIMARY KEY, employee_signature TEXT)')
  sqlite.run('INSERT INTO contracts (id) VALUES (1), (2)')
})

afterAll(() => {
  sqlite?.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A storage that holds nothing: an erasure's mark removal finds nothing to remove. */
const noStorage = Layer.succeed(
  StorageService,
  StorageService.of({ delete: () => Effect.void } as unknown as StorageService['Service'])
)

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    SignatureRequestRepository | SignatureEvidenceRepository | StorageService | OrganizationBoundary
  >
) =>
  Effect.runPromise(
    effect.pipe(
      withinReach(NEUTRAL_REACH),
      Effect.provide(
        Layer.mergeAll(
          SignatureRequestRepositoryLive,
          SignatureEvidenceRepositoryLive,
          noStorage
        ).pipe(Layer.provide(Layer.succeed(Database, { client: db, dialect })))
      )
    )
  )

const REASON = 'The probation period is not the one we agreed.'

/** Open a request for Ada on record `recordId`, then decline it with `reason`; its id. */
const openAndDecline = (requestId: string, recordId: string, reason: string | undefined) =>
  run(
    Effect.gen(function* () {
      const requests = yield* SignatureRequestRepository
      const nowMs = Date.now()
      yield* requests.open({
        ...{ requestId, flowName: 'contract', tableName: 'contracts', recordId },
        ...{ order: 'parallel', statements: { en: 'I accept.' }, documentKey: 'doc.pdf' },
        ...{ documentHash: 'a'.repeat(64), nowMs, expiresAtMs: nowMs + 86_400_000 },
        identityKind: 'email-otp',
        signers: [
          {
            ...{ name: 'employee', position: 0, field: 'employee_signature' },
            ...{ email: 'ada@example.com', displayName: 'Ada Lovelace' },
          },
        ],
        invited: [0],
        sentEvent: { type: 'sent', at: new Date(nowMs).toISOString(), data: {} },
      })
      const [signer] = yield* requests.signers(requestId)
      const session = yield* requests.sessionOfSigner(String(signer?.id))
      if (session === undefined) return yield* Effect.die('no signing session')
      yield* requests.decline({
        ...{ session, nowMs: nowMs + 1, keepUntilMs: nowMs + 86_400_000, reason },
        event: {
          ...{ type: 'declined', at: new Date(nowMs + 1).toISOString(), signer: 'employee' },
          data: {},
        },
      })
    })
  )

const chainOf = async (requestId: string) =>
  (await readChainOn(db as never, dialect, requestId)).map((row) => ({
    ...(parseCanonicalEvent(row.canonicalBytes) as NonNullable<
      ReturnType<typeof parseCanonicalEvent>
    >),
    hash: row.hash,
    bytes: new TextDecoder().decode(row.canonicalBytes),
  }))

const reasonRows = (requestId: string) =>
  sqlite
    .query(
      `SELECT reason, salts FROM system_signature_subjects
       WHERE request_id = ? AND reason IS NOT NULL`
    )
    .all(requestId) as { reason: string; salts: string }[]

const WITH_REASON = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b70'
const WITHOUT_REASON = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b71'

describe('a decline with a reason', () => {
  test('records only a commitment in the chain, opened by the salt of her subject row', async () => {
    await openAndDecline(WITH_REASON, '1', REASON)
    const chain = await chainOf(WITH_REASON)
    const declined = chain.find((event) => event.type === 'declined')
    expect(declined?.data).not.toHaveProperty('reason')
    expect(chain.some((event) => event.bytes.includes('probation'))).toBe(false)
    const commitment = (declined?.data['commitments'] as { reason: string }).reason
    const [row] = reasonRows(WITH_REASON)
    expect(row?.reason).toBe(REASON)
    const salt = (JSON.parse(String(row?.salts)) as { reason: string }).reason
    expect(opensCommitment(commitment, { field: 'reason', value: REASON, salt })).toBe(true)
    expect(verifyChainEvents(WITH_REASON, chain)).toEqual({ valid: true })
  })

  test('loses the reason with her erasure, and the chain still verifies', async () => {
    await run(
      eraseSignatureSigner({ appId: 'erasure-test', requestId: WITH_REASON, signer: 'employee' })
    )
    expect(reasonRows(WITH_REASON)).toEqual([])
    const chain = await chainOf(WITH_REASON)
    expect(chain.some((event) => event.bytes.includes('probation'))).toBe(false)
    expect(chain.at(-1)?.type).toBe('erased')
    expect(verifyChainEvents(WITH_REASON, chain)).toEqual({ valid: true })
  })
})

describe('a decline without a reason', () => {
  test('records no reason commitment and keeps no reason row', async () => {
    await openAndDecline(WITHOUT_REASON, '2', undefined)
    const declined = (await chainOf(WITHOUT_REASON)).find((event) => event.type === 'declined')
    expect(declined?.data).not.toHaveProperty('reason')
    expect(declined?.data).not.toHaveProperty('commitments')
    expect(reasonRows(WITHOUT_REASON)).toEqual([])
  })
})
