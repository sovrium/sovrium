/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { followAddressSql, heldAddressSql } from '@/infrastructure/database/account-address-change'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'
import type { DatabaseService, Dialect } from '@/infrastructure/database/drizzle/layer'
import type { drizzleAdapter } from 'better-auth/adapters/drizzle'

type AuthAdapterFactory = ReturnType<typeof drizzleAdapter>

/** What an adapter reads and writes through: the shared client, or an open transaction. */
export interface AuthStore {
  readonly client: Readonly<PortableDb> | Readonly<PortableTx>
  readonly dialect: Dialect
}

/** An adapter write, as far as a change of address is told from any other. */
interface AccountUpdate {
  readonly model: string
  readonly where: readonly unknown[]
  readonly update: Readonly<Record<string, unknown>>
}

/** The two calls a change of address makes, in its transaction. */
interface AccountWrites {
  readonly findOne: (query: {
    readonly model: string
    readonly where: readonly unknown[]
  }) => Promise<{ readonly id?: unknown } | null>
  readonly update: (query: AccountUpdate) => Promise<{ readonly email?: unknown } | null>
}

/** Whether an account went from one address to another. */
const isMove = (change: {
  readonly from: unknown
  readonly to: unknown
}): change is { readonly from: string; readonly to: string } =>
  typeof change.from === 'string' && typeof change.to === 'string' && change.from !== change.to

const isAddressChange = (query: AccountUpdate | undefined): query is AccountUpdate =>
  query?.model === 'user' && typeof query.update?.['email'] === 'string'

/**
 * The adapter factory `build` makes over a database, an account's change of address taking
 * with it, in one transaction, what names the person by her address alone
 * (`account-address-change.ts`).
 *
 * Held at the adapter because every road that changes an address ends there: an
 * administrator's edit, the person's own confirmed change, a provider's sign-in, a guest who
 * signs up. A hook of the library is told the new address, never whose row it is written on.
 */
export const withFollowedAddresses =
  (
    build: (store: AuthStore) => AuthAdapterFactory,
    database: DatabaseService
  ): AuthAdapterFactory =>
  (options) => {
    const changeAddress = (query: AccountUpdate): Promise<unknown> =>
      database.client.transaction(async (tx) => {
        const { dialect } = database
        // eslint-disable-next-line sovrium/no-double-assertion -- the library types its adapter's calls generically per model; only the account is read and written through this one
        const writes = build({ client: tx, dialect })(options) as unknown as AccountWrites
        const account = await writes.findOne({ model: 'user', where: query.where })
        if (typeof account?.id !== 'string') return writes.update(query)
        const [held] = await executeRawOn(dialect.kind, tx, heldAddressSql(dialect, account.id))
        const updated = await writes.update(query)
        const change = { from: held?.['email'], to: updated?.email }
        if (isMove(change)) await executeRawOn(dialect.kind, tx, followAddressSql(dialect, change))
        return updated
      })
    return new Proxy(build(database)(options), {
      get(target, property, receiver): unknown {
        const value: unknown = Reflect.get(target, property, receiver)
        if (property !== 'update' || typeof value !== 'function') return value
        const update = value as (query: AccountUpdate) => Promise<unknown>
        return (query: AccountUpdate): Promise<unknown> =>
          isAddressChange(query) ? changeAddress(query) : update.call(target, query)
      },
    })
  }
