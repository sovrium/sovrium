/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Undo the record writes a run journalled (`run-write-journal.ts`), newest
 * first: when a run of an automation with `onFailure: rollback` ends failed,
 * timed out or exhausted, before each retry attempt (that attempt's writes
 * only), and when the stuck-run sweep ends such a run.
 *
 * Each write is undone by the run repository in one transaction, only where
 * the record still holds, as a whole, what the run wrote; a record someone
 * else changed, purged or froze since is left as it is. The undo is the engine's: it goes through
 * no write road, so it starts no record automation, sends no webhook, counts
 * toward no record-event depth, and is not journalled itself. What it did is
 * told by counts and record ids, never values. An undo the database stops in
 * favour of another transaction is run once more; stopped again, the record is
 * left and the run's error says why. A file a record step carried in
 * the values it wrote goes with the write undone, once nothing names it
 * (`run-write-files.ts`).
 */

import { Cause, Effect } from 'effect'
import { reportCommittedRows } from '@/application/ports/services/record-change-feed'
import { emitAuditEvent } from '@/application/use-cases/admin/audit-log-emit'
import { announceRecordWrites } from '@/application/use-cases/tables/record-change-announcement'
import { transactionConflictOf } from '@/domain/errors/transaction-conflict-error'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import {
  afterRestamp,
  restampOf,
  type RunWriteRestamp,
} from '@/domain/models/app/automations/run-write-restamp-service'
import { carriedFilesOf, removeCarriedFiles } from './run-write-files'
import type { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import type {
  RunWriteCascadeChild,
  RunWriteEntry,
  RunWriteJournalMethods,
  RunWriteTranslationMemory,
  RunWriteUndoOutcome,
  RunWriteUndoResult,
} from '@/application/ports/repositories/automations/run-write-journal-methods'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { FileStoredForWrite } from '@/application/ports/services/files-stored-for-write'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/** A record the undo left: as someone else made it, or as the run did when it was stopped. */
export interface LeftRecord {
  readonly tableName: string
  readonly recordId: string
  /** Another transaction stopped the undo twice: the record still holds what the run wrote. */
  readonly stopped?: true
}

/** What an undo did: how many writes it undid, and the records it left. */
export interface UndoTally {
  readonly undone: number
  readonly left: readonly LeftRecord[]
}

const NOTHING_UNDONE: UndoTally = { undone: 0, left: [] }

/** The most records the run's error names. */
const MAX_NAMED = 20

/**
 * The line a rolled-back run's error gains: `N record writes undone, M left as
 * it was: <table> <id>, …`, ids only, at most 20 named, those whose undo was
 * stopped first.
 */
export const undoSummaryLine = (tally: UndoTally): string => {
  const writes = tally.undone === 1 ? 'record write' : 'record writes'
  const head = `${String(tally.undone)} ${writes} undone, ${String(tally.left.length)} left as it was`
  if (tally.left.length === 0) return head
  const named = tally.left
    .toSorted((a, b) => Number(b.stopped ?? false) - Number(a.stopped ?? false))
    .slice(0, MAX_NAMED)
    .map(({ tableName, recordId, stopped }) =>
      stopped === true
        ? `${tableName} ${recordId} (its undo was stopped twice by another write)`
        : `${tableName} ${recordId}`
    )
  const more = tally.left.length > MAX_NAMED ? ', …' : ''
  return `${head}: ${named.join(', ')}${more}`
}

/** The journalled values of an entry, as {@link valuesOf} reads them. */
interface JournalledValues {
  readonly before: Readonly<Record<string, unknown>>
  readonly after: Readonly<Record<string, unknown>>
  readonly children?: readonly RunWriteCascadeChild[]
  readonly translationMemory?: RunWriteTranslationMemory
  /** The files the write itself stored, which go once it is undone. */
  readonly files: readonly FileStoredForWrite[]
}

const isRow = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** A deletion's cascaded records as journalled, keeping only well-formed ones. */
const childrenOf = (value: unknown): readonly RunWriteCascadeChild[] =>
  Array.isArray(value)
    ? value.filter(
        (child): child is RunWriteCascadeChild =>
          isRow(child) &&
          typeof child['tableName'] === 'string' &&
          typeof child['recordId'] === 'string' &&
          (typeof child['deletedAt'] === 'string' || child['deletedAt'] === null)
      )
    : []

const isText = (value: unknown): value is string => typeof value === 'string'

/** A translate step's journalled memory, or `undefined` when there is none or it is malformed. */
const translationMemoryOf = (value: unknown): RunWriteTranslationMemory | undefined => {
  if (!isRow(value) || !Array.isArray(value['written']) || !Array.isArray(value['before']))
    return undefined
  const written = value['written'].filter(
    (item): item is RunWriteTranslationMemory['written'][number] =>
      isRow(item) && isText(item['fieldName']) && isText(item['language'])
  )
  const before = value['before'].filter(
    (row): row is RunWriteTranslationMemory['before'][number] =>
      isRow(row) &&
      ['fieldName', 'language', 'sourceHash', 'settingsHash', 'valueHash'].every((key) =>
        isText(row[key])
      )
  )
  return { written, before }
}

/** The journalled values of an entry, or `undefined` when they cannot be read. */
const valuesOf = (entry: RunWriteEntry): JournalledValues | undefined => {
  const parsed = parseJsonText(entry.previous)
  if (!isRow(parsed)) return undefined
  const { before, after, children } = parsed
  if (!isRow(before) || !isRow(after)) return undefined
  const translationMemory = translationMemoryOf(parsed['translationMemory'])
  return {
    before,
    after,
    children: childrenOf(children),
    files: carriedFilesOf(parsed['files']),
    ...(translationMemory === undefined ? {} : { translationMemory }),
  }
}

const LEFT: RunWriteUndoResult = { outcome: 'left', changes: [] }

const recordKey = (tableName: string, recordId: string): string => `${tableName}\u0000${recordId}`

/** Whether the database stopped the undo in favour of another transaction: nothing of it was kept. */
const wasStopped = (error: unknown): boolean => transactionConflictOf(error) !== undefined

/** Say which write of which run was not undone: an error when it was stopped twice. */
const logNotUndone = (
  entry: { readonly runId: string; readonly tableName: string; readonly recordId: string },
  error: unknown
): Effect.Effect<void> =>
  wasStopped(error)
    ? Effect.logError(
        `Automation run ${entry.runId}: its write of ${entry.tableName} ${entry.recordId} is not undone, another write stopped the undo twice`,
        error
      )
    : Effect.logWarning('Automation run write not undone', error)

/** One entry's undo, and what the pass keeps of it. */
interface EntryUndo extends RunWriteUndoResult {
  readonly restampOf?: RunWriteRestamp
  readonly stopped?: true
}

/** Undo one entry; a store failure (a record frozen by an approval, say) leaves it. */
const undoEntry = (
  store: RunWriteJournalMethods,
  app: App,
  entry: RunWriteEntry & { readonly runId: string; readonly recordId: string },
  restamp: RunWriteRestamp | undefined
): Effect.Effect<EntryUndo, never, TableRepository | OrganizationBoundary> => {
  const journalled = valuesOf(entry)
  if (journalled === undefined) return Effect.succeed(LEFT)
  const { files, ...written } = journalled
  const values = { ...written, after: afterRestamp(journalled.after, restamp) }
  const table = app.tables?.find((candidate) => candidate.name === entry.tableName)
  return store
    .undoRecordWrite({
      entryId: entry.id,
      runId: entry.runId,
      seq: entry.seq,
      appId: app.name,
      ...(servesOrganizations(app) ? { servesOrganizations: true } : {}),
      tables: app.tables,
      tableName: entry.tableName,
      ...(table?.id === undefined ? {} : { tableId: String(table.id) }),
      recordId: entry.recordId,
      kind: entry.kind,
      ...values,
    })
    .pipe(
      Effect.retry({ times: 1, while: wasStopped }),
      Effect.tapCause((cause) => logNotUndone(entry, Cause.squash(cause))),
      // A record the database refuses to change (a lock, a constraint) is
      // left as it is, and named in the run's error like any record left.
      Effect.catch((error) =>
        Effect.succeed<EntryUndo>(wasStopped(error) ? { ...LEFT, stopped: true } : LEFT)
      ),
      // A write left as it is keeps its files; so does one another undoer took.
      Effect.tap((result) =>
        result.outcome === 'undone' ? removeCarriedFiles(app, files) : Effect.void
      ),
      Effect.map((result) =>
        result.restamped === undefined
          ? result
          : { ...result, restampOf: restampOf(result.restamped, journalled.before) }
      )
    )
}

/**
 * The pass so far: the tally, and the records it restamped. The undo of a
 * restamped update also rewrote the older entries of its record in the journal;
 * the pass compares the entries it read before that with the same substitution.
 */
interface UndoPass {
  readonly tally: UndoTally
  readonly restamps: ReadonlyMap<string, RunWriteRestamp>
}

/** Fold one entry's outcome into the tally; an entry another undo took (`gone`) counts nothing. */
const tallied = (tally: UndoTally, entry: LeftRecord, outcome: RunWriteUndoOutcome): UndoTally => {
  if (outcome === 'gone') return tally
  return outcome === 'undone'
    ? { ...tally, undone: tally.undone + 1 }
    : { ...tally, left: [...tally.left, entry] }
}

/** What one pass undoes: the run's entries past `afterSeq`, through `store`. */
interface UndoRange {
  readonly store: RunWriteJournalMethods
  readonly runId: string
  readonly app: App
  readonly afterSeq?: number
}

/** The range's entries, newest first; `unreadable` when the journal cannot be read. */
const listRange = (
  range: UndoRange,
  unreadable: readonly RunWriteEntry[]
): Effect.Effect<readonly RunWriteEntry[]> =>
  range.store
    .listRunWrites({
      runId: range.runId,
      ...(range.afterSeq === undefined ? {} : { afterSeq: range.afterSeq }),
    })
    .pipe(
      Effect.tapCause((cause) =>
        Effect.logWarning('Automation run writes unreadable for undo', Cause.squash(cause))
      ),
      Effect.orElseSucceed(() => unreadable)
    )

const keyOf = (entry: RunWriteEntry): string | undefined =>
  entry.recordId === undefined ? undefined : recordKey(entry.tableName, entry.recordId)

/**
 * What is left to undo once another undoer took `taken`: that undoer may have
 * rewritten the older entries of the same record (`automation-run-write-restamp.ts`),
 * so those are read again, and only when there are some. Unreadable, the
 * entries read before are undone as they are, never dropped.
 */
const restAfterGone = (
  range: UndoRange,
  taken: RunWriteEntry,
  rest: readonly RunWriteEntry[]
): Effect.Effect<readonly RunWriteEntry[]> => {
  const key = keyOf(taken)
  if (!rest.some((older) => keyOf(older) === key)) return Effect.succeed(rest)
  return Effect.map(listRange(range, rest), (fresh) =>
    fresh === rest ? rest : fresh.filter((older) => older.seq < taken.seq)
  )
}

/**
 * Undo `entries` (newest first) one by one. An entry another undoer took
 * (`gone`) means it may have rewritten the older entries of that record: those
 * are read again before going on ({@link restAfterGone}), so they are compared
 * with what it left. Each read keeps only entries older than the one taken, so
 * two undoers finding each other's entries gone still end.
 */
const undoEntries = (
  range: UndoRange,
  entries: readonly RunWriteEntry[],
  pass: UndoPass
): Effect.Effect<UndoPass, never, TableRepository | OrganizationBoundary> =>
  Effect.suspend(() => {
    const [entry, ...rest] = entries
    if (entry === undefined) return Effect.succeed(pass)
    const { recordId } = entry
    if (recordId === undefined) return undoEntries(range, rest, pass)
    const key = recordKey(entry.tableName, recordId)
    const target = { ...entry, runId: range.runId, recordId }
    return undoEntry(range.store, range.app, target, pass.restamps.get(key)).pipe(
      Effect.tap((result) => reportCommittedRows(result.changes)),
      Effect.flatMap((result) => {
        const next: UndoPass = {
          tally: tallied(
            pass.tally,
            {
              ...{ tableName: entry.tableName, recordId },
              ...(result.stopped === undefined ? {} : { stopped: result.stopped }),
            },
            result.outcome
          ),
          restamps:
            result.restampOf === undefined
              ? pass.restamps
              : new Map([...pass.restamps, [key, result.restampOf]]),
        }
        if (result.outcome !== 'gone') return undoEntries(range, rest, next)
        return Effect.flatMap(restAfterGone(range, entry, rest), (older) =>
          undoEntries(range, older, next)
        )
      })
    )
  })

/**
 * Undo the run's journalled writes past `afterSeq` (all of them when absent),
 * newest first, then forget them. Each entry goes with its own undo, so an
 * undo interrupted and run again (a later sweep) counts only what it had not
 * done, and two undoers of one journal undo each write once. An entry whose
 * write never answered its record's id is forgotten without counting. Each
 * record changed back is announced to the app's live subscribers, as any write is.
 */
export const undoRunWrites = (
  input: UndoRange
): Effect.Effect<UndoTally, never, TableRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const { store, runId, afterSeq } = input
    const range = { runId, ...(afterSeq === undefined ? {} : { afterSeq }) }
    // Unreadable, nothing can be undone: the run keeps its writes, as `keep` would.
    const entries = yield* listRange(input, [])
    const pass = yield* announceRecordWrites(input.app)(
      undoEntries(input, entries, { tally: NOTHING_UNDONE, restamps: new Map() })
    )
    const { tally } = pass
    yield* store.clearRunWrites(range).pipe(
      Effect.tapCause((cause) =>
        Effect.logWarning('Automation run writes not cleared after undo', Cause.squash(cause))
      ),
      // The rows go with the run at retention at the latest.
      Effect.ignore
    )
    return tally
  }).pipe(Effect.withSpan('automations.undo-run-writes'))

/**
 * Write the audit entry of an undone run: its counts, never a value. Keyed on
 * the run; the actor is the engine.
 */
export const auditRolledBack = (input: {
  readonly runId: string
  readonly automationName: string
  readonly tally: UndoTally
}): Effect.Effect<void, never, AuditLogRepository> =>
  emitAuditEvent({
    action: AUDIT_ACTIONS.AUTOMATION_RUN_ROLLED_BACK,
    actor: { id: null, type: 'system', role: 'system' },
    resourceId: input.runId,
    severity: 'warning',
    result: 'success',
    metadata: {
      automation: input.automationName,
      undone: input.tally.undone,
      leftAsItWas: input.tally.left.length,
    },
  }).pipe(Effect.withSpan('automations.audit-rolled-back'))
