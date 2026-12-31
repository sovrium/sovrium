/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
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
import { SourceRefusedStatement } from '@/domain/errors/table-source-error'
import { eraseRowsElsewhereAtOnce } from './erase-rows-elsewhere'

const app = {
  auth: { strategies: [{ type: 'emailAndPassword' }] },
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
const unread = new AuthDatabaseError({ cause: new Error('connection refused') })
const ownersUnread = new OrganizationMemberDatabaseError({ cause: new Error('connection refused') })

/** Mia's account: her role, how many administrators there are, and whether it still exists. */
const accounts = (state: {
  readonly role: string
  /** How many administrators there are; `unread` when that cannot be read. */
  readonly admins: number | 'unread'
  readonly proven?: boolean
  readonly there?: () => boolean
  /** The read of her address that fails: the account's, or the one it verified. */
  readonly addressUnread?: 'account' | 'verified'
}) => {
  const email = () => ((state.there ?? (() => true))() ? 'mia@example.com' : undefined)
  return Layer.succeed(AuthRepository, {
    getUserRole: () => Effect.succeed(state.role),
    findUserBanState: () => Effect.succeed({ banned: false, banReason: null }),
    countActiveAdmins: () =>
      state.admins === 'unread' ? Effect.fail(unread) : Effect.succeed(state.admins),
    findUserEmailById: () =>
      state.addressUnread === 'account' ? Effect.fail(unread) : Effect.sync(email),
    findConfirmedEmailById: () =>
      state.addressUnread === 'verified'
        ? Effect.fail(unread)
        : Effect.sync(() => (state.proven === false ? undefined : email())),
  } as never)
}

/** The organisations Mia alone owns; `unread` when that cannot be read. */
const owning = (names: readonly string[] | 'unread') =>
  Layer.succeed(OrganizationMemberRepository, {
    soleOwnerships: () =>
      names === 'unread'
        ? Effect.fail(ownersUnread)
        : Effect.succeed(names.map((name) => ({ id: name, name }))),
  } as never)

/** An outside table holding `rows`; `delete` answers what `erase` does with one of them. */
const outside = (
  rows: Set<string>,
  erase: (id: string) => Effect.Effect<boolean, SourceRefusedStatement> = (id) =>
    Effect.sync(() => rows.delete(id))
) => {
  const calls = { count: 0 }
  const layer = Layer.succeed(TableSource, {
    list: () =>
      Effect.sync(() => {
        calls.count += 1
        const page = [...rows].map((id) => ({ id, fields: {} }))
        return { rows: page, total: page.length }
      }),
    delete: ({ recordId }: { readonly recordId: string }) => erase(recordId),
  } as never)
  return { calls, layer }
}

const run = (
  source: ReturnType<typeof outside>,
  state: Parameters<typeof accounts>[0],
  over: never = app,
  owned: Parameters<typeof owning>[0] = []
) =>
  Effect.runPromise(
    eraseRowsElsewhereAtOnce('mia', over).pipe(
      Effect.provide(Layer.mergeAll(accounts(state), source.layer, owning(owned)))
    )
  )

const MEMBER = { role: 'member', admins: 1 }

describe('eraseRowsElsewhereAtOnce', () => {
  test('her rows go, and it says whether there was any', async () => {
    const rows = new Set(['1', '2'])
    expect(await run(outside(rows), MEMBER)).toEqual({ status: 'erased', rows: true })
    expect(rows.size).toBe(0)
    expect(await run(outside(rows), MEMBER)).toEqual({ status: 'erased', rows: false })
  })

  test('the last administrator is refused before any outside row is read', async () => {
    const rows = new Set(['1'])
    const source = outside(rows)
    const outcome = await run(source, { role: 'admin', admins: 1 })
    expect(outcome).toMatchObject({ status: 'refused', refusal: { reason: 'last-admin' } })
    expect(source.calls.count).toBe(0)
    expect(rows.size).toBe(1)
  })

  test('the only owner of an open organisation is refused before any outside row is read', async () => {
    const source = outside(new Set(['1']))
    const serving = { ...(app as object), auth: { organizations: {} } } as never
    const outcome = await run(source, MEMBER, serving, ['Atelier Nord'])
    expect(outcome).toMatchObject({
      status: 'refused',
      refusal: { reason: 'last-owner', message: expect.stringContaining("'Atelier Nord'") },
    })
    expect(source.calls.count).toBe(0)
  })

  test('nothing outside is read when the administrators cannot be counted', async () => {
    const rows = new Set(['1'])
    const source = outside(rows)
    const outcome = run(source, { role: 'admin', admins: 'unread' })
    await expect(outcome).rejects.toBe(unread)
    expect(source.calls.count).toBe(0)
    expect(rows.size).toBe(1)
  })

  test('nothing outside is read when who owns what cannot be read', async () => {
    const rows = new Set(['1'])
    const source = outside(rows)
    const serving = { ...(app as object), auth: { organizations: {} } } as never
    const outcome = run(source, MEMBER, serving, 'unread')
    await expect(outcome).rejects.toBe(ownersUnread)
    expect(source.calls.count).toBe(0)
    expect(rows.size).toBe(1)
  })

  for (const addressUnread of ['account', 'verified'] as const) {
    test(`nothing outside is read when her ${addressUnread} address cannot be`, async () => {
      const rows = new Set(['1'])
      const source = outside(rows)
      await expect(run(source, { ...MEMBER, addressUnread })).rejects.toBe(unread)
      expect(source.calls.count).toBe(0)
      expect(rows.size).toBe(1)
    })
  }

  test('an address that cannot be read once her account is gone is no failure', async () => {
    const source = outside(new Set(['1']))
    let reads = 0
    const there = () => reads++ === 0
    expect(await run(source, { ...MEMBER, addressUnread: 'verified', there })).toEqual({
      status: 'erased',
      rows: false,
    })
    expect(source.calls.count).toBe(0)
  })

  test('an app whose outside tables hold no person’s rows has nothing to do', async () => {
    const source = outside(new Set(['1']))
    expect(await run(source, MEMBER, { tables: [] } as never)).toBeUndefined()
    expect(source.calls.count).toBe(0)
  })

  test('an address never proved leaves the rows and names their tables', async () => {
    const source = outside(new Set(['1']))
    expect(await run(source, { ...MEMBER, proven: false })).toEqual({
      status: 'skipped',
      reason: 'address-not-verified',
      tables: ['customers'],
    })
    expect(source.calls.count).toBe(0)
  })

  test('rows another erasure of the same account takes first are no failure', async () => {
    const rows = new Set(['1', '2'])
    // Every row this one found is gone by the time its own statement runs.
    const source = outside(rows, (id) =>
      Effect.sync(() => {
        rows.delete(id)
        return false
      })
    )
    expect(await run(source, MEMBER)).toEqual({ status: 'erased', rows: true })
  })

  test('a row found again and never erased stops it', async () => {
    const source = outside(new Set(['1']), () => Effect.succeed(false))
    expect(await run(source, MEMBER)).toEqual({
      status: 'deferred',
      connection: 'ops-db',
      kind: 'refused statement',
    })
    expect(source.calls.count).toBe(2)
  })

  test('a failure met once her account is gone is none', async () => {
    let there = true
    const source = outside(new Set(['1']), () => {
      there = false
      return Effect.fail(
        new SourceRefusedStatement({ connection: 'ops-db', kind: 'refused statement' })
      )
    })
    expect(await run(source, { ...MEMBER, there: () => there })).toEqual({
      status: 'erased',
      rows: false,
    })
  })
})
