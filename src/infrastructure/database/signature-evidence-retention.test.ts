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
import { SignatureEvidenceRepository } from '@/application/ports/repositories/signatures/signature-evidence-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import { eraseSignatureSigner } from '@/application/use-cases/signatures/erase-signature-signer'
import { sweepSignatureEvidence } from '@/application/use-cases/signatures/sweep-signature-evidence'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { parseCanonicalEvent } from '@/domain/models/app/signatures/signature-evidence-chain-service'
import { eraseSignatureSubjectsOf } from './account-purge-signatures'
import { Database, dialectOf } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'
import { SignatureEvidenceRepositoryLive } from './repositories/signatures/signature-evidence-repository-live'
import {
  alignSignatureEvidenceGuardClock,
  GUARD_PINNED_MARKER,
} from './signature-evidence-guard-clock'
import { appendChainEventOn, readChainOn } from './signature-evidence-queries'
import { withPromiseTransaction } from './transaction'
import type { PortableDb } from './drizzle/db'

/**
 * The retention of signing evidence on a real SQLite database, migrated by the
 * real migrations and so guarded by their triggers: the sweep lets a request
 * go only once its `keep_until` has passed (on a pinned development clock
 * too), a record's captures go with it and a flow's never do, an account's
 * signatures are read for her export, and an erasure, on request or with her
 * account, records one `erased` event.
 */

const dialect = dialectOf('sqlite')
const dir = mkdtempSync(join(tmpdir(), 'sovrium-signature-retention-'))
let sqlite: BunSqlite
let db: PortableDb

const DAY = 86_400_000

beforeAll(async () => {
  const path = join(dir, 'retention.db')
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  sqlite = new BunSqlite(path)
  sqlite.exec('PRAGMA foreign_keys = ON')
  db = drizzle({ client: sqlite }) as unknown as PortableDb
  sqlite.run(
    `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
     VALUES ('u-ada', 'Ada', 'ada@example.com', 0, 0, 0)`
  )
})

afterAll(() => {
  sqlite?.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A storage that records what is deleted, and lists `keys`. */
const recordingStorage = (keys: readonly string[] = []) => {
  const deleted: string[] = []
  const layer = Layer.succeed(
    StorageService,
    StorageService.of({
      list: (prefix: string) => Effect.succeed(keys.filter((key) => key.startsWith(prefix))),
      delete: (key: string) => Effect.sync(() => void deleted.push(key)),
    } as unknown as StorageService['Service'])
  )
  return { deleted, layer }
}

const services = (storage: Layer.Layer<StorageService>) =>
  Layer.mergeAll(SignatureEvidenceRepositoryLive, storage).pipe(
    Layer.provide(Layer.succeed(Database, { client: db, dialect }))
  )

/** One request of `flow` with one signer, a subject, a challenge and one chain event. */
const seedRequest = async (
  id: string,
  options: {
    readonly flow?: string
    readonly recordId?: string
    readonly keepUntilMs?: number
    readonly userId?: string
    readonly email?: string
  } = {}
): Promise<void> => {
  const flow = options.flow ?? 'contract'
  sqlite.run(
    `INSERT INTO system_signature_requests
       (id, flow_name, table_name, record_id, status, signing_order, statements, created_at, keep_until)
     VALUES (?, ?, 'contracts', ?, 'completed', 'parallel', ?, 0, ?)`,
    [
      id,
      flow,
      options.recordId ?? `rec-${id}`,
      JSON.stringify({ employee: 'I accept.' }),
      options.keepUntilMs ?? null,
    ]
  )
  sqlite.run(
    `INSERT INTO system_signature_signers
       (id, request_id, signer_name, position, status, field_name, signed_at, identity_kind, user_id, created_at)
     VALUES (?, ?, 'employee', 0, 'signed', 'employee_signature', 1000, 'email-otp', ?, 0)`,
    [`s-${id}`, id, options.userId ?? null]
  )
  sqlite.run(
    `INSERT INTO system_signature_subjects (id, request_id, signer_id, name, email, salts, created_at)
     VALUES (?, ?, ?, 'Ada Lovelace', ?, '{}', 0)`,
    [`p-${id}`, id, `s-${id}`, options.email ?? 'ada@example.com']
  )
  sqlite.run(
    `INSERT INTO system_signature_challenges (id, signer_id, channel, code_hmac, expires_at, created_at)
     VALUES (?, ?, 'email', 'hmac', 0, 0)`,
    [`c-${id}`, `s-${id}`]
  )
  await appendChainEventOn(db as never, dialect, {
    requestId: id,
    body: {
      ...{ type: 'signed', at: '2026-11-03T10:00:00.000Z', signer: 'employee' },
      data: { method: 'typed', markKey: `signature-evidence/${id}.png` },
    },
    nowMs: 0,
  })
}

/** How many rows of each evidence table `id` holds. */
const rowsOf = (id: string) =>
  [
    `SELECT COUNT(*) AS n FROM system_signature_requests WHERE id = ?`,
    `SELECT COUNT(*) AS n FROM system_signature_signers WHERE request_id = ?`,
    `SELECT COUNT(*) AS n FROM system_signature_challenges WHERE signer_id IN (SELECT id FROM system_signature_signers WHERE request_id = ?)`,
    `SELECT COUNT(*) AS n FROM system_signature_subjects WHERE request_id = ?`,
    `SELECT COUNT(*) AS n FROM system_signature_evidence WHERE request_id = ?`,
  ].map((query) => (sqlite.query(query).get(id) as { n: number }).n)

const run = <A, E>(
  effect: Effect.Effect<A, E, SignatureEvidenceRepository | StorageService | OrganizationBoundary>,
  storage = recordingStorage().layer
) => Effect.runPromise(effect.pipe(withinReach(NEUTRAL_REACH), Effect.provide(services(storage))))

const typesOf = async (id: string) =>
  (await readChainOn(db as never, dialect, id)).map((row) => {
    const event = parseCanonicalEvent(row.canonicalBytes)
    return `${event?.type ?? '?'}:${event?.signer ?? ''}`
  })

describe('the retention sweep', () => {
  test('lets a request past keep go, rows then files, and keeps one not yet due', async () => {
    const due = '1b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b01'
    const kept = '1b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b02'
    await seedRequest(due, { keepUntilMs: Date.now() - DAY })
    await seedRequest(kept, { keepUntilMs: Date.now() + DAY })
    const files = [
      `signature-evidence/requests/${due}/frozen.pdf`,
      `signature-evidence/requests/${due}/signed.pdf`,
      `signature-evidence/requests/${kept}/frozen.pdf`,
    ]
    const storage = recordingStorage(files)

    expect(await run(sweepSignatureEvidence, storage.layer)).toBe(1)

    expect(rowsOf(due)).toEqual([0, 0, 0, 0, 0])
    expect(rowsOf(kept)).toEqual([1, 1, 1, 1, 1])
    expect(storage.deleted).toEqual(files.slice(0, 2))
  })

  test('the database itself refuses to let a request go before keep', async () => {
    const early = '1b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b03'
    await seedRequest(early, { keepUntilMs: Date.now() + DAY })
    await expect(
      run(SignatureEvidenceRepository.use((repo) => repo.deleteRequest(early)))
    ).rejects.toThrow()
    expect(rowsOf(early)).toEqual([1, 1, 1, 1, 1])
  })
})

/** The guard trigger's definition, as SQLite stores it. */
const definition = () =>
  (
    sqlite
      .query("SELECT sql FROM sqlite_master WHERE name = 'signature_evidence_guard_delete'")
      .get() as { sql: string }
  ).sql

describe('the evidence guard on a pinned development clock', () => {
  test('judges keep on the pinned timeline, and is put back on the real clock after', async () => {
    const id = '1b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b04'
    await seedRequest(id, { keepUntilMs: Date.now() + 30 * DAY })
    const pinned = { pinnedMs: Date.now() + 31 * DAY, bootedMs: Date.now() }

    expect(await alignSignatureEvidenceGuardClock(db as never, dialect, pinned)).toBe(true)
    expect(definition()).toContain(GUARD_PINNED_MARKER)
    await run(SignatureEvidenceRepository.use((repo) => repo.deleteRequest(id)))
    expect(rowsOf(id)).toEqual([0, 0, 0, 0, 0])

    expect(await alignSignatureEvidenceGuardClock(db as never, dialect, undefined)).toBe(true)
    expect(definition()).not.toContain(GUARD_PINNED_MARKER)
    expect(await alignSignatureEvidenceGuardClock(db as never, dialect, undefined)).toBe(false)
    const later = '1b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b05'
    await seedRequest(later, { keepUntilMs: Date.now() + 30 * DAY })
    await expect(
      run(SignatureEvidenceRepository.use((repo) => repo.deleteRequest(later)))
    ).rejects.toThrow()
  })
})

describe('a record going for good', () => {
  test('takes the evidence of the signatures captured on it, never a flow request', async () => {
    const capture = '1b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b06'
    const flow = '1b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b07'
    await seedRequest(capture, { flow: 'field:client_signature', recordId: 'shared' })
    await seedRequest(flow, { recordId: 'shared' })

    const marks = await run(
      SignatureEvidenceRepository.use((repo) =>
        repo.deleteRecordCaptures({ tableName: 'contracts', recordId: 'shared' })
      )
    )

    expect(marks).toEqual([`signature-evidence/${capture}.png`])
    expect(rowsOf(capture)).toEqual([0, 0, 0, 0, 0])
    expect(rowsOf(flow)).toEqual([1, 1, 1, 1, 1])
  })
})

describe("an account's signatures", () => {
  test('are read with what she signed, how, and her contact in clear', async () => {
    const id = '1b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b08'
    await seedRequest(id, { userId: 'u-ada', email: 'ada@example.com' })
    await seedRequest('1b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b09', { email: 'grace@example.com' })

    const rows = await run(
      SignatureEvidenceRepository.use((repo) => repo.readAccountSignatures('u-ada'))
    )

    expect(rows).toEqual([
      expect.objectContaining({
        ...{ requestId: id, flowName: 'contract', signerName: 'employee', method: 'typed' },
        statements: { employee: 'I accept.' },
        contact: { name: 'Ada Lovelace', email: 'ada@example.com', phone: undefined },
      }),
    ])
  })
})

describe('erasing a signer', () => {
  test('two erasures racing record one event, and clear her account link', async () => {
    const id = '1b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b0a'
    await seedRequest(id, { userId: 'u-ada' })
    const erase = () =>
      run(eraseSignatureSigner({ appId: 'erasure-test', requestId: id, signer: 'employee' }))

    const [first, second] = await Promise.all([erase(), erase()])

    expect(first.seq).toBe(second.seq)
    expect(await typesOf(id)).toEqual(['signed:employee', 'erased:employee'])
    expect(
      sqlite.query('SELECT user_id FROM system_signature_signers WHERE id = ?').get(`s-${id}`)
    ).toEqual({ user_id: null })
  })

  test('removes the mark of a signature captured on a record', async () => {
    const id = '1b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b0b'
    await seedRequest(id, { flow: 'field:employee_signature' })
    const storage = recordingStorage()

    await run(
      eraseSignatureSigner({ appId: 'erasure-test', requestId: id, signer: 'employee' }),
      storage.layer
    )

    expect(storage.deleted).toEqual([`signature-evidence/${id}.png`])
  })

  test('an account erasure after an erasure on request appends no second event', async () => {
    const id = '1b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b0c'
    await seedRequest(id, { userId: 'u-ada' })
    sqlite.run(
      `INSERT INTO system_signature_subjects (id, request_id, signer_id, name, email, salts, created_at)
       VALUES ('p2', ?, ?, 'Ada', 'ada@example.com', '{}', 0)`,
      [id, `s-${id}`]
    )
    await appendChainEventOn(db as never, dialect, {
      requestId: id,
      body: { type: 'erased', at: '2026-11-03T11:00:00.000Z', signer: 'employee', data: {} },
      nowMs: 0,
    })

    await withPromiseTransaction(
      db,
      (tx) => eraseSignatureSubjectsOf({ tx, dialect }, 'u-ada'),
      (cause) => cause
    ).pipe(Effect.runPromise)

    expect(await typesOf(id)).toEqual(['signed:employee', 'erased:employee'])
    expect(rowsOf(id)[3]).toBe(0)
  })
})

describe('linking a signer to her account', () => {
  test('links an unlinked signer once, and keeps a link already made', async () => {
    const id = '1b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b0d'
    await seedRequest(id)
    const link = (userId: string) =>
      run(
        SignatureEvidenceRepository.use((repo) =>
          repo.linkSignerAccount({ requestId: id, signerName: 'employee', userId })
        )
      )
    sqlite.run(
      `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
       VALUES ('u-other', 'Other', 'other@example.com', 0, 0, 0)`
    )

    await link('u-ada')
    await link('u-other')

    expect(
      sqlite.query('SELECT user_id FROM system_signature_signers WHERE id = ?').get(`s-${id}`)
    ).toEqual({ user_id: 'u-ada' })
  })
})
