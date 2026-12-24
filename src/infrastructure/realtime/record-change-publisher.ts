/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Record change-event publisher — the Wave-1 publish side of live realtime
 * delivery.
 *
 * Every record write reaches {@link publishRecordChanges} once it commits —
 * through `RecordChangeFeedLive`, which the write programs announce to — and
 * its events are fanned out to every open SSE stream and WebSocket on the
 * table's channel via the in-memory channel-manager. The matching consumer
 * side is `subscribe-handlers.ts`.
 *
 * The published payload follows the canonical `realtimeChangeEventSchema`
 * (`src/domain/models/api/realtime/realtime.ts`), but it is the UNSCOPED
 * event: each subscriber's transport translates it before anything is sent —
 * the row is judged against that subscriber's row-level read rule, its fields
 * are cut to the columns they may read and then to their own `?fields=`
 * selection, relationship values are sent as strings, and a WebSocket frame is
 * reshaped into the wire message. A subscriber therefore never receives this
 * payload as published.
 */

import { REALTIME_TRANSPORT_CONFIG } from '@/domain/models/api/realtime/realtime'
import {
  planAnnouncements,
  type AnnouncedRowChange,
} from '@/domain/models/app/tables/realtime-announcement-service'
import {
  withMutationEcho,
  type MutationEcho,
} from '@/domain/models/app/tables/realtime-mutation-echo-service'
import {
  RESYNC_EVERY_READER,
  RESYNC_ROWS_KEY,
} from '@/domain/models/app/tables/realtime-row-scope-service'
import { settleOpenBursts } from './announcement-bursts'
import { publishToChannel } from './channel-manager'
import { keepTableChange } from './recent-table-changes'

/**
 * Channel-name convention for a table's record-change stream.
 *
 * A subscription to `GET /api/tables/:tableId/subscribe` listens on the same
 * channel name, so publish and subscribe agree on a single key derived from
 * `(appId, tableName)`.
 *
 * The `appId` prefix prevents cross-tenant leakage: two apps that happen to
 * declare a table with the same name (e.g. `users`) get distinct channels and
 * a publish in app-A is never delivered to a subscriber in app-B. The single
 * canonical identifier of an `App` today is `App.name` (npm-package-style,
 * required by `AppSchema`), so callers pass `app.name` as `appId`.
 */
export const tableChannel = (appId: string, tableName: string): string =>
  `app:${appId}:table:${tableName}`

/** The kind of record mutation that produced a change event. */
export type RecordChangeEvent = 'insert' | 'update' | 'delete'

/**
 * The actor that produced a record change.
 *
 * `'user'` — an ordinary user-originated CRUD write (the default).
 * `'ai-refine'` — the async AI-compute refinement write-back. The realtime
 * channel ALWAYS broadcasts regardless of origin (so a UI can sharpen the value
 * live and optionally label "AI updated this field"); the no-double-fire
 * guarantee for automations/webhooks is structural — the refinement write-back
 * is its own internal UPDATE that simply omits the automation/webhook taps, so
 * it never reaches a handler that would need an `origin` guard.
 */
export type RecordChangeOrigin = 'user' | 'ai-refine'

interface PublishRecordChangeInput {
  /** App-scope identifier for channel namespacing (callers pass `app.name`). */
  readonly appId: string
  readonly tableName: string
  readonly event: RecordChangeEvent
  readonly recordId: string | number
  /** Full (permission-agnostic) record payload — present for insert/update. */
  readonly record?: Record<string, unknown> | undefined
  /**
   * Previous record values — present for update (filter enter/exit detection)
   * and for delete (the row each subscriber's read rule is judged on; stripped
   * before delivery).
   */
  readonly oldRecord?: Record<string, unknown> | undefined
  /** Who produced the change. Defaults to `'user'`; the AI refinement write-back passes `'ai-refine'`. */
  readonly origin?: RecordChangeOrigin
  /** The write's mutation id and its session, for the subscriptions of that session only. */
  readonly echo?: MutationEcho | undefined
}

/** Publish on a table's channel, keeping the change a few seconds for a page whose connection opens late. */
const publishTableChange = (channel: string, event: Readonly<Record<string, unknown>>): void => {
  keepTableChange(channel, event)
  publishToChannel(channel, event)
}

/**
 * Normalise a raw DB record row into the `{ id, fields }` envelope the
 * `realtimeRecordPayloadSchema` expects. The `id` is lifted out; every other
 * column becomes a `fields` entry.
 */
const toRecordPayload = (
  recordId: string,
  raw: Readonly<Record<string, unknown>> | undefined
): Readonly<{ id: string; fields: Readonly<Record<string, unknown>> }> | undefined => {
  if (!raw) return undefined
  const { id: _id, ...rest } = raw
  return { id: recordId, fields: rest }
}

/** Publish one row's change event on its table's channel. */
const publishRowChange = (input: PublishRecordChangeInput): void => {
  const { appId, tableName, event, record, oldRecord, origin, echo } = input
  // The id as the records API names it — a string on every event, whether the
  // caller handed over the API record (create) or a driver row (delete).
  const recordId = String(input.recordId)
  const changeEvent: Readonly<Record<string, unknown>> = {
    type: 'change',
    event,
    table: tableName,
    recordId,
    timestamp: new Date().toISOString(),
    ...(record !== undefined ? { record: toRecordPayload(recordId, record) } : {}),
    ...(oldRecord !== undefined ? { oldRecord: toRecordPayload(recordId, oldRecord) } : {}),
    ...(origin !== undefined ? { origin } : {}),
  }
  publishTableChange(tableChannel(appId, tableName), withMutationEcho(changeEvent, echo))
}

/**
 * The `resync` notice of one table, as every publisher sends it: the table,
 * the reason and the time, plus what each subscriber is judged on (the changed
 * rows, or {@link RESYNC_EVERY_READER}), which the subscription strips.
 */
const publishResync = (
  appId: string,
  tableName: string,
  judgedOn: readonly Readonly<Record<string, unknown>>[] | typeof RESYNC_EVERY_READER,
  echo: MutationEcho | undefined
): void => {
  publishTableChange(
    tableChannel(appId, tableName),
    withMutationEcho(
      {
        type: 'resync',
        table: tableName,
        reason: 'bulk-change',
        timestamp: new Date().toISOString(),
        [RESYNC_ROWS_KEY]: judgedOn,
      },
      echo
    )
  )
}

/**
 * Publish everything one write changed, on each touched table's channel — the
 * single publishing point every record write reaches.
 *
 * Per table, a write that changed at most
 * `REALTIME_TRANSPORT_CONFIG.maxChangeEventsPerWrite` rows is announced one
 * `change` event per row; past that, one `resync` notice carrying the changed
 * rows for each subscriber's read rule to be judged on (the subscription
 * strips them before anything reaches the wire). See `planAnnouncements`.
 * With `asResync`, every table is announced as that one judged `resync`,
 * however few rows changed: a write no `change` may carry (a colour set by hand).
 *
 * Fire-and-forget and synchronous: pushing onto the in-memory listener set
 * cannot fail in a way that should block the write's response. A table with
 * zero open subscribers is a cheap no-op.
 */
export const publishRecordChanges = (input: {
  readonly appId: string
  readonly changes: readonly AnnouncedRowChange[]
  readonly origin?: RecordChangeOrigin
  readonly echo?: MutationEcho | undefined
  /** One `resync` per table, judged on its rows, whatever their count (a colour set by hand). */
  readonly asResync?: boolean | undefined
}): void => {
  const { appId, changes, origin, echo } = input
  const plan = planAnnouncements(
    changes,
    input.asResync === true ? 0 : REALTIME_TRANSPORT_CONFIG.maxChangeEventsPerWrite
  )
  plan.forEach((entry) => {
    if (entry.kind === 'resync') {
      publishResync(appId, entry.tableName, entry.rows, echo)
      return
    }
    entry.changes.forEach((change) =>
      publishRowChange({
        appId,
        tableName: change.tableName,
        event: change.event,
        recordId: change.recordId,
        record: change.record,
        oldRecord: change.oldRecord,
        ...(origin === undefined ? {} : { origin }),
        echo,
      })
    )
  })
}

/**
 * Tell every reader of each table to read it again: one `resync` notice per
 * table (a table named twice is told once), carrying the table's name and
 * nothing else — no row, no id, no field — and delivered to every subscriber
 * whose grant lets her read the table, without judging a row.
 *
 * For the engine's own bulk writes, whose rows are not known one by one or
 * must not be named: an account erasure (a row id published at that moment
 * would tie the row to the person erased, standing rule S5) and a seed run (an
 * operator act on the app's own state, not a series of record changes). Only
 * `echo` may ride along, and only to the writer's own session.
 *
 * Published after every held burst of an automation's writes that changed one
 * of the tables, so no reader hears an older change after it; for an erasure
 * (`erased`), those held changes are dropped instead (`announcement-bursts.ts`).
 */
export const publishTableResyncs = (input: {
  readonly appId: string
  readonly tableNames: readonly string[]
  readonly echo?: MutationEcho | undefined
  /** An erasure's notice: no held change of these tables is published. */
  readonly erased?: boolean
}): void => {
  settleOpenBursts({ appId: input.appId, tableNames: input.tableNames, erased: input.erased })
  new Set(input.tableNames).forEach((tableName) =>
    publishResync(input.appId, tableName, RESYNC_EVERY_READER, input.echo)
  )
}

/**
 * Publish a single row's change — a write of one row, through the same
 * publishing point as every other write, after every held burst that changed
 * its table (`announcement-bursts.ts`).
 */
export const publishRecordChange = (input: PublishRecordChangeInput): void => {
  const { appId, tableName, event, record, oldRecord, origin } = input
  settleOpenBursts({ appId, tableNames: [tableName] })
  publishRecordChanges({
    appId,
    changes: [{ tableName, event, recordId: String(input.recordId), record, oldRecord }],
    ...(origin === undefined ? {} : { origin }),
  })
}
