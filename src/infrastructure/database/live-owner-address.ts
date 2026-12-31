/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The address of the owner of an app, read from the database the app runs on:
 * its first administrator account, the one the desktop app opens the app as.
 * An account that is shut out, an agent's, or one with no address people can
 * be written to at is not the owner.
 *
 * It never fails open: a database that cannot be opened or read answers
 * `unknown`, never `none`. `none` means nobody has such an account: no
 * database yet, no accounts yet, or no administrator among them. A failure is
 * logged by its kind alone, and an address never is.
 */

import { Effect } from 'effect'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { logWarning } from '@/infrastructure/logging/logger'
import { hasNoFileYet, kindOfFailure, readLiveDatabase } from './live-database-read'
import type { TransactionLike } from './sql/sql-execution'
import type { OwnerRead } from '@/domain/models/app/edit-operation-plan-service'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

const NONE: OwnerRead = { kind: 'none' }
const UNKNOWN: OwnerRead = { kind: 'unknown' }

const NOT_READ = 'The owner of the app could not be read; the address is unknown'

const unread = (failure: unknown): OwnerRead => {
  logWarning(NOT_READ, { error: kindOfFailure(failure) })
  return UNKNOWN
}

/** The columns of the accounts, none when the app keeps no accounts yet. */
const accountColumns = async (tx: TransactionLike): Promise<ReadonlySet<string>> => {
  const rows =
    tx.dialect === 'postgres'
      ? await tx.unsafe(
          "SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'auth' AND table_name = 'user'"
        )
      : await tx.unsafe("SELECT name FROM pragma_table_info('auth_user')")
  return new Set(rows.map((row) => String((row as Readonly<Record<string, unknown>>)['name'])))
}

const readOwner = async (tx: TransactionLike): Promise<OwnerRead> => {
  const columns = await accountColumns(tx)
  if (columns.size === 0) return NONE
  const accounts = tx.dialect === 'postgres' ? 'auth."user"' : 'auth_user'
  const people = columns.has('type') ? " AND (type IS NULL OR type <> 'agent')" : ''
  const rows = await tx.unsafe(
    `SELECT email FROM ${accounts} WHERE role = 'admin' AND banned IS NOT TRUE${people} ORDER BY created_at ASC, id ASC`
  )
  const [address] = rows.flatMap((row) => {
    const { email } = row as { readonly email?: string | null }
    return readableAddress(email) ?? []
  })
  return address === undefined ? NONE : { kind: 'address', address }
}

/** The owner of the app whose database `config` names. */
export const readLiveOwner = (config: DatabaseDialectConfig): Effect.Effect<OwnerRead> =>
  hasNoFileYet(config)
    ? Effect.succeed(NONE)
    : readLiveDatabase<OwnerRead>(config, async (tx) => readOwner(tx).catch(unread), {
        unread: UNKNOWN,
        failure: NOT_READ,
      })
