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
import { withinReach } from '@/application/ports/services/organization-boundary'
import { SignatureEvidenceRecorder } from '@/application/ports/services/signature-evidence-recorder'
import { StorageService } from '@/application/ports/services/storage-service'
import { WriteGenerations } from '@/application/ports/services/write-context'
import { eraseSignatureSigner } from '@/application/use-cases/signatures/erase-signature-signer'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  parseCanonicalEvent,
  verifyChainEvents,
} from '@/domain/models/app/signatures/signature-evidence-chain-service'
import {
  RESYNC_EVERY_READER,
  RESYNC_ROWS_KEY,
} from '@/domain/models/app/tables/realtime-row-scope-service'
import { addChannelListener } from '@/infrastructure/realtime/channel-manager'
import { installRealtimeHub } from '@/infrastructure/realtime/current-realtime-hub'
import { makeRealtimeHubState } from '@/infrastructure/realtime/realtime-hub-live'
import { tableChannel } from '@/infrastructure/realtime/record-change-publisher'
import { WriteGenerationsLive } from '@/infrastructure/server/cache/write-generations'
import { deleteCatalogRows } from './account-purge-objects'
import { eraseSignatureSubjectsOf } from './account-purge-signatures'
import { Database, dialectOf } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'
import { SignatureEvidenceRepositoryLive } from './repositories/signatures/signature-evidence-repository-live'
import {
  endRequestOn,
  readChainOn,
  recordPendingSignatureEvidence,
  SignatureEvidenceScope,
} from './signature-evidence-queries'
import { SignatureEvidenceRecorderLive } from './signature-evidence-recorder-live'
import { withPromiseTransaction } from './transaction'
import type { PortableDb } from './drizzle/db'
import type { CapturedSignatureEvidence } from '@/application/ports/services/signature-evidence-recorder'

/**
 * The evidence chain on a real SQLite database, migrated by the real
 * migrations (and so guarded by their triggers): a capture's evidence written
 * in its write's transaction, appends racing, an erasure, the end of a
 * request, and the account erasure that keeps evidence files.
 */

const dialect = dialectOf('sqlite')
const dir = mkdtempSync(join(tmpdir(), 'sovrium-signature-chain-'))
let sqlite: BunSqlite
let db: PortableDb

beforeAll(async () => {
  const path = join(dir, 'chain.db')
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  sqlite = new BunSqlite(path)
  sqlite.exec('PRAGMA foreign_keys = ON')
  db = drizzle({ client: sqlite }) as unknown as PortableDb
  sqlite.run('CREATE TABLE contracts (id INTEGER PRIMARY KEY, employee_signature TEXT)')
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

const services = () =>
  Layer.mergeAll(SignatureEvidenceRecorderLive, SignatureEvidenceRepositoryLive, noStorage).pipe(
    Layer.provide(Layer.succeed(Database, { client: db, dialect }))
  )

const captured = (
  evidenceId: string,
  userId?: string,
  recordId = '1'
): CapturedSignatureEvidence & { readonly recordId: string } => ({
  ...{ tableName: 'contracts', recordId, field: 'employee_signature' },
  value: {
    ...{ version: 2, evidenceId, image: `signature-evidence/${evidenceId}.png` },
    ...{ signerName: 'Ada Lovelace', signedAt: '2026-11-03T10:00:00.000Z' },
    ...{ statement: 'I accept the contract.', method: 'drawn' },
    identity: userId === undefined ? { kind: 'account' } : { kind: 'account', userId },
  },
  markSha256: 'b'.repeat(64),
  subject: { email: 'ada@example.com', ipAddress: '203.0.113.7', userAgent: 'Firefox' },
})

/** A record write that stores the cell and hands the transaction `changes`. */
const storingWrite = (recordId: string, cell: string, event: 'insert' | 'update' = 'update') =>
  Effect.gen(function* () {
    const pending = yield* SignatureEvidenceScope
    yield* withPromiseTransaction(
      db,
      async (tx) => {
        sqlite.run('INSERT OR REPLACE INTO contracts (id, employee_signature) VALUES (?, ?)', [
          Number(recordId),
          cell,
        ])
        await recordPendingSignatureEvidence(tx, dialect, pending, [
          { tableName: 'contracts', event, recordId },
        ])
      },
      (cause) => cause
    )
    return 'stored'
  })

const capture = (evidence: CapturedSignatureEvidence & { readonly recordId: string }) =>
  Effect.runPromise(
    SignatureEvidenceRecorder.use((recorder) =>
      recorder.recordWith(evidence, storingWrite(evidence.recordId, JSON.stringify(evidence.value)))
    ).pipe(withinReach(NEUTRAL_REACH), Effect.provide(services()))
  )

const chainOf = async (requestId: string) =>
  (await readChainOn(db as never, dialect, requestId)).map((row) => ({
    ...(parseCanonicalEvent(row.canonicalBytes) as NonNullable<
      ReturnType<typeof parseCanonicalEvent>
    >),
    hash: row.hash,
    bytes: new TextDecoder().decode(row.canonicalBytes),
  }))

const eraseOnce = (requestId: string, signer: string) =>
  Effect.runPromise(
    eraseSignatureSigner({ appId: 'erasure-test', requestId, signer }).pipe(
      withinReach(NEUTRAL_REACH),
      Effect.provide(services())
    )
  )

const ID_A = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5a'
const ID_B = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5b'
const ID_C = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5c'

describe('the evidence of a capture on a record', () => {
  test('is written in the write transaction: a request, a signer, a subject and a verifying chain', async () => {
    expect(await capture(captured(ID_A))).toBe('stored')
    const chain = await chainOf(ID_A)
    expect(chain.map((event) => event.type)).toEqual(['signed', 'completed'])
    expect(verifyChainEvents(ID_A, chain)).toEqual({ valid: true })
    expect(chain.map((event) => event.bytes).join()).not.toContain('ada@example.com')
    expect(chain.map((event) => event.bytes).join()).not.toContain('203.0.113.7')
    const subject = sqlite
      .query('SELECT email, ip_address FROM system_signature_subjects WHERE request_id = ?')
      .get(ID_A)
    expect(subject).toEqual({ email: 'ada@example.com', ip_address: '203.0.113.7' })
  })

  test('fails, and records nothing, when the write updated another record', async () => {
    const outcome = Effect.runPromise(
      SignatureEvidenceRecorder.use((recorder) =>
        recorder.recordWith(captured(ID_B), storingWrite('2', '{}'))
      ).pipe(withinReach(NEUTRAL_REACH), Effect.provide(services()))
    )
    // The write updated record 2; the capture was of record 1.
    await expect(outcome).rejects.toThrow(/without updating its record/)
    expect(await chainOf(ID_B)).toEqual([])
  })
})

describe('the evidence of a capture on the record a write creates', () => {
  const ID_D = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b6d'

  test('names no record, and is written for the row the write inserts', async () => {
    const { recordId: _unknown, ...evidence } = captured(ID_D)
    const stored = await Effect.runPromise(
      SignatureEvidenceRecorder.use((recorder) =>
        recorder.recordWith(evidence, storingWrite('14', '{}', 'insert'))
      ).pipe(withinReach(NEUTRAL_REACH), Effect.provide(services()))
    )
    expect(stored).toBe('stored')
    expect(
      sqlite.query('SELECT record_id FROM system_signature_requests WHERE id = ?').get(ID_D)
    ).toEqual({ record_id: '14' })
    expect((await chainOf(ID_D)).map((event) => event.type)).toEqual(['signed', 'completed'])
  })

  test('fails, and records nothing, when the write only updated a record', async () => {
    const { recordId: _unknown, ...evidence } = captured('0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b6e')
    const outcome = Effect.runPromise(
      SignatureEvidenceRecorder.use((recorder) =>
        recorder.recordWith(evidence, storingWrite('15', '{}'))
      ).pipe(withinReach(NEUTRAL_REACH), Effect.provide(services()))
    )
    await expect(outcome).rejects.toThrow(/without updating its record/)
  })
})

describe('the chain under concurrent appends', () => {
  test('five racing appends land as five numbered events, and the chain verifies', async () => {
    await Effect.runPromise(
      Effect.forEach(
        [1, 2, 3, 4, 5],
        (n) =>
          SignatureEvidenceRepository.use((repo) =>
            repo.appendEvent(ID_A, {
              type: 'delivered',
              at: '2026-11-03T10:00:00.000Z',
              data: { n },
            })
          ),
        { concurrency: 'unbounded' }
      ).pipe(withinReach(NEUTRAL_REACH), Effect.provide(services()))
    )
    const chain = await chainOf(ID_A)
    expect(chain.map((event) => event.seq)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(verifyChainEvents(ID_A, chain)).toEqual({ valid: true })
  })
})

describe('erasing a signer', () => {
  test('redacts her cell, deletes her subject, appends one erased event, and the chain verifies', async () => {
    await capture(captured(ID_C, undefined, '3'))
    const erase = () =>
      Effect.runPromise(
        eraseSignatureSigner({ appId: 'erasure-test', requestId: ID_C, signer: 'signer' }).pipe(
          withinReach(NEUTRAL_REACH),
          Effect.provide(services())
        )
      )
    await erase()
    await erase()
    const cell = sqlite
      .query('SELECT employee_signature AS cell FROM contracts WHERE id = 3')
      .get() as {
      cell: string
    }
    expect(cell.cell).not.toContain('Ada Lovelace')
    expect(cell.cell).toContain('I accept the contract.')
    expect(
      sqlite
        .query('SELECT COUNT(*) AS n FROM system_signature_subjects WHERE request_id = ?')
        .get(ID_C)
    ).toEqual({ n: 0 })
    const chain = await chainOf(ID_C)
    expect(chain.filter((event) => event.type === 'erased')).toHaveLength(1)
    expect(verifyChainEvents(ID_C, chain)).toEqual({ valid: true })
  })

  test("tells the record's table once, after the commit, by a notice naming no one", async () => {
    const appId = 'signer-erasure-notice'
    const requestId = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b7a'
    await capture(captured(requestId, undefined, '7'))
    const generation = () =>
      Effect.runSync(
        WriteGenerations.use((generations) => generations.current(appId, 'contracts')).pipe(
          Effect.provide(WriteGenerationsLive)
        )
      )
    const uninstall = installRealtimeHub(makeRealtimeHubState())
    const events: Readonly<Record<string, unknown>>[] = []
    const stop = addChannelListener(tableChannel(appId, 'contracts'), (event) => {
      events.push(event)
    })
    const erase = () =>
      Effect.runPromise(
        eraseSignatureSigner({ appId, requestId, signer: 'signer' }).pipe(
          withinReach(NEUTRAL_REACH),
          Effect.provide(services())
        )
      )
    const before = generation()
    try {
      await erase()
      const moved = generation()
      expect(moved).toBeGreaterThan(before)
      expect(events).toHaveLength(1)
      const [notice] = events
      expect(Object.keys(notice ?? {}).toSorted()).toEqual([
        'reason',
        'rows',
        'table',
        'timestamp',
        'type',
      ])
      expect(notice).toMatchObject({
        type: 'resync',
        table: 'contracts',
        [RESYNC_ROWS_KEY]: RESYNC_EVERY_READER,
      })
      const { timestamp: _timestamp, ...told } = notice ?? {}
      const sent = JSON.stringify(told)
      // Neither the record, nor the request, nor anything of the signer.
      ;['"7"', requestId, 'Ada', 'ada@example.com', '203.0.113.7', 'signer'].forEach((trace) =>
        expect(sent).not.toContain(trace)
      )
      // A second erasure of the same signer writes nothing, and tells nothing.
      await erase()
      expect(generation()).toBe(moved)
      expect(events).toHaveLength(1)
    } finally {
      stop()
      uninstall()
    }
  })

  test('an unknown request or signer is not found', async () => {
    await expect(eraseOnce('0b8e3f0c-1d2e-4f5a-8b9c-000000000000', 'signer')).rejects.toThrow(
      /not found/
    )
    await expect(eraseOnce(ID_C, 'manager')).rejects.toThrow(/not found/)
  })
})

describe('an account erasure', () => {
  test('erases her as a signer, keeps request evidence, and lets a record mark go', async () => {
    const id = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5d'
    sqlite.run(
      `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
       VALUES ('u-ada', 'Ada', 'ada@example.com', 0, 0, 0)`
    )
    await capture(captured(id, 'u-ada', '4'))
    sqlite.run(
      `INSERT INTO system_file_storage_metadata
         (id, key, filename, mime_type, size, storage_provider, uploaded_by_id, created_at)
       VALUES ('f1', 'signature-evidence/requests/${id}/mark-0.png', 'm.png', 'image/png', 1, 'local', 'u-ada', 0),
              ('f2', 'notes/ada.txt', 'ada.txt', 'text/plain', 1, 'local', 'u-ada', 0),
              ('f3', 'signature-evidence/${id}.png', 'm.png', 'image/png', 1, 'local', 'u-ada', 0)`
    )
    const deleted = await withPromiseTransaction(
      db,
      async (tx) => {
        await eraseSignatureSubjectsOf({ tx, dialect }, 'u-ada')
        return deleteCatalogRows(tx, 'u-ada')
      },
      (cause) => cause
    ).pipe(Effect.runPromise)
    expect([...deleted].sort()).toEqual(['notes/ada.txt', `signature-evidence/${id}.png`])
    expect(
      sqlite.query('SELECT key FROM system_file_storage_metadata WHERE id = ?').get('f1')
    ).toEqual({ key: `signature-evidence/requests/${id}/mark-0.png` })
    const chain = await chainOf(id)
    expect(chain.at(-1)?.type).toBe('erased')
    expect(chain.at(-1)?.data).toEqual({ reason: 'account-erasure' })
    expect(verifyChainEvents(id, chain)).toEqual({ valid: true })
  })
})

describe('ending a request', () => {
  test('sets keep_until once, after which neither status nor date moves', async () => {
    const id = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5e'
    sqlite.run(
      `INSERT INTO system_signature_requests (id, flow_name, table_name, record_id, status, signing_order, statements, created_at)
       VALUES (?, 'contract', 'contracts', '9', 'signing', 'sequential', '{}', 0)`,
      [id]
    )
    await endRequestOn(db as never, dialect, {
      ...{ requestId: id, status: 'declined' },
      ...{ endedAtMs: 1000, keepUntilMs: 5000 },
    })
    await endRequestOn(db as never, dialect, {
      ...{ requestId: id, status: 'expired' },
      ...{ endedAtMs: 2000, keepUntilMs: 9000 },
    })
    expect(
      sqlite
        .query(
          'SELECT status, keep_until, completed_at FROM system_signature_requests WHERE id = ?'
        )
        .get(id)
    ).toEqual({ status: 'declined', keep_until: 5000, completed_at: null })
  })
})
