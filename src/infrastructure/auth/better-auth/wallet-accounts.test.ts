/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeHeldSignUps } from './held-sign-ups'
import {
  deleteAccountUnlessHeld,
  openWalletAccount,
  type FirstWalletSignIn,
  type WalletAccount,
  type WalletAccountStore,
  type WalletRow,
} from './wallet-accounts'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

const FIRST: FirstWalletSignIn = {
  placeholder: '2c7536e3605d9c16a7a3d7b1898e529396a65c23@wallet.sovrium.invalid',
  name: '0x2c75…5c23',
  chain: 'ethereum',
  address: '0x2c7536e3605d9c16a7a3d7b1898e529396a65c23',
  chainId: 11_297_108_109,
}

/**
 * An in-memory store with the uniqueness the database holds (one account per
 * placeholder, one row per wallet), whose account write holds its sign-up
 * effects as the auth hook does: a membership row and a `signUp` event.
 */
const memoryStore = (
  options: { readonly walletWriteFails?: boolean; readonly throwAfterHold?: boolean } = {}
) => {
  const users = new Map<string, WalletAccount & { readonly email: string }>()
  const rows: WalletRow[] = []
  const memberships: string[] = []
  const events: string[] = []
  const held = makeHeldSignUps()
  const notHeld: string[] = []
  const store: WalletAccountStore = {
    createUser: async (data) => {
      if ([...users.values()].some((user) => user.email === data.email)) {
        throw new Error('duplicate key value violates unique constraint')
      }
      const user = { id: `user-${String(users.size + 1)}`, name: data.name, email: data.email }
      users.set(user.id, user)
      held.hold(user.id, async () => {
        memberships.push(user.id)
        events.push(`signUp:${user.id}`)
      })
      // The account and its hold are written, then the write fails on its way out.
      if (options.throwAfterHold === true)
        throw new Error('the account write failed after its hooks')
      return user
    },
    findUserByEmail: async (email) =>
      [...users.values()].find((user) => user.email === email) ?? null,
    deleteUserUnlessHeld: async (id) => {
      if (!rows.some((row) => row.userId === id)) users.delete(id)
    },
    completeSignUp: (user) => held.settle(user.id),
    abandonSignUp: (user) => held.drop(user.id),
    noHeldSignUp: (user) => {
      notHeld.push(user.id)
    },
    createWalletRow: async (row) => {
      if (options.walletWriteFails === true) throw new Error('the wallet row could not be written')
      if (rows.some((kept) => kept.chain === row.chain && kept.address === row.address)) {
        throw new Error('duplicate key value violates unique constraint')
      }
      rows.push(row)
    },
    hasWalletRow: async (chain, address) =>
      rows.some((row) => row.chain === chain && row.address === address),
  }
  return { store, users, rows, memberships, events, held, notHeld }
}

const watchLogs = () => [spyOn(console, 'warn'), spyOn(console, 'error')]

describe('openWalletAccount', () => {
  const spies: ReturnType<typeof watchLogs> = []
  afterEach(() => spies.splice(0).forEach((spy) => spy.mockRestore()))

  test('a first sign-in writes both rows, then runs its sign-up effects once, logging nothing', async () => {
    spies.push(...watchLogs())
    const { store, users, rows, memberships, events } = memoryStore()
    const account = await openWalletAccount(store, FIRST)
    expect(users.size).toBe(1)
    expect(rows).toHaveLength(1)
    expect(rows[0]).not.toHaveProperty('id')
    expect(rows[0]).toMatchObject({ userId: account.id, chainId: 11_297_108_109 })
    expect(memberships).toEqual([account.id])
    expect(events).toEqual([`signUp:${account.id}`])
    expect(spies.reduce((total, spy) => total + spy.mock.calls.length, 0)).toBe(0)
  })

  test('a Solana wallet keeps no chain id', async () => {
    const { store, rows } = memoryStore()
    await openWalletAccount(store, { ...FIRST, chain: 'solana', chainId: 1 })
    expect(rows[0]?.chainId).toBeNull()
  })

  test('a first sign-in whose address write fails leaves no account, no membership and no event', async () => {
    const { store, users, memberships, events, held } = memoryStore({ walletWriteFails: true })
    await expect(openWalletAccount(store, FIRST)).rejects.toThrow('could not be written')
    expect(held.size()).toBe(0)
    expect(users.size).toBe(0)
    expect(memberships).toEqual([])
    expect(events).toEqual([])
  })

  test('first sign-ins of one address at once end on one account, with one sign-up', async () => {
    spies.push(...watchLogs())
    const { store, users, rows, memberships, events, held } = memoryStore()
    const accounts = await Promise.all(
      Array.from({ length: 5 }, () => openWalletAccount(store, FIRST))
    )
    expect(users.size).toBe(1)
    expect(rows).toHaveLength(1)
    expect(new Set(accounts.map((account) => account.id)).size).toBe(1)
    expect(memberships).toHaveLength(1)
    expect(events).toHaveLength(1)
    expect(held.size()).toBe(0)
    expect(spies.reduce((total, spy) => total + spy.mock.calls.length, 0)).toBe(0)
  })

  test('an account write that threw after holding its sign-up: the holder is signed in and its sign-up settled once', async () => {
    const { store, users, rows, memberships, events, held, notHeld } = memoryStore({
      throwAfterHold: true,
    })
    const account = await openWalletAccount(store, FIRST)
    expect(users.size).toBe(1)
    expect(rows[0]?.userId).toBe(account.id)
    expect(memberships).toEqual([account.id])
    expect(events).toEqual([`signUp:${account.id}`])
    expect(notHeld).toEqual([])
    expect(held.size()).toBe(0)
  })

  test('a holder with no sign-up held is signed in, and that is said once', async () => {
    const { store, held, notHeld, memberships } = memoryStore()
    const made = await store.createUser({
      email: FIRST.placeholder,
      name: FIRST.name,
      emailVerified: false,
    })
    held.drop(made.id)
    await openWalletAccount(store, FIRST)
    expect(notHeld).toEqual([made.id])
    expect(memberships).toEqual([])
    expect(held.size()).toBe(0)
  })

  test('an account holding the placeholder without its row gets the row and is signed in', async () => {
    const { store, users, rows } = memoryStore()
    await store.createUser({ email: FIRST.placeholder, name: FIRST.name, emailVerified: false })
    const account = await openWalletAccount(store, FIRST)
    expect(users.size).toBe(1)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.userId).toBe(account.id)
  })
})

/** A migrated in-memory SQLite, as the delete runs on it. */
const sqlite = () => {
  const client = new SqliteDatabase(':memory:')
  client.run('PRAGMA foreign_keys = ON')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../drizzle/sqlite') })
  const database = { client: orm, dialect: dialectOf('sqlite') } as unknown as DatabaseService
  const now = Date.now()
  const addUser = (id: string) =>
    client.run(
      'INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)',
      [id, 'Inès', `${id}@wallet.sovrium.invalid`, now, now]
    )
  const addSession = (id: string, userId: string) =>
    client.run(
      'INSERT INTO auth_session (id, token, user_id, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, `token-${id}`, userId, now + 3_600_000, now, now]
    )
  const addWalletRow = (userId: string) =>
    client.run(
      'INSERT INTO auth_wallet_address (id, user_id, chain, address, created_at) VALUES (?, ?, ?, ?, ?)',
      [`row-${userId}`, userId, 'ethereum', `0x${userId}`, now]
    )
  const count = (table: string, userColumn: string, id: string): number =>
    (
      client.query(`SELECT count(*) AS n FROM ${table} WHERE ${userColumn} = ?`).get(id) as {
        readonly n: number
      }
    ).n
  return { database, addUser, addSession, addWalletRow, count }
}

describe('deleteAccountUnlessHeld', () => {
  test('deletes an account no wallet row holds', async () => {
    const db = sqlite()
    db.addUser('u1')
    await deleteAccountUnlessHeld(db.database, 'u1')
    expect(db.count('auth_user', 'id', 'u1')).toBe(0)
  })

  test('keeps an account a sign-in completed between the check and the delete, and its sessions', async () => {
    const db = sqlite()
    db.addUser('u2')
    // The concurrent sign-in writes the address row and opens its session first
    db.addWalletRow('u2')
    db.addSession('s2', 'u2')
    await deleteAccountUnlessHeld(db.database, 'u2')
    expect(db.count('auth_user', 'id', 'u2')).toBe(1)
    expect(db.count('auth_session', 'user_id', 'u2')).toBe(1)
  })
})
