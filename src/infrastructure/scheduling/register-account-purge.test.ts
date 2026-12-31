/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database as SqliteFile } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import {
  OrganizationMemberDatabaseError,
  OrganizationMemberRepository,
} from '@/application/ports/repositories/auth/organization-member-repository'
import { TableSource } from '@/application/ports/repositories/tables/table-source'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { rowsElsewhereStep } from '@/application/use-cases/auth/erase-rows-elsewhere'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { registerAccountPurgeScheduler } from './register-account-purge'

/** An app reading its customers in an outside database, where her address finds her row. */
const app = {
  name: 'office',
  auth: { strategies: [{ type: 'emailAndPassword' }], organizations: {} },
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'customer_id', type: 'integer' },
        { id: 2, name: 'email', type: 'email' },
      ],
      primaryKey: { type: 'column', field: 'customer_id' },
      source: {
        connection: 'ops-db',
        table: 'crm.customers',
        personalData: { userField: 'email', erasure: 'delete' },
      },
    },
  ],
} as never

/** What the app's own database answers when it cannot be read. */
const refused = { cause: new Error('connection refused') }

/** The sweep the registrar arms on the scheduler, run by hand; `unread` cannot be read for Nadia. */
const armedSweep = async (outsideReads: string[], unread?: 'administrators' | 'owners') => {
  const armed: (() => Effect.Effect<void, unknown>)[] = []
  const layer = Layer.mergeAll(
    Layer.succeed(Database, { client: getDb(), dialect: dialectOf('sqlite') }),
    Layer.succeed(CronScheduler, {
      schedule: (_cron: string, callback: () => Effect.Effect<void, unknown>) =>
        Effect.sync(() => {
          armed.push(callback)
          return 'job'
        }),
      runOnce: () => Effect.void,
    } as never),
    Layer.succeed(TableSource, {
      // Whose rows were looked for: the address the authorised query holds.
      list: (query: unknown) =>
        Effect.sync(() => {
          outsideReads.push(/\w+@example\.com/.exec(JSON.stringify(query))?.[0] ?? 'nobody')
          return { rows: [], total: 0 }
        }),
    } as never),
    Layer.succeed(AuthRepository, {
      getUserRole: (userId: string) => Effect.succeed(userId === 'nadia' ? 'admin' : 'member'),
      findUserBanState: () => Effect.succeed({ banned: false, banReason: null }),
      countActiveAdmins: () =>
        unread === 'administrators'
          ? Effect.fail(new AuthDatabaseError(refused))
          : Effect.succeed(unread === 'owners' ? 2 : 1),
      findUserEmailById: (userId: string) => Effect.succeed(`${userId}@example.com`),
      findConfirmedEmailById: (userId: string) => Effect.succeed(`${userId}@example.com`),
    } as never),
    Layer.succeed(OrganizationMemberRepository, {
      soleOwnerships: (userId: string) =>
        unread === 'owners' && userId === 'nadia'
          ? Effect.fail(new OrganizationMemberDatabaseError(refused))
          : Effect.succeed([]),
    } as never)
  )
  await Effect.runPromise(
    Effect.flatMap(rowsElsewhereStep(app), (step) => registerAccountPurgeScheduler(app, step)).pipe(
      Effect.provide(layer)
    )
  )
  return armed[0]?.() ?? Effect.die('nothing was armed')
}

describe('registerAccountPurgeScheduler', () => {
  let priorDatabaseUrl: string | undefined
  let tempDir: string
  let dbPath: string

  beforeAll(async () => {
    priorDatabaseUrl = process.env['DATABASE_URL']
    tempDir = mkdtempSync(join(tmpdir(), 'sovrium-register-account-purge-'))
    dbPath = join(tempDir, 'sweep.db')
    process.env['DATABASE_URL'] = `file:${dbPath}`
    resetDbCache()
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
  })

  afterAll(() => {
    const client = (getDb() as unknown as { readonly $client?: { readonly close?: () => unknown } })
      .$client
    client?.close?.()
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
    resetDbCache()
    rmSync(tempDir, { recursive: true, force: true })
  })

  test('the hourly sweep asks whether a due account may go before it reads an outside row', async () => {
    // GIVEN: the last administrator, whose erasure is due
    const file = new SqliteFile(dbPath)
    file
      .query(
        `INSERT INTO auth_user (id, name, email, email_verified, role, created_at, updated_at, "scheduledErasureAt")
         VALUES ('nadia', 'Nadia', 'nadia@example.com', 1, 'admin', ?, ?, ?)`
      )
      .run(Date.now(), Date.now(), Date.now() - 1000)

    // WHEN: the sweep armed on the scheduler runs
    const outsideReads: string[] = []
    await Effect.runPromise(await armedSweep(outsideReads))

    // THEN: the outside database is not asked, her account is there, and the reason is recorded
    expect(outsideReads).toEqual([])
    expect(file.query('SELECT id FROM auth_user').all()).toEqual([{ id: 'nadia' }])
    const entries = file
      .query<{ metadata: string }, []>(
        "SELECT metadata FROM system_audit_log WHERE action = 'account.deletion.deferred'"
      )
      .all()
    file.close()
    expect(entries.map(({ metadata }) => JSON.parse(metadata))).toEqual([{ reason: 'last-admin' }])
  })

  for (const unread of ['administrators', 'owners'] as const) {
    test(`the hourly sweep keeps the account when the ${unread} cannot be read, and erases the next one due`, async () => {
      // GIVEN: Nadia, for whom the app cannot read whether she may go, and Paul, due after her
      const file = new SqliteFile(dbPath)
      const now = Date.now()
      file
        .query('UPDATE auth_user SET "scheduledErasureAt" = ? WHERE id = \'nadia\'')
        .run(now - 2000)
      file
        .query(
          `INSERT INTO auth_user (id, name, email, email_verified, role, created_at, updated_at, "scheduledErasureAt")
           VALUES ('paul', 'Paul', 'paul@example.com', 1, 'member', ?, ?, ?)`
        )
        .run(now, now, now - 1000)

      // WHEN: the sweep armed on the scheduler runs
      const outsideReads: string[] = []
      await Effect.runPromise(await armedSweep(outsideReads, unread))

      // THEN: outside, only Paul's rows were looked for; Nadia is still there, still due
      expect(outsideReads).toEqual(['paul@example.com'])
      const kept = file
        .query('SELECT id FROM auth_user WHERE "scheduledErasureAt" IS NOT NULL')
        .all()
      expect(kept).toEqual([{ id: 'nadia' }])
      // AND: no entry says that her erasure waits for an outside database
      const entries = file
        .query(
          "SELECT action FROM system_audit_log WHERE action IN ('account.erasure_deferred', 'account.erasure_overdue')"
        )
        .all()
      file.close()
      expect(entries).toEqual([])
    })
  }
})
