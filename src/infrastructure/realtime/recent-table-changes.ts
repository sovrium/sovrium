/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The changes published on each table's channel in the last few seconds, kept
 * so a page's app connection can be sent the ones made between the moment the
 * server drew the page and the moment its connection listened
 * (`presentation/api/tables/app-connection-rows.ts`). Each is still judged for
 * the reader before anything is sent, exactly as a live event is.
 *
 * Bounded three ways: per channel, the last {@link MAX_KEPT} events; none older
 * than {@link KEPT_MS}, on any channel (each keep sweeps the expired ones of
 * every channel, so a table written once and never again soon holds nothing);
 * and a removed record leaves nothing of itself behind: once its delete is
 * kept, the earlier changes naming it are dropped, so what a removal took away
 * (an erasure included) is never sent again from here.
 *
 * Held by the running server's realtime hub (`realtime-hub-live.ts`), as the
 * fan-out is, and emptied with it: a second server booted in the same process
 * starts with nothing kept. With no hub installed nothing is kept.
 */

import { RESYNC_ROWS_KEY } from '@/domain/models/app/tables/realtime-row-scope-service'
import { currentRealtimeHub } from './current-realtime-hub'

/** How long a published change is kept for a connection opening late. */
export const KEPT_MS = 30_000

/** The most changes kept per channel. */
export const MAX_KEPT = 200

type ChangeEvent = Readonly<Record<string, unknown>>

/** One change as it was published, and when. */
interface KeptChange {
  readonly at: number
  readonly event: ChangeEvent
}

/** The changes one hub keeps, by channel. */
export interface RecentTableChanges {
  /** Keep a change published on `channel` at `now`. */
  readonly keep: (channel: string, event: ChangeEvent, now: number) => void
  /** The changes published on `channel` from `since` on (epoch milliseconds), oldest first. */
  readonly since: (channel: string, since: number, now: number) => readonly ChangeEvent[]
  /** Forget every kept change. */
  readonly clear: () => void
}

/** The rows a `resync` carries for judging, flattened `{ id, ...fields }`. */
const resyncRowsOf = (event: ChangeEvent): readonly ChangeEvent[] => {
  const rows = event['type'] === 'resync' ? event[RESYNC_ROWS_KEY] : undefined
  return Array.isArray(rows) ? (rows as readonly ChangeEvent[]) : []
}

/** The id a delete removes, or `undefined` for any other change. */
const removedIdOf = (event: ChangeEvent): string | undefined =>
  event['event'] === 'delete' && event['recordId'] !== undefined
    ? String(event['recordId'])
    : undefined

/**
 * A kept change with every trace of the removed record taken out: a change of
 * it is dropped, a `resync` keeps only the rows of other records (and is
 * dropped when none is left).
 */
const withoutRecord = (change: KeptChange, removed: string): readonly KeptChange[] => {
  const { event } = change
  if (event['type'] !== 'resync') return String(event['recordId']) === removed ? [] : [change]
  const rows = resyncRowsOf(event)
  const left = rows.filter((row) => String(row['id']) !== removed)
  if (left.length === rows.length) return [change]
  return left.length === 0 ? [] : [{ ...change, event: { ...event, [RESYNC_ROWS_KEY]: left } }]
}

/** A fresh, empty set of kept changes; one per realtime hub. */
export const makeRecentTableChanges = (): RecentTableChanges => {
  const kept = new Map<string, readonly KeptChange[]>()
  const sweep = (now: number): void => {
    ;[...kept].forEach(([channel, changes]) => {
      const fresh = changes.filter((change) => now - change.at <= KEPT_MS)
      if (fresh.length === 0) kept.delete(channel)
      else if (fresh.length !== changes.length) kept.set(channel, fresh)
    })
  }
  return {
    keep: (channel, event, now) => {
      sweep(now)
      const removed = removedIdOf(event)
      const earlier = kept.get(channel) ?? []
      const left =
        removed === undefined
          ? earlier
          : earlier.flatMap((change) => withoutRecord(change, removed))
      kept.set(channel, [...left, { at: now, event }].slice(-MAX_KEPT))
    },
    since: (channel, since, now) =>
      (kept.get(channel) ?? [])
        .filter((change) => change.at >= since && now - change.at <= KEPT_MS)
        .map((change) => change.event),
    clear: () => {
      kept.clear()
    },
  }
}

/** Keep a change published on `channel` now, on the running server's hub. */
export const keepTableChange = (channel: string, event: ChangeEvent, now = Date.now()): void => {
  currentRealtimeHub()?.recent.keep(channel, event, now)
}

/** The changes published on `channel` from `since` on (epoch milliseconds), oldest first. */
export const tableChangesSince = (
  channel: string,
  since: number,
  now = Date.now()
): readonly ChangeEvent[] => currentRealtimeHub()?.recent.since(channel, since, now) ?? []
