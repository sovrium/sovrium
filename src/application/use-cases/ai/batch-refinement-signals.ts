/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The AI-compute write phase for the batch roads: each row a batch created or
 * updated, signalled as the single-record road signals its one row.
 */

import { Effect } from 'effect'
import { logWarning } from '@/infrastructure/logging/logger'
import { signalAiComputeWritePhase, type AiComputeBatchWrite } from './enqueue-refinement'
import type { IncomingOf } from './refinement-marks'
import type { AiComputeStatusRepository } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import type { AiService } from '@/application/ports/services/ai-service'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'
import type { RefinementPacing } from '@/application/ports/services/refinement-pacing'
import type { App } from '@/domain/models/app'

/**
 * {@link signalAiComputeWritePhase} for every row a BATCH create inserted.
 *
 * The batch create path never signalled the write phase, so on SQLite a
 * batch-created row kept its local baseline forever while the same row created
 * alone was refined. `rows` is the caller's own field map of each row, in
 * the order it was written, and `changes` the rows the write committed; the two
 * are paired by position, and a mismatch signals nothing rather than guess
 * which person-written value belongs to which row. The provider calls this
 * fans out to are paced per app by the refinement worker.
 */
export const signalAiComputeForBatchCreate = (params: {
  readonly app: App
  readonly tableName: string
  readonly rows: ReadonlyArray<Readonly<Record<string, unknown>>>
  readonly changes: ReadonlyArray<CommittedRowChange>
  /** The signed-in person the batch was written for; absent for a write no person made. */
  readonly requesterId?: string | undefined
}): Effect.Effect<void, never, AiService | AiComputeStatusRepository | RefinementPacing> => {
  const { app, tableName, rows: incoming } = params
  const inserted = params.changes.filter(
    (change) => change.tableName === tableName && change.event === 'insert'
  )
  if (inserted.length === 0) return Effect.void
  if (inserted.length !== incoming.length) {
    logWarning('[ai-compute] batch create rows and committed rows differ; nothing refined', {
      tableName,
      written: String(incoming.length),
      committed: String(inserted.length),
    })
    return Effect.void
  }
  return Effect.forEach(
    inserted,
    (change, index) =>
      signalAiComputeWritePhase({
        app,
        tableName,
        op: 'insert',
        recordId: change.recordId,
        incoming: incoming[index] ?? {},
        record: change.row ?? {},
        requesterId: params.requesterId,
      }),
    { discard: true }
  ).pipe(Effect.withSpan('ai-compute.signal-ai-compute-for-batch-create'))
}

/**
 * {@link signalAiComputeWritePhase} for every row a BATCH update changed: each
 * record's own fields as the caller wrote them, the row as it stood before and
 * as written. The batch update path never signalled its write phase, so on
 * SQLite a batch that rewrote a source kept the earlier refinement and was
 * never refined again. A row the caller did not name signals nothing.
 */
export const signalAiComputeForBatchUpdate = (params: {
  readonly app: App
  readonly tableName: string
  readonly records: readonly (AiComputeBatchWrite & { readonly id: string })[]
  readonly changes: ReadonlyArray<CommittedRowChange>
  /** The signed-in person the batch was written for; absent for a write no person made. */
  readonly requesterId?: string | undefined
  /** Per record, the reviewed fields whose proposal the batch accepted (already `refined`). */
  readonly acceptedOf?: (recordId: string) => ReadonlySet<string>
}): Effect.Effect<void, never, AiService | AiComputeStatusRepository | RefinementPacing> => {
  const { app, tableName } = params
  const incomingById = new Map(params.records.map((record) => [String(record.id), record.fields]))
  const updated = params.changes.filter(
    (change) =>
      change.tableName === tableName &&
      change.event === 'update' &&
      incomingById.has(change.recordId)
  )
  return Effect.forEach(
    updated,
    (change) =>
      signalAiComputeWritePhase({
        app,
        tableName,
        op: 'update',
        recordId: change.recordId,
        incoming: incomingById.get(change.recordId) ?? {},
        old: change.previous,
        record: change.row ?? {},
        requesterId: params.requesterId,
        ...(params.acceptedOf === undefined
          ? {}
          : { accepted: params.acceptedOf(change.recordId) }),
      }),
    { discard: true }
  ).pipe(Effect.withSpan('ai-compute.signal-ai-compute-for-batch-update'))
}

/**
 * {@link signalAiComputeWritePhase} for every row an upsert or an import
 * created or rewrote, each with its caller's fields (`incomingOf`) and the row
 * as it stood before. Those roads never signalled their write phase, so on
 * SQLite a row they rewrote kept its earlier refinement, marked `refined`, and
 * was never refined from its new source.
 */
export const signalAiComputeForRows = (params: {
  readonly app: App
  readonly tableName: string
  readonly changes: ReadonlyArray<CommittedRowChange>
  readonly incomingOf: IncomingOf
  /** The signed-in person the write was made for; absent for a write no person made. */
  readonly requesterId?: string | undefined
}): Effect.Effect<void, never, AiService | AiComputeStatusRepository | RefinementPacing> => {
  const { app, tableName, changes } = params
  const written = changes.filter(
    (change) =>
      change.tableName === tableName && (change.event === 'insert' || change.event === 'update')
  )
  return Effect.forEach(
    written,
    (change) =>
      signalAiComputeWritePhase({
        app,
        tableName,
        op: change.event === 'insert' ? 'insert' : 'update',
        recordId: change.recordId,
        incoming: params.incomingOf(change, changes) ?? {},
        old: change.previous,
        record: change.row ?? {},
        requesterId: params.requesterId,
      }),
    { discard: true }
  ).pipe(Effect.withSpan('ai-compute.signal-ai-compute-for-rows'))
}
