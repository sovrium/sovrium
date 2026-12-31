/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The account a first wallet sign-in opens: the account row, then the wallet
 * address row, as one unit.
 *
 * The auth library writes the account (its own hooks give the role, the
 * organisation and the sign-up event) through an adapter that runs without a
 * database transaction, so the unit is kept by compensation: an account whose
 * wallet row could not be written is deleted before the error goes on, in one
 * statement and only where no wallet row holds it, and no account without its
 * address is left behind. Its sign-up side effects (membership, `signUp`
 * automations and events) run only once both rows are written. The account's placeholder
 * address is derived from the wallet address, so two first sign-ins of one
 * address at once write one account: the second finds the placeholder taken,
 * signs in the account holding it, and writes its wallet row if the first has
 * not yet. No id is chosen by the caller for either row.
 */

import { sql } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { WalletChain } from '@/domain/kernel/identity/wallet-sign-in-message'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/** An account, as a sign-in reads it. */
export interface WalletAccount {
  readonly id: string
  readonly name?: string | null
}

/** The wallet address row of an account. */
export interface WalletRow {
  readonly userId: string
  readonly chain: WalletChain
  readonly address: string
  /** The Ethereum chain id the first sign-in named; `null` for Solana. */
  readonly chainId: number | null
  readonly createdAt: Date
}

/** The writes and reads a first sign-in makes, as the auth library offers them. */
export interface WalletAccountStore {
  readonly createUser: (data: {
    readonly email: string
    readonly name: string
    readonly emailVerified: false
  }) => Promise<WalletAccount>
  readonly findUserByEmail: (email: string) => Promise<WalletAccount | null>
  /**
   * Delete the account `id` in one statement, only where no wallet address row
   * holds it: a sign-in that completed it meanwhile keeps it and its sessions.
   */
  readonly deleteUserUnlessHeld: (id: string) => Promise<void>
  /**
   * Run the sign-up side effects held for the account (`held-sign-ups.ts`)
   * once; `false` when none is held.
   */
  readonly completeSignUp: (user: WalletAccount) => Promise<boolean>
  /** Say once that the account a sign-in signed in had no sign-up held. */
  readonly noHeldSignUp: (user: WalletAccount) => void
  /** Forget them: a first sign-in that fails fires none. */
  readonly abandonSignUp: (user: WalletAccount) => void
  readonly createWalletRow: (row: WalletRow) => Promise<void>
  readonly hasWalletRow: (chain: WalletChain, address: string) => Promise<boolean>
}

/** What the first sign-in writes. */
export interface FirstWalletSignIn {
  readonly placeholder: string
  readonly name: string
  readonly chain: WalletChain
  readonly address: string
  readonly chainId: number | null
}

const rowOf = (user: WalletAccount, input: FirstWalletSignIn): WalletRow => ({
  userId: user.id,
  chain: input.chain,
  address: input.address,
  chainId: input.chain === 'ethereum' ? input.chainId : null,
  createdAt: new Date(),
})

/** Write the account's wallet row unless another sign-in of the address already has. */
const keepWalletRow = async (
  store: WalletAccountStore,
  user: WalletAccount,
  input: FirstWalletSignIn
): Promise<void> => {
  if (await store.hasWalletRow(input.chain, input.address)) return
  try {
    await store.createWalletRow(rowOf(user, input))
  } catch (error) {
    // The other sign-in of the address wrote it in between.
    if (!(await store.hasWalletRow(input.chain, input.address))) throw error
  }
}

/**
 * The account of a first sign-in, made with its wallet row, or the account
 * already holding its placeholder address.
 */
export const openWalletAccount = async (
  store: WalletAccountStore,
  input: FirstWalletSignIn
): Promise<WalletAccount> => {
  const made = await store
    .createUser({ email: input.placeholder, name: input.name, emailVerified: false })
    .then(
      (user) => ({ user, created: true }) as const,
      async (error: unknown) => {
        // The placeholder is taken: the account holding it is this wallet's.
        const holder = await store.findUserByEmail(input.placeholder)
        if (holder === null) throw error
        return { user: holder, created: false } as const
      }
    )
  try {
    await keepWalletRow(store, made.user, input)
  } catch (error) {
    // No account without its address: the one just made goes with the failure,
    // and its sign-up effects never run.
    if (made.created) {
      store.abandonSignUp(made.user)
      await store.deleteUserUnlessHeld(made.user.id)
    }
    throw error
  }
  const settled = await store.completeSignUp(made.user)
  // The placeholder's holder was made by a request that did not finish it (its
  // account write threw after holding its sign-up): its sign-up runs here, once.
  // A holder with no sign-up held was finished by another request.
  if (!settled && !made.created) store.noHeldSignUp(made.user)
  return made.user
}

/**
 * Delete the account `id` of an incomplete first sign-in, in one statement and
 * only where no wallet address row holds it: a sign-in of the same address
 * that completed it between the check and the delete keeps it, and its
 * sessions with it.
 */
export const deleteAccountUnlessHeld = async (
  { client, dialect }: DatabaseService,
  id: string
): Promise<void> => {
  await executeRawOn(
    dialect.kind,
    client,
    sql`DELETE FROM ${dialect.sql.authTableRef('user')} WHERE id = ${id}
        AND NOT EXISTS (SELECT 1 FROM ${dialect.sql.authTableRef('wallet_address')}
                        WHERE user_id = ${id})`
  )
}
