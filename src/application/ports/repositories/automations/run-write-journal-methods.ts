/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The run repository's methods for the record writes a run of an automation
 * with `onFailure: rollback` journals (`system.automation_run_writes`), and for
 * undoing one of them on a table of the app.
 */

import type { AutomationRunDatabaseError } from './automation-run-repository'
import type { RecordTranslationMemory } from '@/application/ports/repositories/ai/record-translation-memory-repository'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'
import type { Table } from '@/domain/models/app/tables'
import type { Effect } from 'effect'

/** What a journalled write did to its record. */
export type RunWriteKind = 'create' | 'update' | 'delete'

/** The app's tables, which say where each table's rows are read and written. */
export type RunWriteTables = readonly Table[] | undefined

/** One journalled write, as the undo reads it. */
export interface RunWriteEntry {
  readonly id: string
  readonly seq: number
  readonly tableName: string
  /** Absent while the write that creates the record has not answered its id. */
  readonly recordId: string | undefined
  readonly kind: RunWriteKind
  /** JSON text: `{ before, after, children?, filesLetGo? }`, the columns the write changed. */
  readonly previous: string
}

/** How many writes a run journalled, the bytes their values take, and its last position. */
export interface RunWriteTotals {
  readonly entries: number
  readonly bytes: number
  readonly lastSeq: number
}

/**
 * What an undo did to one record: restored, left as someone else made it, or
 * nothing at all because another undo of the same journal took its entry first.
 */
export type RunWriteUndoOutcome = 'undone' | 'left' | 'gone'

/** A record a deletion's cascade reaches, with its deletion stamp as stored text. */
export interface RunWriteCascadeChild {
  readonly tableName: string
  readonly recordId: string
  readonly deletedAt: string | null
}

/** What an undo did, and the rows it changed, for the change stream. */
export interface RunWriteUndoResult {
  readonly outcome: RunWriteUndoOutcome
  readonly changes: readonly CommittedRowChange[]
  /**
   * For an undone update: the columns the restore could not set back, as
   * stored now (an update stamp its trigger set again).
   */
  readonly restamped?: Readonly<Record<string, unknown>>
}

/**
 * A translate step's memory around its write: the fields and languages it
 * wrote, and what was remembered of them before the write (hashes only). An
 * undone write puts that memory back, so a field and language remembered by
 * no row before are remembered by none after.
 */
export interface RunWriteTranslationMemory {
  readonly written: ReadonlyArray<{ readonly fieldName: string; readonly language: string }>
  readonly before: readonly RecordTranslationMemory[]
}

/** The run's two bounds: entries and journalled bytes. */
export interface RunWriteBounds {
  readonly writes: number
  readonly bytes: number
}

/** A run that ended with its journal still there: its undo is owed. */
export interface RunOwingUndo {
  readonly id: string
  readonly automationName: string
  /** The status the run ended on. */
  readonly status: string
}

/**
 * An end that keeps the run's writes deletes its journal in the transaction
 * that writes it, so a failed run's journal means an undo is owed. With
 * `owner`, the end lands only while the run is still that runtime's: a run
 * closed or taken over elsewhere keeps both its status and its journal.
 */
export interface RunEndForget {
  readonly owner?: string | undefined
}

/** The journal members of `AutomationRunRepository`. */
export interface RunWriteJournalMethods {
  /**
   * The runs that ended (no longer queued, running or paused) with journal
   * entries left, in ONE statement over the journal: a sweep closed them and
   * stopped before their undo finished. With `closedBefore`, only the runs
   * closed before that instant (or with no close recorded).
   */
  readonly endedRunsOwingUndo: (input?: {
    readonly closedBefore?: Date | undefined
  }) => Effect.Effect<readonly RunOwingUndo[], AutomationRunDatabaseError>
  /** The run's totals: one read of the (`run_id`, `seq`) index. */
  readonly runWriteTotals: (
    runId: string
  ) => Effect.Effect<RunWriteTotals, AutomationRunDatabaseError>
  /**
   * Append an entry at the run's next position, the position allocated and the
   * two bounds judged by the insert statement itself; answers its id, or
   * `undefined` when the entry would pass a bound. Branches appending at once
   * may pass a bound by at most one entry each.
   */
  readonly appendRunWrite: (input: {
    readonly runId: string
    readonly tableName: string
    readonly recordId: string | undefined
    readonly kind: RunWriteKind
    readonly previous: string
    readonly bytes: number
    readonly bounds: RunWriteBounds
  }) => Effect.Effect<string | undefined, AutomationRunDatabaseError>
  /** Complete an entry once its write answered: the record's id and what the write left. */
  readonly completeRunWrite: (input: {
    readonly id: string
    readonly recordId: string
    readonly previous: string
    readonly bytes: number
  }) => Effect.Effect<void, AutomationRunDatabaseError>
  /** Drop one entry: its write did not happen. */
  readonly dropRunWrite: (id: string) => Effect.Effect<void, AutomationRunDatabaseError>
  /**
   * The run's entries past `afterSeq` (all of them when absent), newest first;
   * with `replacingFiles`, only those listing files their write replaced.
   */
  readonly listRunWrites: (input: {
    readonly runId: string
    readonly afterSeq?: number
    readonly replacingFiles?: true
  }) => Effect.Effect<readonly RunWriteEntry[], AutomationRunDatabaseError>
  /**
   * Delete the run's entries past `afterSeq` (all of them when absent). With
   * `owner`, only while the run is still that runtime's, checked in the same
   * transaction as the journaled writes' fence (on PostgreSQL holding the run's
   * row): a run closed or taken over elsewhere keeps its entries for the road
   * that closed it, which undoes them.
   */
  readonly clearRunWrites: (input: {
    readonly runId: string
    readonly afterSeq?: number
    readonly owner?: string | undefined
  }) => Effect.Effect<void, AutomationRunDatabaseError>
  /**
   * One record of an app table as stored, every column, read where the
   * records API reads it, each value so that two different stored values never
   * read the same; `undefined` when no row has the id, the app has no such
   * table, or the row belongs to another organisation than `organizationId`.
   */
  readonly readStoredRecord: (input: {
    readonly tables: RunWriteTables
    readonly tableName: string
    readonly recordId: string
    readonly organizationId?: string | undefined
  }) => Effect.Effect<Readonly<Record<string, unknown>> | undefined, AutomationRunDatabaseError>
  /** The records the config deletes with a record (`onDelete: 'cascade'`), with their deletion stamps. */
  readonly readCascadeChildren: (input: {
    readonly tables: RunWriteTables
    readonly tableName: string
    readonly recordId: string
  }) => Effect.Effect<readonly RunWriteCascadeChild[], AutomationRunDatabaseError>
  /**
   * Undo one write in one transaction, its entry deleted with it: the stored
   * row is locked, and changed only when every column the write changed still
   * holds what it wrote. A created record nothing points to is then deleted
   * for good, with its AI-field statuses and translation memory; an updated
   * one gets its stored values back (never a computed
   * column); a deleted one still in the trash is taken out of it, with what its
   * cascade put there. A record no row holds is never inserted again. An
   * undone translate update puts the translation memory of what it wrote back
   * as it was before, in the same transaction.
   * Otherwise it is `left`. It starts no record trigger and no webhook; each
   * record changed back gets one activity entry by the engine, naming no value.
   */
  readonly undoRecordWrite: (input: {
    readonly entryId: string
    /**
     * The entry's run and position: an update undone while its stamp is set
     * again has the older entries of its record rewritten in the same transaction.
     */
    readonly runId: string
    readonly seq: number
    /** The app the record belongs to, which keys its AI-field statuses. */
    readonly appId: string
    /**
     * Whether the app serves several organisations: only a record of the run's
     * own is then changed back, and its activity entry is filed there.
     */
    readonly servesOrganizations?: boolean
    readonly tables: RunWriteTables
    readonly tableName: string
    /** The table's id in the app, for the activity entry of a record changed back. */
    readonly tableId?: string
    readonly recordId: string
    readonly kind: RunWriteKind
    readonly before: Readonly<Record<string, unknown>>
    readonly after: Readonly<Record<string, unknown>>
    readonly children?: readonly RunWriteCascadeChild[]
    /** For a translate step's update: the memory it put back when undone. */
    readonly translationMemory?: RunWriteTranslationMemory
  }) => Effect.Effect<RunWriteUndoResult, AutomationRunDatabaseError>
}
