/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The AI-compute refinement store: one status row per (app, table, record,
 * field), plus the read and origin-marked write-back of the refined column.
 *
 * The status row is what makes refinement best-effort with respect to the
 * PROVIDER — a provider that is down or answers prose is recorded there and the
 * deterministic baseline stands. It is not best-effort with respect to this
 * store: a failure here is exactly what the row cannot record, so every method
 * declares {@link AiComputeStoreError} and names the step that failed.
 */

import { Context, Data, type Effect } from 'effect'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'

/**
 * `proposed` is a reviewed field's (`review: true`): the model's answer waits
 * beside the record as `proposal`, never in its column, until a person accepts
 * or dismisses it.
 */
export type AiComputeStatusValue = 'pending' | 'refined' | 'failed' | 'skipped' | 'proposed'

export interface AiComputeStatusKey {
  readonly appId: string
  readonly tableName: string
  readonly recordId: string
  readonly fieldName: string
}

export interface AiComputeFieldStatus {
  readonly status: AiComputeStatusValue
  readonly attempt: number
  readonly error?: string
  /**
   * A reviewed field's waiting proposal, in the form the field stores values:
   * present only while `status` is `proposed`. A proposal older than its
   * lifetime is read as `skipped`, without it.
   */
  readonly proposal?: string
}

/**
 * A database operation backing a refinement failed.
 *
 * `step` names which operation failed, because they mean different things to an
 * operator: a failed status write is a stuck refinement, while a failed
 * write-back is a refinement that was computed and then lost.
 */
/**
 * What a refinement is computed from, read from its record when it starts:
 * each source field and the field's own value in their text form (as the
 * database casts them), and the field's value as stored.
 */
export interface RefinementSnapshot {
  /** Each source in the database's text form: compared by the write-back, never sent. */
  readonly sources: Readonly<Record<string, string | null>>
  /** Each source as stored, which the request shows as the record shows it. */
  readonly sourceValues: Readonly<Record<string, unknown>>
  readonly value: unknown
  readonly valueText: string | null
  /**
   * Whether the record is in the trash: it still exists, but is not refined
   * until restored. Absent where the reader did not look (a record live then).
   */
  readonly deleted?: boolean
}

export class AiComputeStoreError extends Data.TaggedError('AiComputeStoreError')<{
  readonly step: 'read-status' | 'write-status' | 'read-value' | 'write-value'
  readonly cause: unknown
}> {}

export class AiComputeStatusRepository extends Context.Service<
  AiComputeStatusRepository,
  {
    readonly readStatus: (
      key: Readonly<AiComputeStatusKey>
    ) => Effect.Effect<AiComputeFieldStatus | undefined, AiComputeStoreError>
    /** Every field status of the given records, keyed by record id then field name. */
    readonly readStatusesForRecords: (
      appId: string,
      tableName: string,
      recordIds: readonly (string | number)[]
    ) => Effect.Effect<
      ReadonlyMap<string, Readonly<Record<string, AiComputeFieldStatus>>>,
      AiComputeStoreError
    >
    /**
     * The statuses of the given records, read in ONE statement with the
     * current value of each of `fieldNames` (the table's AI fields): a status
     * and the value it describes come from one snapshot.
     */
    readonly readStatusesWithValues: (
      appId: string,
      tableName: string,
      recordIds: readonly (string | number)[],
      fieldNames: readonly string[]
    ) => Effect.Effect<
      {
        readonly statuses: ReadonlyMap<string, Readonly<Record<string, AiComputeFieldStatus>>>
        readonly values: ReadonlyMap<string, Readonly<Record<string, unknown>>>
      },
      AiComputeStoreError
    >
    readonly upsertStatus: (
      key: Readonly<AiComputeStatusKey>,
      status: AiComputeStatusValue,
      options?: { readonly attempt?: number; readonly error?: string }
    ) => Effect.Effect<void, AiComputeStoreError>
    /**
     * Hold a reviewed field's proposal (`proposed`), in the form the field
     * stores values, replacing the one that waited. The record's column is
     * never written.
     */
    readonly upsertProposal: (
      key: Readonly<AiComputeStatusKey>,
      proposal: string,
      attempt: number
    ) => Effect.Effect<void, AiComputeStoreError>
    /** How many live proposals of the key's field wait on records other than the key's own. */
    readonly countProposals: (
      key: Readonly<AiComputeStatusKey>
    ) => Effect.Effect<number, AiComputeStoreError>
    /**
     * Remove the waiting proposals of a field on the given records: each reads
     * `skipped` and keeps its value. Resolves to how many it ends.
     */
    readonly dismissProposals: (
      appId: string,
      tableName: string,
      fieldName: string,
      recordIds: readonly string[]
    ) => Effect.Effect<number, AiComputeStoreError>
    /** The column's current raw stored value — the override re-check reads it. */
    readonly readFieldValue: (
      tableName: string,
      recordId: string,
      fieldName: string
    ) => Effect.Effect<unknown, AiComputeStoreError>
    /**
     * The live rows among `recordIds` (none in the trash), each as its own id:
     * two spellings of one row's key resolve to it once. A row outside the
     * caller's reach is no row, so naming one answers as a missing record.
     */
    readonly readLiveRecordIds: (
      tableName: string,
      recordIds: readonly string[]
    ) => Effect.Effect<readonly string[], AiComputeStoreError, OrganizationBoundary>
    /** Whether a record is live, in the trash (soft-deleted), or gone. */
    readonly readRecordPresence: (
      tableName: string,
      recordId: string
    ) => Effect.Effect<'live' | 'deleted' | 'gone', AiComputeStoreError>
    /** Delete a field's status row: a mark whose record or field no longer exists. */
    readonly deleteStatus: (
      key: Readonly<AiComputeStatusKey>
    ) => Effect.Effect<void, AiComputeStoreError>
    /** One page of the app's fields marked `pending`, in key order after `after`. */
    readonly listPending: (
      appId: string,
      after: Readonly<AiComputeStatusKey> | undefined,
      limit: number
    ) => Effect.Effect<readonly AiComputeStatusKey[], AiComputeStoreError>
    /** The record's sources and the field's value, as a refinement starting now reads them. */
    readonly readSnapshot: (
      tableName: string,
      recordId: string,
      fieldName: string,
      sourceFields: readonly string[]
    ) => Effect.Effect<RefinementSnapshot | undefined, AiComputeStoreError>
    /**
     * Write the refined value back, origin-marked; no automation or webhook
     * fires. ONE conditional statement: it holds only while the record's
     * sources and the field's value are still `expected`, and resolves to
     * whether it wrote. When it writes, the field's status becomes `refined`
     * in the same transaction.
     */
    readonly writeBack: (params: {
      readonly appId: string
      readonly tableName: string
      readonly recordId: string
      readonly fieldName: string
      readonly value: unknown
      readonly expected: RefinementSnapshot
      /** Recorded with `refined`, in the value's own transaction. */
      readonly attempt: number
    }) => Effect.Effect<boolean, AiComputeStoreError>
    /**
     * Run one refinement of a field in its turn: at most one runs per field
     * at a time in this process, and at most one waits behind it. A request
     * arriving while one already waits replaces it, the replaced one ending
     * without running (`undefined`), so a rapid series of edits queues no more
     * than one refinement.
     */
    readonly inTurn: <A, E, R>(
      key: Readonly<AiComputeStatusKey>,
      run: Effect.Effect<A, E, R>
    ) => Effect.Effect<A | undefined, E, R>
    /** Whether a newer refinement of the field waits for its turn. */
    readonly hasSuccessor: (key: Readonly<AiComputeStatusKey>) => Effect.Effect<boolean>
    /**
     * Whether a write's refinement is this process's to start. A backend with a
     * change listener (PostgreSQL) refines each write as its notification
     * arrives; one without (SQLite) has nothing else to pick the write up, so
     * the write phase enqueues the refinement itself.
     */
    readonly refinesWritesInProcess: Effect.Effect<boolean>
  }
>()('AiComputeStatusRepository') {}
