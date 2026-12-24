/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { RecordWriteAnnouncement } from '@/application/ports/services/record-change-feed'

/**
 * The writes an automation's runs make, announced as merged bursts.
 *
 * Thirty runs writing one record each would otherwise be thirty frames to
 * every page reading the table, and thirty refreshes of what it shows. A write
 * announced as part of a burst (`burst: true`) is held instead, beside the
 * others of its app made under the same mutation echo, and the burst is
 * published once it has been quiet for {@link BURST_QUIET_MS}, or once it is
 * {@link BURST_LONGEST_MS} old, whichever comes first: a steady stream of runs
 * is still heard about every second.
 *
 * A burst of one write is published exactly as that write. A burst of several
 * publishes, per table, the one change of a table that changed once, and one
 * `resync` judged on its rows for a table that changed more than once: a page
 * reading it reads it again once, and so ends showing every record, the last
 * one included. The echo rides along, so the writer still recognises her own
 * change. Nothing held is ever dropped: every burst is published by its timer,
 * and whatever is still held when the server stops is published then.
 *
 * A page applies a record's change as it hears it, so it must hear a record's
 * changes in the order they were committed. A write told at once (a person's,
 * or one no change may carry) is therefore published after every held burst
 * of its app that changed one of its tables, and a write joining a burst first
 * publishes any burst of another echo of its app that changed one of its
 * tables: a page never hears a record's older values after its newer ones.
 * Another app's burst, on a table of the same name, is another table: it is
 * left to its own timer.
 *
 * The engine's own table-wide notices (an account erasure, a seed run) and the
 * AI write-back are published straight to the channels, not through a feed: so
 * every server registers its bursts while it runs ({@link registerOpenBursts}),
 * and those publishers settle them first ({@link settleOpenBursts}): the held
 * bursts that changed one of their tables are published before them. An
 * erasure first drops every held change of the tables it reached: a held frame
 * could name a row it removed, to a reader who could read that row before
 * (standing rule S5). Its notice tells every reader to read those tables again,
 * so a page loses nothing it should still show.
 */

/** How long a burst stays open after its latest write. */
export const BURST_QUIET_MS = 250

/** The longest a write waits in a burst. */
export const BURST_LONGEST_MS = 1000

/** What the bursts read of the world: the clock and a timer. */
export interface BurstTiming {
  readonly now: () => number
  /** Run `fire` in `ms`; returns the function that cancels it. */
  readonly schedule: (fire: () => void, ms: number) => () => void
}

const LIVE_TIMING: BurstTiming = {
  now: () => Date.now(),
  schedule: (fire, ms) => {
    const timer = setTimeout(fire, ms)
    return () => clearTimeout(timer)
  },
}

/** The bursts of one server. */
export interface AnnouncementBursts {
  /** Hold a write announced as part of a burst. */
  readonly add: (announcement: RecordWriteAnnouncement) => void
  /** Publish a write at once, after every held burst that changed one of its tables. */
  readonly publishNow: (announcement: RecordWriteAnnouncement) => void
  /**
   * Publish every burst still held, and hold nothing from now on: the server
   * is stopping, and no timer may fire once it has.
   */
  readonly close: () => void
  /** Before a notice about `tableNames` is published straight to the channels (see the header). */
  readonly settleBefore: (notice: TableNotice) => void
}

/** A notice about whole tables, or one row, published outside the bursts. */
export interface TableNotice {
  readonly appId: string
  readonly tableNames: readonly string[]
  /** An erasure: the held changes of these tables are dropped, never published. */
  readonly erased?: boolean | undefined
}

interface Burst {
  readonly openedAt: number
  readonly writes: readonly RecordWriteAnnouncement[]
  /** The tables its writes changed. */
  readonly tables: ReadonlySet<string>
  readonly cancel: () => void
}

/** The announcements a burst of `writes` is published as, in order. */
export const announcementsOfBurst = (
  writes: readonly RecordWriteAnnouncement[]
): readonly RecordWriteAnnouncement[] => {
  const [first] = writes
  if (first === undefined) return []
  const { burst: _burst, ...alone } = first
  if (writes.length === 1) return [alone]
  const changes = writes.flatMap((write) => write.changes)
  const counts = changes.reduce(
    (byTable, change) => byTable.set(change.tableName, (byTable.get(change.tableName) ?? 0) + 1),
    new Map<string, number>()
  )
  const once = changes.filter((change) => counts.get(change.tableName) === 1)
  const often = changes.filter((change) => (counts.get(change.tableName) ?? 0) > 1)
  const base = { appId: first.appId, ...(first.echo === undefined ? {} : { echo: first.echo }) }
  return [
    ...(once.length === 0 ? [] : [{ ...base, changes: once }]),
    ...(often.length === 0 ? [] : [{ ...base, changes: often, asResync: true }]),
  ]
}

/** Which burst a write joins: its app, and the mutation echo it carries. */
const burstKeyOf = (announcement: RecordWriteAnnouncement): string =>
  JSON.stringify([
    announcement.appId,
    announcement.echo?.mutationId ?? null,
    announcement.echo?.sessionId ?? null,
  ])

/** The tables a write changed. */
const tablesOf = (announcement: RecordWriteAnnouncement): readonly string[] =>
  announcement.changes.map((change) => change.tableName)

/** The writes of `burst` without the changes of `tables` made in `appId`; none left, none. */
const withoutChangesOf = (
  burst: Burst,
  appId: string,
  tables: ReadonlySet<string>
): readonly RecordWriteAnnouncement[] =>
  burst.writes.flatMap((write) => {
    if (write.appId !== appId) return [write]
    const kept = write.changes.filter((change) => !tables.has(change.tableName))
    return kept.length === 0 ? [] : [{ ...write, changes: kept }]
  })

/** Drop every held change of `tables` made in `appId`; a burst left empty goes. */
const dropHeldChanges = (
  bursts: Map<string, Burst>,
  appId: string,
  tables: ReadonlySet<string>
): void =>
  [...bursts].forEach(([key, burst]) => {
    const writes = withoutChangesOf(burst, appId, tables)
    const unchanged =
      writes.length === burst.writes.length &&
      writes.every((write, index) => write === burst.writes[index])
    if (unchanged) return
    if (writes.length > 0) {
      bursts.set(key, { ...burst, writes, tables: new Set(writes.flatMap(tablesOf)) })
      return
    }
    burst.cancel()
    bursts.delete(key)
  })

/** Whether `burst`, held for `appId`, changed one of `tables`: another app's tables are others. */
const touches = (burst: Burst, appId: string, tables: readonly string[]): boolean =>
  burst.writes[0]?.appId === appId && tables.some((table) => burst.tables.has(table))

/** The bursts of a server publishing through `publish`. */
export const makeAnnouncementBursts = (
  publish: (announcement: RecordWriteAnnouncement) => void,
  timing: BurstTiming = LIVE_TIMING
): AnnouncementBursts => {
  const bursts = new Map<string, Burst>()
  const state = { closed: false }
  const flush = (key: string): void => {
    const burst = bursts.get(key)
    if (burst === undefined) return
    bursts.delete(key)
    burst.cancel()
    announcementsOfBurst(burst.writes).forEach(publish)
  }
  /** Publish, oldest first, every held burst of `appId` but `except`'s that changed one of `tables`. */
  const flushTouching = (appId: string, tables: readonly string[], except?: string): void =>
    [...bursts]
      .filter(([key, burst]) => key !== except && touches(burst, appId, tables))
      .forEach(([key]) => flush(key))
  const publishNow = (announcement: RecordWriteAnnouncement): void => {
    if (bursts.size > 0) flushTouching(announcement.appId, tablesOf(announcement))
    publish(announcement)
  }
  return {
    add: (announcement) => {
      // A write no change may carry, or one made while the server stops, is told at once.
      if (announcement.asResync === true || state.closed) return publishNow(announcement)
      const key = burstKeyOf(announcement)
      flushTouching(announcement.appId, tablesOf(announcement), key)
      const open = bursts.get(key)
      open?.cancel()
      const openedAt = open?.openedAt ?? timing.now()
      const left = openedAt + BURST_LONGEST_MS - timing.now()
      bursts.set(key, {
        openedAt,
        writes: [...(open?.writes ?? []), announcement],
        tables: new Set([...(open?.tables ?? []), ...tablesOf(announcement)]),
        cancel: timing.schedule(() => flush(key), Math.max(0, Math.min(BURST_QUIET_MS, left))),
      })
      return undefined
    },
    publishNow,
    close: () => {
      state.closed = true
      Array.from(bursts.keys()).forEach(flush)
    },
    settleBefore: (notice) => {
      if (bursts.size === 0) return
      if (notice.erased === true) dropHeldChanges(bursts, notice.appId, new Set(notice.tableNames))
      flushTouching(notice.appId, notice.tableNames)
    },
  }
}

/** The bursts of every server running in this process, while it runs. */
const openBursts = new Set<AnnouncementBursts>()

/**
 * Count `bursts` among those a notice published outside them settles first, for
 * as long as its server runs; returns what takes them out again. Registered and
 * taken out by the server state's own acquire and release (`server-state.ts`).
 */
export const registerOpenBursts = (bursts: AnnouncementBursts): (() => void) => {
  openBursts.add(bursts)
  return () => {
    openBursts.delete(bursts)
  }
}

/** Settle every running server's bursts before `notice` is published (see the header). */
export const settleOpenBursts = (notice: TableNotice): void =>
  openBursts.forEach((bursts) => bursts.settleBefore(notice))
