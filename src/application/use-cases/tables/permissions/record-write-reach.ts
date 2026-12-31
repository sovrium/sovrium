/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether the records a caller writes are ones her roles let her write.
 *
 * `recordWriteReach` decides from the schema; only on a scope table where a
 * role of her assignments is what lets her write are her grants read: once, all
 * of those she holds on the table, however many records are asked about.
 */

import { Effect } from 'effect'
import {
  grantWritesRecord,
  recordWriteReach,
  type StoredRecordWrite,
} from '@/domain/models/app/tables/record-write-reach-service'
import { loadRowGrants } from '../row-read-admission'
import type { AuthorizationCaller } from './authorization-caller'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { Table } from '@/domain/models/app'

type Requirements = DataSourceRepository | OrganizationBoundary

/** What a verdict on a stored record reads: the record, and her grants where they decide. */
export type MutationRequirements = TableRepository | Requirements

/** The part of the caller the question reads. */
export type WriteReachCaller = Pick<
  AuthorizationCaller,
  'accountRoles' | 'effectiveRoles' | 'allTables' | 'rowGrants'
>

/** The records a caller asks to write, and her account. */
interface AskedRecords {
  readonly userId: string
  readonly ids: readonly string[]
}

/** Whether the caller's roles let her write every one of the records asked about. */
export const rolesWriteRecords = (
  op: StoredRecordWrite,
  table: Table,
  caller: WriteReachCaller,
  { userId, ids }: AskedRecords
): Effect.Effect<boolean, never, Requirements> =>
  Effect.gen(function* () {
    const reach = recordWriteReach(table, op, caller)
    if (reach !== 'granted-records') return reach === 'every-record'
    const grants = caller.rowGrants ?? (yield* loadRowGrants(table.name, userId))
    return ids.every((id) => grantWritesRecord(table, op, caller, { grants, id }))
  }).pipe(
    Effect.withSpan('tables.roles-write-records', {
      attributes: { 'table.name': table.name, 'records.count': ids.length },
    })
  )

/**
 * The caller with her grants on `table` already read, for a door that judges
 * many records one at a time: each is then judged on the one reading. She comes
 * back as she is where no write of hers is judged on them.
 */
export const withRowGrants = <Caller extends WriteReachCaller>(
  table: Table,
  caller: Caller,
  userId: string
): Effect.Effect<Caller, never, Requirements> => {
  const judgedOnGrants = (['write', 'delete'] as const).some(
    (op) => recordWriteReach(table, op, caller) === 'granted-records'
  )
  return (
    judgedOnGrants && caller.rowGrants === undefined
      ? Effect.map(loadRowGrants(table.name, userId), (rowGrants) => ({ ...caller, rowGrants }))
      : Effect.succeed(caller)
  ).pipe(Effect.withSpan('tables.with-row-grants'))
}
