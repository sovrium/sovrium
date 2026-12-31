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
 * changed, as they were and as it left them; for a deletion those are only its
 * stamps, with the records its cascade put in the trash, never the record's
 * other values. The write and its entry are separate statements: the write road
 * owns its own transaction. The entry is appended before the write and completed
 * after it, so a server stopping between the two leaves an entry the undo cannot
 * verify, and does not undo (a created record's has no id until its write answers).
 *
 * A journaled write, once started, is never cancelled (standing rule L7): from
 * its first read to its entry's completion it is uninterruptible, so a run
 * stopped meanwhile (a shutdown, a timeout, a cancel) stops only once the
 * write and its entry settled, never with a statement or a COMMIT still on the
 * wire. It is also counted in flight on the server's scheduler while it lasts:
 * a write made from a code step's `context.actions` runs on a fiber of its own,
 * which the run's stop does not wait for, so the road that undoes an
 * interrupted run's writes first waits for its last write to settle
 * (`defect-finaliser.ts`). A write that lands after its undo would otherwise
 * survive it.
 *
 * Each write is fenced by the run's owner in its own transaction (`fenced-run-write.ts`).
 */

import { Cause, Data, Effect, Option } from 'effect'
import {
  AutomationRunRepository,
  type AutomationRunDatabaseError,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { RunOwner } from '@/application/ports/services/run-owner'
import { journalValueText } from '@/domain/models/app/automations/run-write-restamp-service'
import {
  resolveAutomationUndoBounds,
  undoBytesBoundError,
  undoWritesBoundError,
} from '@/domain/models/process-env/automation-undo-bounds'
import { fencedRunWrite, NO_LONGER_OWNED } from './fenced-run-write'
import { organizationOfRun } from './run-organization-reach'
import { entryText } from './run-write-entry-text'
import { filesCarriedBy } from './run-write-files'
import type { ReplacedFile } from './run-replaced-files'
import type { StepContext } from './types'
import type {
  RunWriteBounds,
  RunWriteCascadeChild,
  RunWriteJournalMethods,
  RunWriteKind,
  RunWriteTables,
  RunWriteTranslationMemory,
} from '@/application/ports/repositories/automations/run-write-journal-methods'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { Scope } from 'effect'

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
  /** The files it replaces, removed once the run's writes are kept (`run-replaced-files.ts`). */
  readonly filesLetGo?: readonly ReplacedFile[]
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
  /** Forget the entries past `afterSeq` (all when absent), while this runtime still owns the run. */
  readonly forget: (afterSeq?: number) => Effect.Effect<void>
  /** The runtime that must still own the run for its writes, or its end's forget, to land. */
  readonly owner?: string | undefined
  /** The repository behind it, for the undo. */
  readonly store: RunWriteJournalMethods
}

const byteLength = (text: string): number => new TextEncoder().encode(text).byteLength

/** The columns whose value differs between the two reads of the record. */
const changedColumns = (
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>
): readonly string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (column) => journalValueText(before[column]) !== journalValueText(after[column])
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
 * What an entry keeps once its write answered: a create the record as written; an
 * update or a deletion the changed columns before and after. A deletion changes only
 * its stamps, so its entry never copies the record; the stamps it replaced are what
 * its undo sets back. A record purged since keeps no value, and its entry stays: the
 * undo names it as left. `undefined` when the write changed nothing.
 */
export const entryValues = (
  kind: RunWriteKind,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>> | undefined
): EntryValues | undefined => {
  if (after === undefined) return { before: {}, after: {} }
  if (kind === 'create') return { before: {}, after: { ...after } }
  const changed = changedColumns(before, after)
  if (changed.length === 0) return undefined
  return { before: { ...pick(before, changed) }, after: { ...pick(after, changed) } }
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
  /** The organisation the run is in: a record of another reads as none. */
  readonly organizationId?: string
  /** Counts one write in flight for the caller's scope (the server's scheduler); none, nothing. */
  readonly holdWrite?: ((runId: string) => Effect.Effect<void, never, Scope.Scope>) | undefined
  /** The runtime that must still own the run for a write to be made; none, nothing fenced. */
  readonly owner?: string | undefined
  /** Stop the run here once a fence found it owned no more (the server's scheduler). */
  readonly stopRun?: ((runId: string) => Effect.Effect<unknown>) | undefined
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
    const { tables, organizationId } = scope
    const at = { tables, tableName, recordId, organizationId }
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
    const files = yield* filesCarriedBy(values.after)
    const previous = entryText({ values, target: input.target, files, children })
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

/** The refusal of a write whose run its runtime no longer owns (`fenced-run-write.ts`). */
const lostRefusal = () => new RunWriteJournalRefusal({ message: NO_LONGER_OWNED })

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
    const bytes = byteLength(journalValueText({ before: kept, after: target.fields ?? kept }))
    const entryId = yield* refusedOn(UNAVAILABLE)(
      store.appendRunWrite({
        ...{ runId, tableName, recordId, kind, bytes, bounds },
        previous: journalValueText({ before: kept, after: {} }),
      })
    )
    if (entryId !== undefined) return entryId
    const totals = yield* refusedOn(UNAVAILABLE)(store.runWriteTotals(runId))
    return yield* new RunWriteJournalRefusal({
      message: boundRefusal({ tableName, entries: totals.entries, bounds }),
    })
  })

/**
 * Enter one write in the run's journal around it (see the module header):
 * counted in flight while it lasts, and never cut short once started.
 */
const journalAround =
  (scope: JournalScope): RunWriteJournal['around'] =>
  (target, write, idOf) =>
    Effect.gen(function* () {
      if (scope.holdWrite !== undefined) yield* scope.holdWrite(scope.runId)
      const before = yield* readBefore(scope, target)
      const entryId = yield* appendEntry(scope, target, before)
      const written = yield* fencedRunWrite(scope, write, lostRefusal).pipe(
        Effect.tapError(() => dropEntry(scope.store, entryId))
      )
      const writtenId = target.recordId ?? idOf(written)
      if (writtenId !== undefined)
        yield* completeEntry(scope, { entryId, target, recordId: writtenId, before })
      return written
    }).pipe(Effect.scoped, Effect.uninterruptible)

/**
 * Delete run `runId`'s journal entries past `afterSeq` (all when absent): what every road
 * ending a run does. With `owner`, only while that runtime still owns the run: a run closed
 * or taken elsewhere keeps them for its closer. A failure is logged and the run goes on.
 */
export const forgetRunWrites = (
  store: Pick<RunWriteJournalMethods, 'clearRunWrites'>,
  runId: string,
  afterSeq?: number,
  owner?: string
): Effect.Effect<void> =>
  store.clearRunWrites({ runId, ...(afterSeq === undefined ? {} : { afterSeq }), owner }).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning('Automation run write journal not cleared', Cause.squash(cause))
    ),
    // The rows go with the run at retention at the latest.
    Effect.ignore,
    Effect.withSpan('automations.forget-run-writes')
  )

/**
 * Build the journal of run `runId` over the app's `tables`, its bounds read from `env`.
 */
export const buildRunWriteJournal = (
  store: RunWriteJournalMethods,
  runId: string,
  env: Readonly<Record<string, string | undefined>>,
  over: Pick<JournalScope, 'tables' | 'organizationId' | 'holdWrite' | 'owner' | 'stopRun'>
): RunWriteJournal => {
  const bounds = resolveAutomationUndoBounds(env)
  const around = journalAround({ ...over, store, runId, bounds })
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
    forget: (afterSeq) => forgetRunWrites(store, runId, afterSeq, over.owner),
    owner: over.owner,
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
): Effect.Effect<C, never, AutomationRunRepository | OrganizationBoundary> =>
  runId === undefined || automation.onFailure !== 'rollback'
    ? Effect.succeed(ctx)
    : Effect.gen(function* () {
        const store = yield* AutomationRunRepository
        const scheduler = Option.getOrUndefined(yield* Effect.serviceOption(AutomationScheduler))
        // The scheduler counts each write in flight, the runtime's name fences it: absent, neither.
        const owner = Option.getOrUndefined(yield* Effect.serviceOption(RunOwner))
        const { processEnv, app } = ctx
        return {
          ...ctx,
          writeJournal: buildRunWriteJournal(store, runId, processEnv, {
            tables: app.tables,
            ...(yield* organizationOfRun),
            holdWrite: scheduler?.holdWrite,
            owner: owner?.name,
            stopRun: scheduler?.signalCancellation,
          }),
        }
      }).pipe(Effect.withSpan('automations.with-write-journal'))
