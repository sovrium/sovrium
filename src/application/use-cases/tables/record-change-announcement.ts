/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Ref } from 'effect'
import { AfterCommit, afterCommit } from '@/application/ports/contracts/after-commit'
import { LinkPreviewReader } from '@/application/ports/services/link-preview-reader'
import {
  AnnouncedAsBursts,
  CommittedRowChanges,
  RecordChangeFeed,
  SheetColumns,
  UnauditedTables,
  UnloggedColumns,
  WriteOnlyColumns,
  type CommittedRowChange,
  type RowChangeCollector,
} from '@/application/ports/services/record-change-feed'
import {
  WriteContext,
  WriteGenerations,
  type WriteContextShape,
} from '@/application/ports/services/write-context'
import {
  belongsToOrganizations,
  ORGANIZATION_COLUMN,
} from '@/domain/models/app/auth/organizations-service'
import {
  linkAddressesOfRecord,
  linkPreviewFieldsOf,
} from '@/domain/models/app/pages/components/component-types/display/link-preview-service'
import {
  isActivityLogSilenced,
  unloggedColumnsOf,
} from '@/domain/models/app/tables/activity-change-service'
import { sheetSummariesOfRow } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-read-service'
import {
  sheetFieldKeysOf,
  sheetFieldSetOf,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import {
  rowAsItStood,
  type AnnouncedRowChange,
} from '@/domain/models/app/tables/realtime-announcement-service'
import { transformRecord } from '@/domain/models/app/tables/record-transformer-service'
import { writeOnlyColumnsOf } from '@/domain/models/app/tables/write-only-field-service'
import type { App } from '@/domain/models/app'
import type { MutationEcho } from '@/domain/models/app/tables/realtime-mutation-echo-service'

/**
 * The announcing scope every record write runs in.
 *
 * Every write program — single create, update, delete, restore and permanent
 * delete; batch create, update, delete and restore; upsert — pipes its body
 * through {@link announceRecordWrites}, and every door that writes a record
 * (the records and batch routes, the bulk forms, a form submission, an
 * automation step, an MCP tool, the seed) reaches the database through one of
 * those programs. So a change is announced because it was WRITTEN, not because
 * the route that wrote it remembered to announce it — otherwise a batch, an
 * upsert, a restore, a form, an automation or a cascade can write rows a live
 * grid never hears of.
 *
 * The repositories report each row they commit (cascaded children included)
 * to the collector this scope installs. Each report moves the write
 * generations of its tables FIRST after the commit (at once outside a unit,
 * ahead of every other effect after a unit's commit), so the automations,
 * webhooks and AI signals a commit releases never run before its bump, and in
 * a writing command the notice is the first statement after the commit. When
 * the write is over — however it
 * ends, since a committed row stays committed even if a later step of the same
 * program fails — the reported rows are shaped as records and announced once,
 * so the per-write resync threshold sees the whole write.
 *
 * Scopes nest: an inner program run inside an announcing scope (a batch step of
 * an automation, one row of an automation loop) reports to the OUTER scope, so
 * an automation step is one write however many programs it runs.
 */

/** The row as the change stream carries it: the record's id and its fields, as the records API reads them. */
const asRecordRow = (
  app: App,
  tableName: string,
  row: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const record = transformRecord(row, { app, tableName })
  // A sheet travels as its summary: never a cell, never the server's log of edits.
  const sheets = sheetFieldSetOf(app.tables, tableName)
  return { id: record.id, ...record.fields, ...sheetSummariesOfRow(row, sheets) }
}

/**
 * The organisation a written row belongs to, for each subscriber to be judged
 * on: the row's own, or the one it had before, since no write moves a record.
 * It is no field, so the delivery, which sends declared fields only, never
 * says it. Nothing in an app serving no organisation, and on a shared table.
 */
const organizationCarriedBy = (
  app: App,
  { tableName, row, previous }: CommittedRowChange
): Readonly<Record<string, unknown>> => {
  if (!belongsToOrganizations(app, tableName)) return {}
  const organization = row?.[ORGANIZATION_COLUMN] ?? previous?.[ORGANIZATION_COLUMN]
  return organization === undefined ? {} : { [ORGANIZATION_COLUMN]: organization }
}

const toAnnounced = (app: App, change: CommittedRowChange): AnnouncedRowChange => ({
  tableName: change.tableName,
  event: change.event,
  recordId: change.recordId,
  record:
    change.row === undefined
      ? undefined
      : {
          ...asRecordRow(app, change.tableName, change.row),
          ...organizationCarriedBy(app, change),
        },
  // The row as it stood keeps its columns: each subscriber's read rule is judged
  // on it, and a delete never carries it to the wire. Its boolean fields are
  // read as the records API reads them (a SQLite `1`/`0` is `true`/`false`), so
  // the rule judges it as it judges a read, and an update's `oldRecord` reaches
  // the subscriber typed on both engines.
  oldRecord:
    change.previous === undefined
      ? undefined
      : rowAsItStood(app.tables, change.tableName, change.previous),
})

/**
 * The mutation echo a write's events carry: its id and the session that made
 * it, or none for a write that sent no id or was made by a visitor.
 */
export const echoOf = (write: WriteContextShape): MutationEcho | undefined => {
  const sessionId = write.writerSessionId()
  return write.mutationId === undefined || sessionId === undefined
    ? undefined
    : { mutationId: write.mutationId, sessionId }
}

/**
 * The write generations of one announcing scope: the tables reported since the
 * last bump, and the value each table reached at its last bump.
 */
interface ScopeGenerations {
  /** Bump the tables reported since the last bump, if any. Never fails, needs nothing. */
  readonly bumpReported: Effect.Effect<void>
  /** The value each table of the scope reached at its last bump. */
  readonly reached: Effect.Effect<ReadonlyMap<string, number>>
  /** Remember the tables of rows just reported, for the next {@link bumpReported}. */
  readonly noteReported: (changes: readonly CommittedRowChange[]) => Effect.Effect<void>
}

/**
 * The generations of a scope over `app`, bumped through the `WriteGenerations`
 * in scope when the scope opened: work kept for after a commit runs on
 * whatever services its runner holds, so the scope keeps its own.
 */
const scopeGenerationsOf = (app: App | undefined): Effect.Effect<ScopeGenerations> =>
  Effect.gen(function* () {
    const generations = yield* WriteGenerations
    const pending = yield* Ref.make<ReadonlySet<string>>(new Set())
    const reached = yield* Ref.make<ReadonlyMap<string, number>>(new Map())
    const bumpReported = Effect.flatMap(Ref.getAndSet(pending, new Set()), (tables) =>
      app === undefined || tables.size === 0
        ? Effect.void
        : Effect.flatMap(generations.bump(app.name, [...tables]), (bumped) =>
            Ref.update(reached, (values) => new Map([...values, ...bumped]))
          )
    )
    return {
      noteReported: (changes) =>
        Ref.update(pending, (tables) => new Set([...tables, ...changes.map((c) => c.tableName)])),
      bumpReported,
      reached: Ref.get(reached),
    }
  })

const announceReported = (
  app: App | undefined,
  reported: readonly CommittedRowChange[],
  generations: ScopeGenerations,
  burst: boolean
): Effect.Effect<void> =>
  app === undefined || reported.length === 0
    ? Effect.void
    : Effect.gen(function* () {
        const feed = yield* RecordChangeFeed
        const write = yield* WriteContext
        const changes = reported.map((change) => toAnnounced(app, change))
        // Every table was bumped as its rows committed, before the side effects
        // the commit released; a row reported without its bump is bumped now,
        // still before the change is published and before the answer leaves.
        yield* generations.bumpReported
        const reached = yield* generations.reached
        // An automation run's write is merged with its burst's; the receipt below is at once.
        const merged = burst ? { burst: true } : {}
        yield* feed.announce({ appId: app.name, changes, echo: echoOf(write), ...merged })
        yield* write.noteWritten(
          changes.map((change) => ({
            ...change,
            generation: reached.get(change.tableName) ?? 0,
          }))
        )
        yield* readLinkPreviewsAfterWrite(app, changes)
      })

/**
 * The rows a write of colours set by hand committed: formatting, which no
 * `change` may carry since a colour never travels in a notice. Once committed
 * (after the enclosing unit's commit, and never if it rolls back), each table
 * moves its write generation, the records whose colour was the write's only
 * change (`alone`) are noted for the write's receipt, judged by what the
 * caller may read, and each table is told ONE `resync` judged on the coloured
 * rows: a subscriber hears it only when she reads one of them, and it carries
 * the table's name and nothing else (the writer's mutation id to her own
 * session only). A record the write also changed through its verb is
 * announced by the verb as well, as its `update` change.
 */
export const announceColourWrites = (
  app: App,
  written: readonly CommittedRowChange[],
  alone: ReadonlySet<string>
): Effect.Effect<void> =>
  written.length === 0
    ? Effect.void
    : Effect.gen(function* () {
        const changes = written.map((change) => toAnnounced(app, change))
        const generations = yield* scopeGenerationsOf(app)
        yield* generations.noteReported(written)
        // The tables move first after the commit, before any effect it releases.
        yield* Effect.flatMap(AfterCommit, (scope) => scope.deferFirst(generations.bumpReported))
        yield* afterCommit(
          Effect.gen(function* () {
            const write = yield* WriteContext
            const feed = yield* RecordChangeFeed
            yield* generations.bumpReported
            const reached = yield* generations.reached
            yield* write.noteWritten(
              changes
                .filter((change) => alone.has(change.recordId))
                .map((change) => ({
                  ...change,
                  generation: reached.get(change.tableName) ?? 0,
                }))
            )
            yield* feed.announce({ appId: app.name, changes, echo: echoOf(write), asResync: true })
          })
        )
      }).pipe(Effect.withSpan('tables.announce-colour-writes'))

/**
 * The link previews a write asks for: the addresses the stored records hold in
 * the fields a previewing bubble draws (`linkPreviews: true`), read in the
 * background once the write is over, so the write never waits on another site.
 * A read that fails is remembered as failed by the cache; nothing here can.
 */
const readLinkPreviewsAfterWrite = (
  app: App,
  changes: readonly AnnouncedRowChange[]
): Effect.Effect<void> => {
  const fieldsByTable = linkPreviewFieldsOf(app)
  if (fieldsByTable.size === 0) return Effect.void
  const addresses = [
    ...new Set(
      changes.flatMap((change) => {
        const fields = fieldsByTable.get(change.tableName)
        return fields === undefined || change.record === undefined || change.event === 'delete'
          ? []
          : linkAddressesOfRecord(change.record, fields)
      })
    ),
  ]
  if (addresses.length === 0) return Effect.void
  return Effect.gen(function* () {
    const reader = yield* LinkPreviewReader
    yield* reader.readInBackground(addresses)
  })
}

/** The `sheet` fields of each table of `app`. */
const sheetColumnsOf = (app: App | undefined): ReadonlyMap<string, ReadonlyMap<string, string>> =>
  new Map(
    (app?.tables ?? []).flatMap((table) => {
      const sheets = sheetFieldKeysOf(table.fields)
      return sheets.size === 0 ? [] : [[table.name, sheets] as const]
    })
  )

/**
 * The tables of `app` whose writes stay out of the activity log: every table
 * the seeder writes, its silence being the engine's own mark. No config can
 * turn a table's trail off.
 */
const unauditedTablesOf = (app: App | undefined): ReadonlySet<string> =>
  new Set(
    (app?.tables ?? []).filter((table) => isActivityLogSilenced(table)).map((table) => table.name)
  )

/** The columns of each table of `app` an activity entry never compares nor keeps. */
const unloggedColumnsByTable = (app: App | undefined): ReadonlyMap<string, ReadonlySet<string>> =>
  new Map((app?.tables ?? []).map((table) => [table.name, unloggedColumnsOf(table.fields)]))

/** What the announcing scope tells the writes it runs about `app`'s tables. */
interface ScopeTables {
  readonly unaudited: ReadonlySet<string>
  readonly writeOnly: ReadonlyMap<string, ReadonlySet<string>>
  readonly unlogged: ReadonlyMap<string, ReadonlySet<string>>
  readonly sheets: ReadonlyMap<string, ReadonlyMap<string, string>>
}

const scopeTablesOf = (app: App | undefined): ScopeTables => ({
  unaudited: unauditedTablesOf(app),
  writeOnly: writeOnlyColumnsOf(app ?? {}),
  unlogged: unloggedColumnsByTable(app),
  sheets: sheetColumnsOf(app),
})

/**
 * Per app, its {@link ScopeTables}: every record write opens a scope, and
 * walking every table of the app four times per row is a seed's or a batch's
 * cost for answers that never change between two writes. A reload builds a new
 * app, so the memo never serves a stale answer.
 */
const scopeTablesByApp = new WeakMap<App, ScopeTables>()

const memoizedScopeTablesOf = (app: App | undefined): ScopeTables =>
  app === undefined ? scopeTablesOf(app) : scopeTablesByApp.getOrInsertComputed(app, scopeTablesOf)

/**
 * Run a record write in an announcing scope for `app`. See the module header.
 *
 * `app` may be absent only where no change stream exists to announce to (a
 * write run with no app in hand); the rows are then collected and dropped.
 * The scope also tells the activity-log writer which of the app's tables it
 * keeps out of the log ({@link UnauditedTables}), which columns are
 * write-only ({@link WriteOnlyColumns}), and which no entry compares
 * ({@link UnloggedColumns}).
 */
export const announceRecordWrites =
  (app: App | undefined) =>
  <A, E, R>(write: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.gen(function* () {
      const outer = yield* CommittedRowChanges
      if (outer.active) return yield* write
      // The scope's own list: each repository report replaces it as it commits,
      // from inside the write, and it is read once the write is over.
      const reported = yield* Ref.make<readonly CommittedRowChange[]>([])
      const generations = yield* scopeGenerationsOf(app)
      // Read as the scope opens: the announcement runs after the commit, on its runner's services.
      const burst = yield* AnnouncedAsBursts
      const collector: RowChangeCollector = {
        active: true,
        // The rows' tables move FIRST once they are committed: at once (a
        // repository reports after its own commit), or before every other
        // effect the enclosing unit's commit releases. So the automations,
        // webhooks and AI signals a write starts always follow its bump.
        report: (changes) =>
          Ref.update(reported, (rows) => [...rows, ...changes]).pipe(
            Effect.andThen(generations.noteReported(changes)),
            Effect.andThen(
              Effect.flatMap(AfterCommit, (scope) => scope.deferFirst(generations.bumpReported))
            )
          ),
      }
      const tables = memoizedScopeTablesOf(app)
      return yield* write.pipe(
        Effect.provideService(CommittedRowChanges, collector),
        Effect.provideService(UnauditedTables, tables.unaudited),
        Effect.provideService(WriteOnlyColumns, tables.writeOnly),
        Effect.provideService(UnloggedColumns, tables.unlogged),
        Effect.provideService(SheetColumns, tables.sheets),
        // Announced once the rows are committed: at once, or after the enclosing unit's commit.
        Effect.onExit(() =>
          Effect.flatMap(Ref.get(reported), (rows) =>
            afterCommit(announceReported(app, rows, generations, burst))
          )
        )
      )
    }).pipe(Effect.withSpan('tables.announce-record-writes'))
