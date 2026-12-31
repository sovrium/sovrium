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
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { Effect, Exit, Layer } from 'effect'
import { AutomationPauseRepository } from '@/application/ports/repositories/automations/automation-pause-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { loadPausedAutomationNames } from '@/application/use-cases/automations/paused-automation-names'
import { settleSignatureWrites } from '@/application/use-cases/tables/signature-write-once-check'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { refuseSharedDbInTransactionBody } from '@/infrastructure/database/drizzle/transaction-body-guard'
import { AutomationPauseRepositoryLive } from '@/infrastructure/database/repositories/automations/automation-pause-repository-live'
import { SignatureRequestRepositoryLive } from '@/infrastructure/database/repositories/signatures/signature-request-repository-live'
import { RecordWriteUnitLive } from './record-write-unit-repository-live'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * The reads an edit's save makes inside the one transaction it is written in
 * (the paused automations, a signing request holding the record's document)
 * run on that transaction's handle. Pinned on a real SQLite file migrated by
 * the real migrations, behind a shared client that refuses a transaction body
 * exactly as the server's own does: a read that slipped off the handle would
 * be refused there, and on the server would wait for its own transaction.
 */

const dialect = dialectOf('sqlite')
const dir = mkdtempSync(join(tmpdir(), 'sovrium-unit-reads-'))
let sqlite: BunSqlite
let shared: DatabaseService

beforeAll(async () => {
  const path = join(dir, 'app.db')
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  sqlite = new BunSqlite(path)
  sqlite.exec('PRAGMA foreign_keys = ON')
  const client = makeSerializedSqliteClient(sqlite, { logQuery: () => undefined })
  // The server's shared client: refuses a transaction body at the first property read.
  const guarded = new Proxy({} as PortableDb, {
    get: (_target, prop) => {
      refuseSharedDbInTransactionBody(() => true)
      return Reflect.get(client, prop)
    },
  })
  shared = { client: guarded, dialect }
})

afterAll(() => {
  sqlite?.close()
  rmSync(dir, { recursive: true, force: true })
})

/** The runtime's repositories over the shared client, and the unit over the same database. */
const services = () =>
  Layer.mergeAll(
    RecordWriteUnitLive,
    AutomationPauseRepositoryLive,
    SignatureRequestRepositoryLive
  ).pipe(Layer.provide(Layer.succeed(Database, shared)))

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    RecordWriteUnit | AutomationPauseRepository | SignatureRequestRepository | OrganizationBoundary
  >
) => Effect.runPromiseExit(effect.pipe(withinReach(NEUTRAL_REACH), Effect.provide(services())))

const inUnit = <A, E>(
  body: Effect.Effect<
    A,
    E,
    AutomationPauseRepository | SignatureRequestRepository | OrganizationBoundary
  >
) =>
  Effect.flatMap(RecordWriteUnit, (unit) =>
    unit.inOneTransaction(undefined, withinReach(NEUTRAL_REACH)(body))
  )

const RECORD_ID = '7'

/** A flow on `contracts` whose document is `contract_file`. */
const app = {
  name: 'unit-reads',
  tables: [
    {
      id: 1,
      name: 'contracts',
      fields: [{ id: 2, name: 'contract_file', type: 'single-attachment' }],
    },
  ],
  signatures: [
    {
      name: 'employment_contract',
      table: 'contracts',
      document: { field: 'contract_file' },
      signers: [{ field: 'employee_signature' }],
      output: { signedFile: 'signed_file', proofFile: 'proof_file' },
    },
  ],
} as unknown as App

/** An edit replacing the record's document, as an edit link's save hands it to the check. */
const documentEdit = settleSignatureWrites({
  app,
  tableName: 'contracts',
  writes: [
    {
      fields: { contract_file: 'replaced.pdf' },
      held: Effect.succeed({ id: RECORD_ID, contract_file: 'contract.pdf' }),
    },
  ],
})

/** Every line written to stderr while `run` runs. */
const stderrDuring = async <A>(work: () => Promise<A>) => {
  const lines: string[] = []
  const spy = spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
    lines.push(String(chunk))
    return true
  })
  try {
    return { result: await work(), lines }
  } finally {
    spy.mockRestore()
  }
}

describe('the reads of a save made as one transaction', () => {
  test('the paused automations are read on the transaction, with no error logged', async () => {
    const paused = await run(
      Effect.flatMap(AutomationPauseRepository, (pauses) =>
        pauses.pause({ automationName: 'notify-team' })
      )
    )
    expect(Exit.isSuccess(paused)).toBe(true)
    const { result, lines } = await stderrDuring(() => run(inUnit(loadPausedAutomationNames)))
    expect(Exit.isSuccess(result) ? [...result.value] : result).toEqual(['notify-team'])
    expect(lines.join('')).not.toContain('operational pauses')
  })

  test('a document held by an open signing request is refused on the transaction', async () => {
    const now = Date.now()
    const opened = await run(
      Effect.flatMap(SignatureRequestRepository, (requests) =>
        requests.open({
          ...{ requestId: '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b90', flowName: 'employment_contract' },
          ...{ tableName: 'contracts', recordId: RECORD_ID, order: 'sequential' },
          ...{ statements: { en: 'I accept.' }, documentKey: 'contract.pdf' },
          ...{ documentHash: 'a'.repeat(64), nowMs: now, expiresAtMs: now + 86_400_000 },
          identityKind: 'email-otp',
          signers: [
            {
              ...{ name: 'employee', position: 0, field: 'employee_signature' },
              ...{ email: 'ada@example.com', displayName: 'Ada Lovelace' },
            },
          ],
          invited: [0],
          sentEvent: { type: 'sent', at: new Date(now).toISOString(), data: {} },
        })
      )
    )
    expect(Exit.isSuccess(opened)).toBe(true)
    const refused = await run(inUnit(documentEdit))
    expect(Exit.isFailure(refused)).toBe(true)
    const answer = JSON.stringify(refused)
    expect(answer).toContain('The document of an open signing request cannot change')
    expect(answer).not.toContain('shared database client')
  })

  test('a document no open request holds is written as sent', async () => {
    const other = settleSignatureWrites({
      app,
      tableName: 'contracts',
      writes: [
        {
          fields: { contract_file: 'replaced.pdf' },
          held: Effect.succeed({ id: '8', contract_file: 'contract.pdf' }),
        },
      ],
    })
    const settled = await run(inUnit(other))
    expect(Exit.isSuccess(settled) ? settled.value : settled).toEqual([
      { contract_file: 'replaced.pdf' },
    ])
  })
})
