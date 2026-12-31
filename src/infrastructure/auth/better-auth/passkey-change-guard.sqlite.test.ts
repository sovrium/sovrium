/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runWithRequestState } from '@better-auth/core/context'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { resetDbCache } from '@/infrastructure/database/drizzle/db'
import { unownedDatabase } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { makeAuthHookPolicies } from '@/infrastructure/server/auth-hook-policies'
import { createAuthInstance } from './auth'
import { applyPasskeyChangeGuard, firstPasskeyId } from './passkey-change-guard'
import type { AuthMiddlewareCtx } from './hook-context'
import type { Auth } from '@/domain/models/app/auth'

/**
 * Who may add or remove a passkey, against a real SQLite database. Registrations
 * ending together are pinned on PostgreSQL too (`passkey-change-guard.pg.test.ts`).
 */

const saved = { databaseUrl: process.env.DATABASE_URL, secret: process.env.AUTH_SECRET }
const dir = mkdtempSync(join(tmpdir(), 'sovrium-passkey-change-'))
const dbPath = join(dir, 'passkeys.db')

const configOf = (passkeys: Auth['passkeys']): Auth =>
  ({ allowSignUp: true, strategies: [{ type: 'emailAndPassword' }], passkeys }) as Auth
const HOLDING = configOf({ requireForAdmin: true })

const instanceOf = (authConfig: Auth) => {
  const database = unownedDatabase()
  return createAuthInstance(authConfig, { policies: makeAuthHookPolicies(database), database })
}

const accounts = { admin: '', member: '' }

beforeAll(async () => {
  process.env.DATABASE_URL = `file:${dbPath}`
  process.env.AUTH_SECRET = randomBytes(32).toString('hex')
  resetDbCache()
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
  const auth = instanceOf(HOLDING)
  const { adapter } = await auth.$context
  const accountOf = async (role: string): Promise<string> => {
    const password = randomBytes(16).toString('hex')
    const { user } = await auth.api.signUpEmail({
      body: { email: `${role}@example.com`, password, name: role },
    })
    await adapter.update({
      model: 'user',
      where: [{ field: 'id', value: user.id }],
      update: { role },
    })
    return user.id
  }
  accounts.admin = await accountOf('admin')
  accounts.member = await accountOf('member')
})

beforeEach(async () => {
  const { adapter } = await instanceOf(HOLDING).$context
  await adapter.deleteMany({ model: 'passkey', where: [] })
})

afterAll(() => {
  if (saved.databaseUrl === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = saved.databaseUrl
  if (saved.secret === undefined) delete process.env.AUTH_SECRET
  else process.env.AUTH_SECRET = saved.secret
  rmSync(dir, { recursive: true, force: true })
  resetDbCache()
})

interface Caller {
  readonly userId: string
  readonly signInMethod?: string
}

const STORE = '/passkey/verify-registration'
const EVERY_CHANGE = ['/passkey/generate-register-options', STORE, '/passkey/delete-passkey']

/** One request of `caller` to `path`: the guard, then `then` over the instance's own adapter. */
const requestOf = async <A>(
  authConfig: Auth,
  caller: Caller,
  path: string,
  then: (context: Awaited<ReturnType<typeof instanceOf>['$context']>) => Promise<A>
): Promise<A> => {
  const context = await instanceOf(authConfig).$context
  const session = { user: { id: caller.userId }, session: { signInMethod: caller.signInMethod } }
  const ctx = { path, context: { ...context, session } } as never as AuthMiddlewareCtx
  return runWithRequestState(new WeakMap(), async () => {
    await applyPasskeyChangeGuard(ctx, { auth: authConfig })
    return then(context)
  })
}

/** Resolves for everyone once `count` have arrived. */
const meetingOf = (count: number) => {
  const met = Promise.withResolvers<undefined>()
  const arrived = { count: 0 }
  return (): Promise<undefined> => {
    arrived.count += 1
    if (arrived.count === count) met.resolve(undefined)
    return met.promise
  }
}

/** The passkey a device of `userId` made, as the library stores it. */
const passkeyOf = (userId: string, credentialID: string) => ({
  name: 'Laptop',
  publicKey: 'key',
  userId,
  credentialID,
  counter: 0,
  deviceType: 'singleDevice',
  backedUp: false,
  createdAt: new Date(),
})

/** The end of a registration of `caller`, once the guard let it through and `ready` resolves. */
const store = (
  authConfig: Auth,
  caller: Caller,
  credentialID: string,
  ready: () => Promise<undefined> = () => Promise.resolve(undefined)
) =>
  requestOf(authConfig, caller, STORE, async ({ adapter }) => {
    await ready()
    return adapter.create({
      model: 'passkey',
      data: passkeyOf(caller.userId, credentialID),
    })
  })

const storedOf = async (userId: string): Promise<readonly { readonly id: string }[]> => {
  const { adapter } = await instanceOf(HOLDING).$context
  return adapter.findMany<{ id: string }>({
    model: 'passkey',
    where: [{ field: 'userId', value: userId }],
  })
}

const REFUSED = { body: { code: 'PASSKEY_SESSION_REQUIRED' }, statusCode: 403 }

describe('the passkeys of an administrator the app asks one of', () => {
  test('a password session stores her first, and then adds and removes none', async () => {
    const caller = { userId: accounts.admin }
    await store(HOLDING, caller, 'first')
    expect((await storedOf(accounts.admin)).map((row) => row.id)).toEqual([
      firstPasskeyId(accounts.admin, (await instanceOf(HOLDING).$context).secret),
    ])
    for (const path of EVERY_CHANGE) {
      const change = requestOf(HOLDING, caller, path, () => Promise.resolve('through'))
      expect(change).rejects.toMatchObject(REFUSED)
      await change.catch(() => undefined)
    }
  })

  test('of registrations ending together, one is stored and the others are refused', async () => {
    const caller = { userId: accounts.admin }
    // Each has passed the guard, holding none, before any is written.
    const allPassed = meetingOf(3)
    const ended = await Promise.allSettled(
      ['laptop', 'phone', 'tablet'].map((device) => store(HOLDING, caller, device, allPassed))
    )
    expect(ended.filter((each) => each.status === 'fulfilled')).toHaveLength(1)
    const refused = ended.flatMap((each) => (each.status === 'rejected' ? [each.reason] : []))
    expect(refused).toHaveLength(2)
    for (const reason of refused) expect(reason).toMatchObject(REFUSED)
    expect(await storedOf(accounts.admin)).toHaveLength(1)
  })

  test('a registration that opens a session writes in a transaction, and is held the same', async () => {
    const caller = { userId: accounts.admin }
    const bothPassed = meetingOf(2)
    const inTransaction = (credentialID: string) =>
      requestOf(HOLDING, caller, STORE, async ({ adapter }) => {
        await bothPassed()
        return adapter.transaction((trx) =>
          trx.create({ model: 'passkey', data: passkeyOf(caller.userId, credentialID) })
        )
      })
    const ended = await Promise.allSettled(['laptop', 'phone'].map(inTransaction))
    expect(ended.map((each) => each.status).toSorted()).toEqual(['fulfilled', 'rejected'])
    expect(await storedOf(accounts.admin)).toHaveLength(1)
  })

  test('a session a passkey opened, and the desktop app own one, add as many as she likes', async () => {
    await store(HOLDING, { userId: accounts.admin }, 'first')
    await store(HOLDING, { userId: accounts.admin, signInMethod: 'passkey' }, 'second')
    await store(HOLDING, { userId: accounts.admin, signInMethod: 'desktop' }, 'third')
    expect(await storedOf(accounts.admin)).toHaveLength(3)
  })
})

describe('everyone else', () => {
  test('a member adds as many as he likes from any session', async () => {
    await store(HOLDING, { userId: accounts.member }, 'first')
    await store(HOLDING, { userId: accounts.member }, 'second')
    expect(await storedOf(accounts.member)).toHaveLength(2)
  })

  test('an administrator does too where the app asks no passkey of her', async () => {
    const offered = configOf(true)
    await store(offered, { userId: accounts.admin }, 'first')
    await store(offered, { userId: accounts.admin }, 'second')
    expect(await storedOf(accounts.admin)).toHaveLength(2)
  })
})
