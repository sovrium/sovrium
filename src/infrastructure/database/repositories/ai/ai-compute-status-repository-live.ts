/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import {
  AiComputeStatusRepository,
  AiComputeStoreError,
} from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import {
  countLiveAiComputeProposals,
  deleteAiComputeStatus,
  dismissAiComputeProposals,
  listPendingAiComputeStatuses,
  readAiComputeStatus,
  readAiComputeStatusesForRecords,
  upsertAiComputeProposal,
  upsertAiComputeStatus,
} from '@/infrastructure/database/ai-compute-status-repository'
import { readAiComputeStatusesWithValues } from '@/infrastructure/database/ai-compute-status-with-values'
import {
  readCurrentFieldValue,
  readLiveRecordIds,
  readRecordPresence,
  readRefinementSnapshot,
  writeBackRefinedValue,
} from '@/infrastructure/database/ai-compute-writeback'
import { layerOverDatabase } from '@/infrastructure/database/drizzle/layer'
import { withinReachOf } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { ServerState } from '@/infrastructure/server/server-state'
import type { RefinementTurns } from '@/infrastructure/database/ai-refinement-turns'

const store =
  (step: AiComputeStoreError['step']) =>
  <A>(thunk: () => Promise<A>): Effect.Effect<A, AiComputeStoreError> =>
    Effect.tryPromise({ try: thunk, catch: (cause) => new AiComputeStoreError({ step, cause }) })

/** Whether a newer refinement of the field waits on this server. */
const hasSuccessorIn =
  (turns: RefinementTurns) => (key: Parameters<RefinementTurns['hasSuccessor']>[0]) =>
    Effect.sync(() => turns.hasSuccessor(key))

/**
 * Live `AiComputeStatusRepository` over the Drizzle status table and raw
 * write-back, its refinements taking turns in the server's own turn table
 * (`ServerState`).
 */
export const AiComputeStatusRepositoryLive = Layer.unwrap(
  Effect.map(ServerState, ({ refinementTurns }) => statusRepositoryOver(refinementTurns))
)

const statusRepositoryOver = (refinementTurns: RefinementTurns) =>
  layerOverDatabase(AiComputeStatusRepository, {
    readStatus: (db) => (key) => store('read-status')(() => readAiComputeStatus(db, key)),
    readStatusesForRecords: (db) => (appId, tableName, recordIds) =>
      store('read-status')(() => readAiComputeStatusesForRecords(db, appId, tableName, recordIds)),
    readStatusesWithValues: (db, dialect) => (appId, tableName, recordIds, fieldNames) =>
      store('read-status')(() =>
        readAiComputeStatusesWithValues(db, dialect, { appId, tableName, recordIds, fieldNames })
      ),
    upsertStatus: (db) => (key, status, options) =>
      store('write-status')(() => upsertAiComputeStatus(db, key, status, options)),
    upsertProposal: (db) => (key, proposal, attempt) =>
      store('write-status')(() => upsertAiComputeProposal(db, key, proposal, attempt)),
    countProposals: (db) => (key) =>
      store('read-status')(() => countLiveAiComputeProposals(db, key)),
    dismissProposals: (db) => (appId, tableName, fieldName, recordIds) =>
      store('write-status')(() =>
        dismissAiComputeProposals(db, { appId, tableName, fieldName }, recordIds)
      ),
    readFieldValue: (db, dialect) => (tableName, recordId, fieldName) =>
      store('read-value')(() =>
        readCurrentFieldValue({ client: db, dialect }, tableName, recordId, fieldName)
      ),
    readLiveRecordIds: (db, dialect) => (tableName, recordIds) =>
      Effect.flatMap(OrganizationBoundary, (reach) =>
        store('read-value')(() =>
          readLiveRecordIds(db, withinReachOf(dialect, reach), tableName, recordIds)
        )
      ),
    readRecordPresence: (db, dialect) => (tableName, recordId) =>
      store('read-value')(() => readRecordPresence({ client: db, dialect }, tableName, recordId)),
    deleteStatus: (db) => (key) => store('write-status')(() => deleteAiComputeStatus(db, key)),
    listPending: (db) => (appId, after, limit) =>
      store('read-status')(() => listPendingAiComputeStatuses(db, appId, after, limit)),
    readSnapshot: (db, dialect) => (tableName, recordId, fieldName, sourceFields) =>
      store('read-value')(() =>
        readRefinementSnapshot(
          { client: db, dialect },
          { tableName, recordId, fieldName, sourceFields }
        )
      ),
    writeBack: (db, dialect) => (params) =>
      writeBackRefinedValue(db, dialect, params).pipe(
        Effect.mapError((cause) => new AiComputeStoreError({ step: 'write-value', cause }))
      ),
    inTurn: () => refinementTurns.inTurn,
    hasSuccessor: () => hasSuccessorIn(refinementTurns),
    // SQLite has no change listener, so this process refines its own writes.
    refinesWritesInProcess: (_db, dialect) =>
      Effect.succeed(dialect.sql.byEngine({ sqlite: true, postgres: false })),
  })
