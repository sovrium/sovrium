/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The journal of a run of an automation with `onFailure: rollback`: every
 * record write a step makes, a code step's `context.actions` included, is
 * entered here before it is made, so a failed run can undo it
 * (`undo-run-writes.ts`). A run with `keep`, the default, has no journal and
 * pays nothing for it.
 *
 * Each write reads the record first (an update or a deletion), appends its
 * entry (the append itself allocating its position and judging the run's two
 * bounds, so branches running at once neither collide nor race the check),
 * writes, then reads the record again and keeps the columns the write
 * changed, as they were and as it left them; a deletion keeps only its stamps
 * and the records its cascade put in the trash, never the record's values. The write and its entry are
 * separate statements: the write road owns its own transaction. The entry is
 * appended before the write and completed after it, so a server stopping
 * between the two leaves an entry the undo cannot verify, which it leaves as
 * it is (a created record's entry has no id until its write answers).
 */

import { Cause, Data, Effect } from 'effect'
import {
  AutomationRunRepository,
  type AutomationRunDatabaseError,
} from '@/application/ports/repositories/automations/automation-run-repository'
import {
  resolveAutomationUndoBounds,
  undoBytesBoundError,
  undoWritesBoundError,
} from '@/domain/models/process-env/automation-undo-bounds'
import type { StepContext } from './types'
import type {
  RunWriteBounds,
  RunWriteCascadeChild,
  RunWriteJournalMethods,
  RunWriteKind,
  RunWriteTables,
  RunWriteTranslationMemory,
} from '@/application/ports/repositories/automations/run-write-journal-methods'

/** A record write the journal refused, or could not enter: nothing was written. */
export class RunWriteJournalRefusal extends Data.TaggedError('RunWriteJournalRefusal')<{
  readonly message: string
}> {}

/** The record a write targets: its table, its id (absent for a create), and what it does. */
export interface RunWriteTarget {
  readonly tableName: string
  readonly recordId?: string
  readonly kind: RunWriteKind
  /** The values the write hands its road: what a create's entry is estimated from. */
  readonly fields?: Readonly<Record<string, unknown>>
  /** A translate step's update: the memory its undo puts back. */
  readonly translationMemory?: RunWriteTranslationMemory
}

/** The journal a run's record writes pass through. */
export interface RunWriteJournal {
  readonly runId: string
  /** Enter `write` in the journal around it; `idOf` reads a created record's id from its answer. */
  readonly around: <A, E, R>(
    target: RunWriteTarget,
    write: Effect.Effect<A, E, R>,
    idOf: (written: A) => string | undefined
  ) => Effect.Effect<A, E | RunWriteJournalRefusal, R>
  /** The journal's position now: what an attempt about to start undoes back to. */
  readonly position: Effect.Effect<number>
  /** Forget the entries past `afterSeq` (all of them when absent): kept, or undone. */
  readonly forget: (afterSeq?: number) => Effect.Effect<void>
  /** The repository behind it, for the undo. */
  readonly store: RunWriteJournalMethods
}

/** A value as the journal keeps it: JSON, a large integer as text. */
export const journalText = (value: unknown): string =>
  JSON.stringify(value === undefined ? null : value, (_key, inner: unknown) =>
    typeof inner === 'bigint' ? inner.toString() : inner
  )

const byteLength = (text: string): number => new TextEncoder().encode(text).byteLength

/** The columns whose value differs between the two reads of the record. */
const changedColumns = (
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>
): readonly string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (column) => journalText(before[column]) !== journalText(after[column])
  )

const pick = (
  row: Readonly<Record<string, unknown>>,
  columns: readonly string[]
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(columns.map((column) => [column, row[column] ?? null]))

/** What an entry keeps: the values before and after, and a deletion's cascaded records. */
export interface EntryValues {
  readonly before: Record<string, unknown>
  readonly after: Record<string, unknown>
  readonly children?: readonly RunWriteCascadeChild[]
}

/**
 * What an entry keeps once its write answered: a create keeps the record as
 * written; an update the changed columns before and after; a deletion only
 * the changed columns after (its deletion stamps), never a copy of the
 * record, since a deleted record comes back only from the trash.
 * `undefined` when the write changed nothing.
 */
export const entryValues = (
  kind: RunWriteKind,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>> | undefined
): EntryValues | undefined => {
  if (after === undefined) return undefined
  if (kind === 'create') return { before: {}, after: { ...after } }
  const changed = changedColumns(before, after)
  if (changed.length === 0) return undefined
  return {
    before: kind === 'delete' ? {} : { ...pick(before, changed) },
    after: { ...pick(after, changed) },
  }
}

/**
 * The records a deletion's cascade put in the trash: those live before the
 * write and in the trash after it, with the stamp it left on each.
 */
export const cascadedChildren = (
  live: readonly RunWriteCascadeChild[],
  now: readonly RunWriteCascadeChild[]
): readonly RunWriteCascadeChild[] => {
  const wasLive = new Set(live.map((child) => `${child.tableName}\u0000${child.recordId}`))
  return now.filter(
    (child) => child.deletedAt !== null && wasLive.has(`${child.tableName}\u0000${child.recordId}`)
  )
}

/** A journal store failure, logged with its cause, refusing the write. */
const refusedOn =
  (reason: string) =>
  <A>(effect: Effect.Effect<A, AutomationRunDatabaseError>) =>
    effect.pipe(
      Effect.tapCause((cause) =>
        Effect.logWarning('Automation run write journal unavailable', Cause.squash(cause))
      ),
      Effect.mapError(() => new RunWriteJournalRefusal({ message: reason }))
    )

const UNAVAILABLE = 'The record write could not be kept to undo; nothing was written.'

/** Which bound a refused append passed, named for the step's error. */
const boundRefusal = (input: {
  readonly tableName: string
  readonly entries: number
  readonly bounds: RunWriteBounds
}): string =>
  input.entries >= input.bounds.writes
    ? undoWritesBoundError(input.tableName, input.bounds.writes)
    : undoBytesBoundError(input.tableName, input.bounds.bytes)

/** Where the journal reads the app's tables, and its run. */
interface JournalScope {
  readonly store: RunWriteJournalMethods
  readonly runId: string
  readonly tables: RunWriteTables
  readonly bounds: RunWriteBounds
}

/** What a write was before it was made: the record, and a deletion's live cascaded records. */
interface WriteBefore {
  readonly record: Readonly<Record<string, unknown>>
  readonly liveChildren: readonly RunWriteCascadeChild[]
}

/** Read the record a write targets, before it (an update or a deletion). */
const readBefore = (
  scope: JournalScope,
  target: RunWriteTarget
): Effect.Effect<WriteBefore, RunWriteJournalRefusal> =>
  Effect.gen(function* () {
    const { tableName, recordId } = target
    if (recordId === undefined) return { record: {}, liveChildren: [] }
    const at = { tables: scope.tables, tableName, recordId }
    const record = (yield* refusedOn(UNAVAILABLE)(scope.store.readStoredRecord(at))) ?? {}
    if (target.kind !== 'delete') return { record, liveChildren: [] }
    const children = yield* refusedOn(UNAVAILABLE)(scope.store.readCascadeChildren(at))
    return { record, liveChildren: children.filter((child) => child.deletedAt === null) }
  })

/**
 * Complete an entry once its write answered. A failure here comes after the
 * write was made: it is logged and the run goes on, the entry left as the undo
 * will find it (unverifiable, so the record is left as it is).
 */
const completeEntry = (
  scope: JournalScope,
  input: {
    readonly entryId: string
    readonly target: RunWriteTarget
    readonly recordId: string
    readonly before: WriteBefore
  }
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const { store, tables } = scope
    const at = { tables, tableName: input.target.tableName, recordId: input.recordId }
    const after = yield* store.readStoredRecord(at)
    const values = entryValues(input.target.kind, input.before.record, after)
    if (values === undefined) return yield* store.dropRunWrite(input.entryId)
    const children =
      input.before.liveChildren.length === 0
        ? []
        : cascadedChildren(input.before.liveChildren, yield* store.readCascadeChildren(at))
    const { translationMemory } = input.target
    const previous = journalText({
      ...values,
      ...(children.length === 0 ? {} : { children }),
      ...(translationMemory === undefined ? {} : { translationMemory }),
    })
    yield* store.completeRunWrite({
      id: input.entryId,
      recordId: input.recordId,
      previous,
      bytes: byteLength(previous),
    })
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning('Automation run write journal entry left incomplete', Cause.squash(cause))
    ),
    // The write is made: failing the step now would not unmake it. The entry
    // stays incomplete, and the undo leaves its record as it is.
    Effect.ignore
  )

/** Drop the entry of a write that did not happen. */
const dropEntry = (store: RunWriteJournalMethods, entryId: string): Effect.Effect<void> =>
  store.dropRunWrite(entryId).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning('Automation run write journal entry not dropped', Cause.squash(cause))
    ),
    // The entry stays; the undo finds its record as it was and changes nothing.
    Effect.ignore
  )

/** Append the entry of a write about to be made, its bounds judged by the append itself. */
const appendEntry = (
  scope: JournalScope,
  target: RunWriteTarget,
  before: WriteBefore
): Effect.Effect<string, RunWriteJournalRefusal> =>
  Effect.gen(function* () {
    const { store, runId, bounds } = scope
    const { tableName, recordId, kind } = target
    const kept = kind === 'delete' ? {} : before.record
    const bytes = byteLength(journalText({ before: kept, after: target.fields ?? kept }))
    const entryId = yield* refusedOn(UNAVAILABLE)(
      store.appendRunWrite({
        ...{ runId, tableName, recordId, kind, bytes, bounds },
        previous: journalText({ before: kept, after: {} }),
      })
    )
    if (entryId !== undefined) return entryId
    const totals = yield* refusedOn(UNAVAILABLE)(store.runWriteTotals(runId))
    return yield* new RunWriteJournalRefusal({
      message: boundRefusal({ tableName, entries: totals.entries, bounds }),
    })
  })

/** Enter one write in the run's journal around it (see the module header). */
const journalAround =
  (scope: JournalScope): RunWriteJournal['around'] =>
  (target, write, idOf) =>
    Effect.gen(function* () {
      const before = yield* readBefore(scope, target)
      const entryId = yield* appendEntry(scope, target, before)
      const written = yield* write.pipe(Effect.tapError(() => dropEntry(scope.store, entryId)))
      const writtenId = target.recordId ?? idOf(written)
      if (writtenId !== undefined)
        yield* completeEntry(scope, { entryId, target, recordId: writtenId, before })
      return written
    })

/**
 * Delete run `runId`'s journal entries past `afterSeq` (all of them when
 * absent): what every road that ends a run does, kept or undone. A failure is
 * logged and the run goes on.
 */
export const forgetRunWrites = (
  store: Pick<RunWriteJournalMethods, 'clearRunWrites'>,
  runId: string,
  afterSeq?: number
): Effect.Effect<void> =>
  store.clearRunWrites({ runId, ...(afterSeq === undefined ? {} : { afterSeq }) }).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning('Automation run write journal not cleared', Cause.squash(cause))
    ),
    // The rows go with the run at retention at the latest.
    Effect.ignore,
    Effect.withSpan('automations.forget-run-writes')
  )

/** Build the journal of run `runId` over the app's `tables`, its bounds read from `env`. */
export const buildRunWriteJournal = (
  store: RunWriteJournalMethods,
  runId: string,
  env: Readonly<Record<string, string | undefined>>,
  tables: RunWriteTables
): RunWriteJournal => {
  const around = journalAround({ store, runId, tables, bounds: resolveAutomationUndoBounds(env) })
  return {
    runId,
    around,
    position: store.runWriteTotals(runId).pipe(
      Effect.map((totals) => totals.lastSeq),
      Effect.tapCause((cause) =>
        Effect.logWarning('Automation run write journal unreadable', Cause.squash(cause))
      ),
      // Unreadable, the attempt undoes from the run's start: nothing a later
      // attempt wrote is kept by mistake, only an earlier attempt's is undone again.
      Effect.orElseSucceed(() => 0)
    ),
    forget: (afterSeq) => forgetRunWrites(store, runId, afterSeq),
    store,
  }
}

/**
 * `ctx` with the run's write journal when its automation sets
 * `onFailure: rollback`; as it is otherwise, at no cost. A resumed run builds
 * it again over the same rows, so its journal spans its pause.
 */
export const withWriteJournal = <C extends StepContext>(
  ctx: C,
  automation: { readonly onFailure?: 'keep' | 'rollback' | undefined },
  runId: string | undefined
): Effect.Effect<C, never, AutomationRunRepository> =>
  runId === undefined || automation.onFailure !== 'rollback'
    ? Effect.succeed(ctx)
    : Effect.gen(function* () {
        const store = yield* AutomationRunRepository
        return {
          ...ctx,
          writeJournal: buildRunWriteJournal(store, runId, ctx.processEnv, ctx.app.tables),
        }
      }).pipe(Effect.withSpan('automations.with-write-journal'))
