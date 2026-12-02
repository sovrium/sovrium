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
 * told by counts and record ids, never values.
 */

import { Cause, Effect } from 'effect'
import { reportCommittedRows } from '@/application/ports/services/record-change-feed'
import { emitAuditEvent } from '@/application/use-cases/admin/audit-log-emit'
import { announceRecordWrites } from '@/application/use-cases/tables/record-change-announcement'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { journalText } from './run-write-journal'
import type { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import type {
  RunWriteCascadeChild,
  RunWriteEntry,
  RunWriteJournalMethods,
  RunWriteTranslationMemory,
  RunWriteUndoOutcome,
  RunWriteUndoResult,
} from '@/application/ports/repositories/automations/run-write-journal-methods'
import type { App } from '@/domain/models/app'

/** A record the undo left as someone else made it. */
export interface LeftRecord {
  readonly tableName: string
  readonly recordId: string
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
 * it was: <table> <id>, …`, ids only, at most 20 named.
 */
export const undoSummaryLine = (tally: UndoTally): string => {
  const writes = tally.undone === 1 ? 'record write' : 'record writes'
  const head = `${String(tally.undone)} ${writes} undone, ${String(tally.left.length)} left as it was`
  if (tally.left.length === 0) return head
  const named = tally.left
    .slice(0, MAX_NAMED)
    .map((record) => `${record.tableName} ${record.recordId}`)
  const more = tally.left.length > MAX_NAMED ? ', …' : ''
  return `${head}: ${named.join(', ')}${more}`
}

/** The journalled values of an entry, as {@link valuesOf} reads them. */
interface JournalledValues {
  readonly before: Readonly<Record<string, unknown>>
  readonly after: Readonly<Record<string, unknown>>
  readonly children?: readonly RunWriteCascadeChild[]
  readonly translationMemory?: RunWriteTranslationMemory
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
  const parsed: unknown = (() => {
    try {
      return JSON.parse(entry.previous)
    } catch {
      return undefined
    }
  })()
  if (!isRow(parsed)) return undefined
  const { before, after, children } = parsed
  if (!isRow(before) || !isRow(after)) return undefined
  const translationMemory = translationMemoryOf(parsed['translationMemory'])
  return {
    before,
    after,
    children: childrenOf(children),
    ...(translationMemory === undefined ? {} : { translationMemory }),
  }
}

const LEFT: RunWriteUndoResult = { outcome: 'left', changes: [] }

/**
 * A record whose update this pass undid while a trigger stamped it again: the
 * stamps the update replaced (what an older write of it left), and the ones
 * the record holds now.
 */
interface Restamp {
  readonly replaced: Readonly<Record<string, unknown>>
  readonly now: Readonly<Record<string, unknown>>
}

const recordKey = (tableName: string, recordId: string): string => `${tableName}\u0000${recordId}`

/**
 * What an older write of a restamped record is compared with: where it left
 * the stamp the undone update replaced, the stamp this pass left there.
 */
const afterRestamp = (
  after: Readonly<Record<string, unknown>>,
  restamp: Restamp | undefined
): Readonly<Record<string, unknown>> =>
  restamp === undefined
    ? after
    : Object.fromEntries(
        Object.entries(after).map(([column, value]) =>
          Object.hasOwn(restamp.now, column) &&
          journalText(value) === journalText(restamp.replaced[column])
            ? [column, restamp.now[column]]
            : [column, value]
        )
      )

/** Undo one entry; a store failure (a record frozen by an approval, say) leaves it. */
const undoEntry = (
  store: RunWriteJournalMethods,
  app: App,
  entry: RunWriteEntry & { readonly recordId: string },
  restamp: Restamp | undefined
): Effect.Effect<RunWriteUndoResult & { readonly restampOf?: Restamp }> => {
  const journalled = valuesOf(entry)
  if (journalled === undefined) return Effect.succeed(LEFT)
  const values = { ...journalled, after: afterRestamp(journalled.after, restamp) }
  const table = app.tables?.find((candidate) => candidate.name === entry.tableName)
  return store
    .undoRecordWrite({
      entryId: entry.id,
      appId: app.name,
      tables: app.tables,
      tableName: entry.tableName,
      ...(table?.id === undefined ? {} : { tableId: String(table.id) }),
      recordId: entry.recordId,
      kind: entry.kind,
      ...values,
    })
    .pipe(
      Effect.tapCause((cause) =>
        Effect.logWarning('Automation run write not undone', Cause.squash(cause))
      ),
      // A record the database refuses to change (a lock, a constraint) is
      // left as it is, and named in the run's error like any record left.
      Effect.orElseSucceed((): RunWriteUndoResult => LEFT),
      Effect.map((result) =>
        result.restamped === undefined
          ? result
          : {
              ...result,
              restampOf: {
                now: result.restamped,
                replaced: Object.fromEntries(
                  Object.keys(result.restamped).map((column) => [
                    column,
                    journalled.before[column] ?? null,
                  ])
                ),
              },
            }
      )
    )
}

/** The pass so far: the tally, and the records it restamped. */
interface UndoPass {
  readonly tally: UndoTally
  readonly restamps: ReadonlyMap<string, Restamp>
}

/** Fold one entry's outcome into the tally. */
const tallied = (tally: UndoTally, entry: LeftRecord, outcome: RunWriteUndoOutcome): UndoTally =>
  outcome === 'undone'
    ? { ...tally, undone: tally.undone + 1 }
    : { ...tally, left: [...tally.left, entry] }

/**
 * Undo the run's journalled writes past `afterSeq` (all of them when absent),
 * newest first, then forget them. Each entry goes with its own undo, so an
 * undo interrupted and run again (the boot's sweep of interrupted runs) counts
 * only what it had not done. An entry whose write never answered its record's
 * id is forgotten without counting. Each record changed back is announced to
 * the app's live subscribers, as any write is.
 */
export const undoRunWrites = (input: {
  readonly store: RunWriteJournalMethods
  readonly runId: string
  readonly app: App
  readonly afterSeq?: number
}): Effect.Effect<UndoTally> =>
  Effect.gen(function* () {
    const { store, runId, afterSeq } = input
    const range = { runId, ...(afterSeq === undefined ? {} : { afterSeq }) }
    const entries = yield* store.listRunWrites(range).pipe(
      Effect.tapCause((cause) =>
        Effect.logWarning('Automation run writes unreadable for undo', Cause.squash(cause))
      ),
      // Unreadable, nothing can be undone: the run keeps its writes, as `keep` would.
      Effect.orElseSucceed((): readonly RunWriteEntry[] => [])
    )
    const pass = yield* announceRecordWrites(input.app)(
      Effect.reduce(
        entries,
        (): UndoPass => ({ tally: NOTHING_UNDONE, restamps: new Map() }),
        (acc: UndoPass, entry) => {
          const { recordId } = entry
          if (recordId === undefined) return Effect.succeed(acc)
          const key = recordKey(entry.tableName, recordId)
          return undoEntry(store, input.app, { ...entry, recordId }, acc.restamps.get(key)).pipe(
            Effect.tap((result) => reportCommittedRows(result.changes)),
            Effect.map((result): UndoPass => ({
              tally: tallied(acc.tally, { tableName: entry.tableName, recordId }, result.outcome),
              restamps:
                result.restampOf === undefined
                  ? acc.restamps
                  : new Map([...acc.restamps, [key, result.restampOf]]),
            }))
          )
        }
      )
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
