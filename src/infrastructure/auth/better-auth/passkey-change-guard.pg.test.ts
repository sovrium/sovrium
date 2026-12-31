/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { runWithRequestState } from '@better-auth/core/context'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { resetDbCache } from '@/infrastructure/database/drizzle/db'
import { unownedDatabase } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { makeAuthHookPolicies } from '@/infrastructure/server/auth-hook-policies'
import { createAuthInstance } from './auth'
import { applyPasskeyChangeGuard } from './passkey-change-guard'
import type { AuthMiddlewareCtx } from './hook-context'
import type { Auth } from '@/domain/models/app/auth'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

/**
 * Several first registrations of one administrator ending at the same instant,
 * on a real PostgreSQL, where each write has its own connection. The rest of the
 * guard is pinned on SQLite (`passkey-change-guard.sqlite.test.ts`). Runs with
 * `RUN_PG_MIGRATION_TESTS=1`.
 */

const dockerReachable = postgresContainerGate(
  'passkey-change-guard.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const HOLDING = {
  allowSignUp: true,
  strategies: [{ type: 'emailAndPassword' }],
  passkeys: { requireForAdmin: true },
} as unknown as Auth

const instance = () => {
  const database = unownedDatabase()
  return createAuthInstance(HOLDING, { policies: makeAuthHookPolicies(database), database })
}

const restore = (name: string, value: string | undefined): void => {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

describe.skipIf(!dockerReachable)('the first passkey of an administrator, on PostgreSQL', () => {
  const saved = { databaseUrl: process.env['DATABASE_URL'], secret: process.env['AUTH_SECRET'] }
  let container: StartedPostgreSqlContainer
  let userId: string

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    process.env['DATABASE_URL'] = url
    process.env['AUTH_SECRET'] = randomBytes(32).toString('hex')
    resetDbCache()
    const auth = instance()
    const { user } = await auth.api.signUpEmail({
      body: { email: 'ops@example.com', password: randomBytes(16).toString('hex'), name: 'Ops' },
    })
    const { adapter } = await auth.$context
    await adapter.update({
      model: 'user',
      where: [{ field: 'id', value: user.id }],
      update: { role: 'admin' },
    })
    userId = user.id
  }, 180_000)

  afterAll(async () => {
    restore('DATABASE_URL', saved.databaseUrl)
    restore('AUTH_SECRET', saved.secret)
    resetDbCache()
    await container?.stop()
  })

  test('of registrations ending together, one is stored and the others are refused', async () => {
    const devices = ['laptop', 'phone', 'tablet', 'watch', 'key']
    const allPassed = Promise.withResolvers<void>()
    const passed: string[] = []

    const register = async (device: string) => {
      const context = await instance().$context
      const session = { user: { id: userId }, session: {} }
      const ctx = { path: '/passkey/verify-registration', context: { ...context, session } }
      return runWithRequestState(new WeakMap(), async () => {
        await applyPasskeyChangeGuard(ctx as never as AuthMiddlewareCtx, { auth: HOLDING })
        // Each has passed the guard, holding none, before any is written.
        passed.push(device)
        if (passed.length === devices.length) allPassed.resolve()
        await allPassed.promise
        return context.adapter.create({
          model: 'passkey',
          data: {
            ...{ name: device, publicKey: 'key', userId, credentialID: device, counter: 0 },
            ...{ deviceType: 'singleDevice', backedUp: false, createdAt: new Date() },
          },
        })
      })
    }

    const ended = await Promise.allSettled(devices.map(register))
    expect(ended.filter((each) => each.status === 'fulfilled')).toHaveLength(1)
    const refused = ended.flatMap((each) => (each.status === 'rejected' ? [each.reason] : []))
    expect(refused).toHaveLength(devices.length - 1)
    for (const reason of refused) {
      expect(reason).toMatchObject({
        body: { code: 'PASSKEY_SESSION_REQUIRED' },
        statusCode: 403,
      })
    }
    const { adapter } = await instance().$context
    expect(
      await adapter.findMany({ model: 'passkey', where: [{ field: 'userId', value: userId }] })
    ).toHaveLength(1)
  })
})
