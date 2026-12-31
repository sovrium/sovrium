/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { DatabaseError } from '@/infrastructure/database'
import {
  removeManyToManyLinksInTransaction,
  writeManyToManyLinksInTransaction,
  type ManyToManyLink,
} from '../mutation-helpers/many-to-many-helpers'
import { fetchRecordsByIds } from '../mutation-helpers/record-fetch-helpers'
import type { TenantTransactionOn } from '../statement/tenant-relation'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'

/**
 * The many-to-many links of a batch update.
 *
 * A many-to-many field has no column: the links a record's list names are
 * written beside its row, on the batch's own transaction, as a single update
 * writes them. A record whose links changed is read again, so what the batch
 * answers and announces holds the values the record computes from them as
 * they stand after. A record that names only a list keeps its row as it is,
 * and is announced when a link of it was added or removed. An id that matches
 * no row is skipped, as for its columns.
 */

type Row = Record<string, unknown>

/** The links one record of a batch adds and removes. */
export interface BatchRecordLinks {
  readonly links: readonly ManyToManyLink[]
  readonly unlinks: readonly ManyToManyLink[]
}

/** A batch update once its links are written. */
export interface LinkedBatch {
  /** The rows the batch wrote, as their UPDATE answered them: what the activity log records. */
  readonly written: readonly CommittedRowChange[]
  /** Every record the batch changed, its row or its links, as it stands after. */
  readonly announced: readonly CommittedRowChange[]
  /** Every record of the batch that exists, as it stands after, in the order asked. */
  readonly answered: readonly Row[]
}

/** A batch that names nothing to write. */
export const NO_BATCH: LinkedBatch = { written: [], announced: [], answered: [] }

/** What a batch owes its subscribers and its webhooks. */
export const announcedOf = (linked: LinkedBatch): readonly CommittedRowChange[] => linked.announced

const byId = (rows: readonly Row[]): ReadonlyMap<string, Row> =>
  new Map(rows.map((row) => [String(row['id']), row] as const))

const rowOf = (change: CommittedRowChange): readonly Row[] =>
  change.row === undefined ? [] : [{ ...change.row }]

/** Write one record's link changes and answer whether a link was added or removed. */
const writeRecordLinks = (
  on: TenantTransactionOn,
  tableName: string,
  sourceId: string | number,
  change: BatchRecordLinks
): Effect.Effect<boolean, DatabaseError> =>
  Effect.tryPromise({
    try: async () => {
      const target = { sourceTable: tableName, sourceId }
      const added = await writeManyToManyLinksInTransaction(on, { ...target, links: change.links })
      const removed = await removeManyToManyLinksInTransaction(on, {
        ...target,
        links: change.unlinks,
      })
      return added + removed > 0
    },
    catch: (cause) =>
      new DatabaseError(`Failed to link many-to-many records for ${tableName}`, cause),
  })

/** The rows a batch holds before and after its links are written, by record id. */
interface LinkedRows {
  readonly tableName: string
  /** The rows the batch wrote. */
  readonly written: ReadonlyMap<string, CommittedRowChange>
  /** The rows of the records that name only a list, as they stood. */
  readonly stored: ReadonlyMap<string, Row>
  /** The rows read again once their links changed. */
  readonly after: ReadonlyMap<string, Row>
}

/** What one record of the batch owes its followers: nothing when neither its row nor its links changed. */
const announcedFor =
  ({ tableName, written, stored, after }: LinkedRows) =>
  (id: string): readonly CommittedRowChange[] => {
    const row = written.get(id)
    const read = after.get(id)
    if (row !== undefined) return [read === undefined ? row : { ...row, row: { ...read } }]
    if (read === undefined) return []
    return [
      { tableName, event: 'update', recordId: id, row: { ...read }, previous: stored.get(id) },
    ]
  }

/**
 * `written`, the rows a batch update wrote, with the link changes its records
 * name written on the same transaction.
 */
export const withBatchLinks = (
  on: TenantTransactionOn,
  tableName: string,
  batch: {
    readonly updates: readonly { readonly id: string }[]
    readonly links: Readonly<Record<string, BatchRecordLinks>> | undefined
  },
  rows: readonly CommittedRowChange[]
): Effect.Effect<LinkedBatch, DatabaseError> =>
  Effect.gen(function* () {
    const linksById = batch.links ?? {}
    // Every record the batch names, once each, in the order asked.
    const ids = [...new Set(batch.updates.map((update) => String(update.id)))]
    const named = ids.filter((id) => linksById[id] !== undefined)
    if (named.length === 0) {
      return { written: rows, announced: rows, answered: rows.flatMap(rowOf) }
    }
    const written = new Map(rows.map((change) => [change.recordId, change] as const))
    const linksOnly = named.filter((id) => !written.has(id))
    const stored = byId(
      linksOnly.length === 0 ? [] : yield* fetchRecordsByIds(on, tableName, linksOnly)
    )
    const existing = named.filter((id) => written.has(id) || stored.has(id))
    const changed = yield* Effect.forEach(existing, (id) => {
      const sourceId = (written.get(id)?.row ?? stored.get(id))?.['id'] as string | number
      return Effect.map(
        writeRecordLinks(on, tableName, sourceId, linksById[id] ?? { links: [], unlinks: [] }),
        (moved) => (moved ? [id] : [])
      )
    })
    const moved = changed.flat()
    // Read again once their links changed: what a row computes from them moved with them.
    const after = byId(moved.length === 0 ? [] : yield* fetchRecordsByIds(on, tableName, moved))
    const answered = ids.flatMap((id): readonly Row[] => {
      const row = after.get(id) ?? written.get(id)?.row ?? stored.get(id)
      return row === undefined ? [] : [{ ...row }]
    })
    const announced = ids.flatMap(announcedFor({ tableName, written, stored, after }))
    return { written: rows, announced, answered }
  })
