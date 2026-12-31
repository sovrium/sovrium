/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The people an undo gives back to a record (`automation-run-write-undo.ts`).
 *
 * A run replaced a person on a record, then that person's account was erased:
 * the record no longer names them, so the erasure left the journal entry, and
 * the undo of the rest of the write is still due. The undo then writes what the
 * erasure itself leaves on a record naming them: an empty field or stamp, a list
 * without them. A field that cannot be empty keeps the person it holds now.
 *
 * Read as the undo runs rather than taken out of the journal by the erasure, so
 * a write whose entry is completed after the erasure is judged the same.
 */

import { isReservedAccountId } from '@/domain/models/app/auth/guest-session'
import { accountIdsOf } from '@/domain/models/app/tables/user-list-field-service'
import { resolvePurgeTableAuthorship } from '@/infrastructure/database/account-purge-authorship'
import { holdNamedAccounts } from '@/infrastructure/database/table-queries/mutation-helpers/reference-confirmation'
import type { RunWriteTables } from '@/infrastructure/database/automation-run-write-relation'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

type Values = Readonly<Record<string, unknown>>

/** The values of a record less the people whose account is gone. */
export type GiveBack = (values: Values) => Values

const asTheyAre: GiveBack = (values) => values

/** A list of people less those not `there`, in the form it is stored. */
const listOf = (value: unknown, there: ReadonlySet<string>): unknown => {
  const kept = accountIdsOf(value).filter((id) => there.has(id))
  return typeof value === 'string' ? JSON.stringify(kept) : kept
}

/**
 * What an undo may write of `before`, the values a run replaced on a record of
 * `tableName`: one read of the accounts it names, none when it names nobody.
 * The accounts still there are held until the transaction ends. Called before
 * the undo locks anything, since an erasure takes the account first too.
 */
export const peopleToGiveBack = async (
  tx: Readonly<PortableTx>,
  dialect: Dialect,
  input: { readonly tables: RunWriteTables; readonly tableName: string; readonly before: Values }
): Promise<GiveBack> => {
  const people = resolvePurgeTableAuthorship(input.tables, input.tableName)
  const lists = new Set(people.userListColumns)
  const required = new Set([...people.createdByColumns, ...(people.requiredUserColumns ?? [])])
  const single = new Set([...required, ...people.shedColumns, ...(people.userColumns ?? [])])
  const named = Object.entries(input.before).flatMap(([column, value]) => {
    if (lists.has(column)) return accountIdsOf(value)
    return single.has(column) && typeof value === 'string' && !isReservedAccountId(value)
      ? [value]
      : []
  })
  const there = await holdNamedAccounts({ tx, dialect }, named)
  const gone = new Set(named.filter((id) => !there.has(id)))
  if (gone.size === 0) return asTheyAre
  return (values) =>
    Object.fromEntries(
      Object.entries(values).flatMap(([column, value]) => {
        if (lists.has(column) && accountIdsOf(value).some((id) => gone.has(id)))
          return [[column, listOf(value, there)]]
        if (!single.has(column) || !gone.has(String(value))) return [[column, value]]
        return required.has(column) ? [] : [[column, null]]
      })
    )
}
