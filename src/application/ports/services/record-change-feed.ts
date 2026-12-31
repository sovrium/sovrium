/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect } from 'effect'
import { noteWriteKeptOnCommit } from './files-stored-for-write'
import type { AnnouncedRowChange } from '@/domain/models/app/tables/realtime-announcement-service'
import type { MutationEcho } from '@/domain/models/app/tables/realtime-mutation-echo-service'

/**
 * The two halves of the live record-change stream's publish side.
 *
 * Every record write — a single create, a batch, an upsert, a restore, a form
 * submission, an automation step, an MCP tool call, and the cascades a delete
 * sets off — commits through the table repositories. So the repositories are
 * where the facts are known: which rows of which tables changed, how, and what
 * they held before and after. The application's write programs are where the
 * app is known, and with it the channel the change belongs on and how a raw row
 * reads as a record. The stream needs both, so it is fed in two steps:
 *
 *  1. a repository write REPORTS each row it committed to the
 *     {@link CommittedRowChanges} collector in scope, after the transaction
 *     commits (a rolled-back write reports nothing);
 *  2. the write program that installed that collector ANNOUNCES what was
 *     reported, once the write is over, through the {@link RecordChangeFeed}.
 *
 * Both are `Context.Reference`s — their defaults do nothing — so a write run
 * outside any announcing scope (a seed from the CLI) costs nothing and needs no
 * extra service. `TableLive` provides the real feed, which is why every runtime
 * that can write a record can also announce it.
 */

/**
 * The tables whose record writes stay out of the activity log: every table of
 * an app the seeder writes, and no other (no config turns a trail off). The
 * announcing scope installs it from the app, the activity-log writer drops the
 * entries of these tables before its INSERT. Outside any announcing scope it
 * is empty: every write is recorded.
 */
export const UnauditedTables = Context.Reference<ReadonlySet<string>>('sovrium/UnauditedTables', {
  defaultValue: () => new Set<string>(),
})

/**
 * The write-only columns of the app's tables (`writeOnly: true`), by table
 * name. The announcing scope installs it from the app; the activity-log writer
 * records a change to such a column by name, never its value. Outside any
 * announcing scope it is empty.
 */
export const WriteOnlyColumns = Context.Reference<ReadonlyMap<string, ReadonlySet<string>>>(
  'sovrium/WriteOnlyColumns',
  { defaultValue: () => new Map<string, ReadonlySet<string>>() }
)

/**
 * The columns of the app's tables an activity entry never compares nor keeps
 * (the record key and the stamps the engine writes), by table name. The
 * announcing scope installs it from the app; the activity-log writer leaves
 * them out of an update's changed fields. Outside any announcing scope it is
 * empty, and the writer falls back to the default stamps.
 */
export const UnloggedColumns = Context.Reference<ReadonlyMap<string, ReadonlySet<string>>>(
  'sovrium/UnloggedColumns',
  { defaultValue: () => new Map<string, ReadonlySet<string>>() }
)

/**
 * The `sheet` fields of the app's tables, by table name, each field's name
 * mapped to the key its summary is recorded under (its id). The announcing scope
 * installs it from the app; the activity-log writer records such a field as
 * its version in every entry that is not a batch's own. Outside any announcing
 * scope it is empty.
 */
export const SheetColumns = Context.Reference<ReadonlyMap<string, ReadonlyMap<string, string>>>(
  'sovrium/SheetColumns',
  { defaultValue: () => new Map<string, ReadonlyMap<string, string>>() }
)

/** One row a repository write committed, as the database holds it. */
export interface CommittedRowChange {
  readonly tableName: string
  readonly event: 'insert' | 'update' | 'delete'
  readonly recordId: string
  /** The row as written — present for an insert and an update. */
  readonly row?: Readonly<Record<string, unknown>> | undefined
  /** The row as it stood before the write — present for an update and a delete. */
  readonly previous?: Readonly<Record<string, unknown>> | undefined
}

/** Where a repository write reports the rows it committed. */
export interface RowChangeCollector {
  /** `true` inside an announcing scope; a nested scope then reports to the outer one. */
  readonly active: boolean
  readonly report: (changes: readonly CommittedRowChange[]) => Effect.Effect<void>
}

const IDLE_COLLECTOR: RowChangeCollector = { active: false, report: () => Effect.void }

/** The collector in scope. Outside any announcing scope, reports go nowhere. */
export const CommittedRowChanges = Context.Reference<RowChangeCollector>(
  'sovrium/CommittedRowChanges',
  { defaultValue: () => IDLE_COLLECTOR }
)

/**
 * Report committed row changes to the collector in scope. Called by a
 * repository write after its transaction commits. A row written (never one
 * deleted) keeps the files its write stored on the way: noted first, with the
 * enclosing unit's commit when the write is made inside one.
 */
export const reportCommittedRows = (changes: readonly CommittedRowChange[]): Effect.Effect<void> =>
  changes.length === 0
    ? Effect.void
    : Effect.gen(function* () {
        if (changes.some((change) => change.event !== 'delete')) yield* noteWriteKeptOnCommit
        const collector = yield* CommittedRowChanges
        yield* collector.report(changes)
      })

/** What one write announces on one app's change streams. */
export interface RecordWriteAnnouncement {
  /** The app whose channels carry the change (its `name`). */
  readonly appId: string
  readonly changes: readonly AnnouncedRowChange[]
  /** The write's mutation id and the session that made it: its events carry the id to that session only. */
  readonly echo?: MutationEcho | undefined
  /**
   * Announce each table as ONE `resync` judged on its changed rows, whatever
   * their number, and never a `change`: for a write no change may carry (a
   * colour set by hand, which never travels in a notice). A subscriber hears it
   * when one of the rows passes her row rule; it names the table and nothing else.
   */
  readonly asResync?: boolean | undefined
  /**
   * A write of an automation's run: merged with the other writes of the
   * burst it belongs to before anything is published, so a page hears of many
   * runs in a few frames, never one per record (see {@link AnnouncedAsBursts}).
   */
  readonly burst?: boolean | undefined
}

/**
 * Whether the record writes in scope are announced as part of a burst: `true`
 * inside an automation's run, whose writes the feed merges with those of the
 * other runs of the moment; `false` everywhere else, where a write is told at
 * once.
 */
export const AnnouncedAsBursts = Context.Reference<boolean>('sovrium/AnnouncedAsBursts', {
  defaultValue: () => false,
})

/** The publish side of the change stream, as the application sees it. */
export interface RecordChangeFeedShape {
  readonly announce: (announcement: RecordWriteAnnouncement) => Effect.Effect<void>
}

/** The change stream the write programs announce to. `TableLive` provides the live one. */
export const RecordChangeFeed = Context.Reference<RecordChangeFeedShape>(
  'sovrium/RecordChangeFeed',
  { defaultValue: () => ({ announce: () => Effect.void }) }
)
