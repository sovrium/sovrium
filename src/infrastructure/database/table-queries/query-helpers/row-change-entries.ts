/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The activity entries of the rows a write changed, one per row, and how a
 * batch writes them on its own transaction: committed with the rows, so the
 * rows' locks order them before a concurrent delete for good, whose blanking
 * then reaches them like every other entry of the record.
 */

import type { ActivityEntry } from './activity-log-helpers'
import type { AiComputeMark } from '@/application/ports/contracts/ai-compute-marks'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'
import type { Session } from '@/infrastructure/auth/better-auth/schema'
import type { PortableQueries } from '@/infrastructure/database/drizzle/portable-db'

/** The activity-log action a committed row change is recorded as. */
const ACTION_BY_EVENT = {
  insert: 'create',
  update: 'update',
  delete: 'delete',
} as const satisfies Record<CommittedRowChange['event'], string>

/**
 * Per record, the reviewed fields a write meant to accept whose proposal
 * turned `refined` on its transaction (`turned`): what each entry names.
 */
export const acceptedAsTurned = (
  candidates: Readonly<Record<string, readonly string[]>> | undefined,
  turned: readonly AiComputeMark[]
): Readonly<Record<string, readonly string[]>> =>
  Object.fromEntries(
    Object.entries(candidates ?? {}).map(([recordId, fields]) => [
      recordId,
      fields.filter((field) =>
        turned.some((mark) => mark.recordId === recordId && mark.fieldName === field)
      ),
    ])
  )

/** One activity entry per row a write changed, as {@link logCommittedRowChanges} logs them. */
export const rowChangeEntries = (
  session: Readonly<Session>,
  changes: readonly CommittedRowChange[],
  acceptedProposals: Readonly<Record<string, readonly string[]>> = {}
): readonly ActivityEntry[] =>
  changes.map((change) => ({
    session,
    tableName: change.tableName,
    action: ACTION_BY_EVENT[change.event],
    recordId: change.recordId,
    changes: {
      ...(change.previous === undefined ? {} : { before: { ...change.previous } }),
      ...(change.row === undefined ? {} : { after: { ...change.row } }),
      // A batch update that accepted proposals names, on each record's entry, its own.
      ...((acceptedProposals[change.recordId] ?? []).length === 0
        ? {}
        : { acceptedProposals: [...(acceptedProposals[change.recordId] ?? [])] }),
    },
  }))

/**
 * What a batch runs last on its transaction (`withOutboxTransaction`'s
 * `beforeCommit`): one entry per row it wrote (`rowsOf`), each naming as
 * accepted only the proposals that turned on that transaction.
 */
export const entriesBeforeCommit =
  <T>(
    writeEntries: (
      tx: Readonly<PortableQueries>,
      entries: readonly ActivityEntry[]
    ) => Promise<void>,
    session: Readonly<Session>,
    rowsOf: (result: T) => readonly CommittedRowChange[],
    acceptedProposals?: Readonly<Record<string, readonly string[]>>
  ) =>
  (tx: Readonly<PortableQueries>, result: T, turned: readonly AiComputeMark[]): Promise<void> =>
    writeEntries(
      tx,
      rowChangeEntries(session, rowsOf(result), acceptedAsTurned(acceptedProposals, turned))
    )
