/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The row events an app connection carries (`app-connection-handlers.ts`):
 * every change to the tables the open page reads, judged for the connection's
 * reader exactly as a table subscription judges it (`subscribe-handlers.ts`).
 *
 * The tables are the page's own, taken by the server from the page the
 * browser names (`app-connection-page.ts`), at most {@link MAX_FOLLOWED_TABLES}
 * of them, counted before any grant is resolved. Each is admitted only when the
 * reader may subscribe to it: her grant is resolved once, a table she may not
 * read (or whose rows she may read none of) is followed by nobody and nothing
 * says why. Per event, her row rule judges the row (a row leaving her view
 * becomes a bare removal of its id), the columns she may read cut its fields,
 * and the previous values are never sent. Her own session's writes carry their
 * mutation id, so the page that wrote recognises its echo.
 *
 * On its first opening only, the page also says when its reads began
 * (`?since=`): the changes made to its tables since then
 * (`recent-table-changes.ts`) are sent first, marked `replay`, judged the same
 * way, so a write landing while the page is on its way is not lost. A page
 * whose reads began longer ago than the server keeps changes is sent one
 * `resync` per table instead: every element reading it reads once. A reconnect
 * names no `since`, and its single read is the recovery. A change of her
 * grants closes the connection (`4001`): the page opens it again, judged as
 * things stand then.
 */

import { recordLabelsFor } from '@/application/use-cases/tables/record-write-echo'
import { scopeChangeToReader } from '@/domain/models/app/tables/realtime-row-scope-service'
import { relationshipFieldNames } from '@/domain/models/app/tables/record-id-service'
import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import { logError } from '@/infrastructure/logging/logger'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { requestRealtime, type RequestRealtime } from '@/presentation/api/runtime/request-realtime'
import { runOnRequest } from '@/presentation/api/runtime/run-effect'
import {
  liveReadRuleOf,
  recheckGrant,
  resolveHandshakeGrant,
  type SubscriptionGrant,
} from './subscription-grant'
import {
  readableChange,
  toWebSocketWireMessage,
  withOwnMutationId,
  withStringRelationshipLinks,
} from './subscription-payload'
import type { RecheckSweep } from '@/application/ports/services/live-connections'
import type { LinkReader } from '@/application/use-cases/tables/linked-row-visibility'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables/table'
import type { Context } from 'hono'

/** The most tables one page's connection follows; a page reading more follows the first ones. */
const MAX_FOLLOWED_TABLES = 32

/** One table a connection follows, with the grant its events are judged by. */
interface FollowedTable {
  readonly table: Table
  readonly grant: SubscriptionGrant
}

/** The row events of one connection: how to listen, and how its grants are judged again. */
export interface ConnectionRows {
  /** Listen on every followed table; answers how to stop each. */
  readonly listen: (
    deliver: (frame: Readonly<Record<string, unknown>>) => void
  ) => readonly (() => void)[]
  /** Whether every followed table's grant is still the one the connection opened with. */
  readonly recheck: ((sweep: RecheckSweep) => Promise<boolean>) | undefined
}

/** The tables named, known to the app, each once, the first {@link MAX_FOLLOWED_TABLES} of them. */
const knownTables = (app: App, names: readonly string[]): readonly Table[] => {
  const tables = names
    .slice(0, MAX_FOLLOWED_TABLES * 2)
    .map((name) => findTableByIdOrName(app.tables, name))
    .filter((table): table is Table => table !== undefined)
  return [...new Map(tables.map((table) => [table.name, table])).values()].slice(
    0,
    MAX_FOLLOWED_TABLES
  )
}

/** A row event as it is sent: its record `{ id, fields }`, when it carries one. */
type Frame = Readonly<Record<string, unknown>>

/** The fields of a record payload `{ id, fields }`, or none. */
const fieldsOf = (payload: unknown): Readonly<Record<string, unknown>> =>
  (payload as { readonly fields?: Readonly<Record<string, unknown>> } | undefined)?.fields ?? {}

/**
 * The relationship fields a change names anew, among those this reader is sent:
 * every one of a record she had not been sent, and each whose key moved.
 */
const relinkedFields = (table: Table, frame: Frame, previous: unknown): readonly string[] => {
  const now = fieldsOf(frame['record'])
  const before = fieldsOf(previous)
  return relationshipFieldNames(table).filter(
    (name) =>
      Object.hasOwn(now, name) &&
      (previous === undefined || String(now[name]) !== String(before[name]))
  )
}

/** The frame one published event sends this reader, or none, with the relationship fields it names anew. */
const frameFor = (
  followed: FollowedTable,
  event: Readonly<Record<string, unknown>>,
  sessionId: string
): { readonly frame: Frame; readonly relinked: readonly string[] } | undefined => {
  const { table, grant } = followed
  const scoped = scopeChangeToReader(event, liveReadRuleOf(table, grant))
  if (scoped === undefined) return undefined
  const { oldRecord: previous, ...wire } = toWebSocketWireMessage(
    readableChange(grant.columns, scoped),
    undefined
  )
  const frame = withOwnMutationId(
    withStringRelationshipLinks(wire, relationshipFieldNames(table)),
    event,
    sessionId
  )
  return { frame, relinked: relinkedFields(table, frame, previous) }
}

/** Who a connection's labels are read for, and where: her request, the app, her reader identity. */
interface LabelScope {
  readonly c: Context
  readonly app: App
  readonly reader: LinkReader | undefined
}

/**
 * `frame`, its record carrying the labels of the relationship fields it names
 * anew (`_display`), resolved as THIS reader may read them: a related table,
 * field or row she may not read gives no label, and a label is never resolved
 * as the writer. An empty block still says the labels were judged, so her page
 * drops the name a moved key held before; a read that fails is sent so too.
 */
const withLabels = async (
  scope: LabelScope,
  table: Table,
  sent: { readonly frame: Frame; readonly relinked: readonly string[] }
): Promise<Frame> => {
  const { frame, relinked } = sent
  const record = frame['record'] as { readonly id?: unknown } | undefined
  if (record === undefined || scope.reader === undefined) return frame
  const named = fieldsOf(record)
  const read = await runOnRequest(
    scope.c,
    recordLabelsFor(scope.app, table.name, scope.reader, {
      id: String(record.id),
      fields: Object.fromEntries(relinked.map((name) => [name, named[name]])) as Parameters<
        typeof recordLabelsFor
      >[3]['fields'],
    })
  )
  if (read._tag === 'Failure') {
    logError('[realtime] relationship labels unread; the row event names none', read.failure)
  }
  const display = read._tag === 'Success' ? (read.success ?? {}) : {}
  return { ...frame, record: { ...record, _display: display } }
}

/**
 * How one connection's frames are delivered: in the order they came, a frame
 * whose labels are being read holding back the ones behind it; with none
 * waiting, a frame that needs no label is sent at once.
 */
const inOrder = (deliver: (frame: Frame) => void) => {
  const state = { pending: Promise.resolve(), waiting: 0 }
  return (frame: Frame | Promise<Frame>): void => {
    if (state.waiting === 0 && !(frame instanceof Promise)) return deliver(frame)
    state.waiting += 1
    state.pending = state.pending
      .then(() => frame)
      .then(deliver)
      .catch((cause: unknown) => logError('[realtime] a row event could not be sent', cause))
      .finally(() => {
        state.waiting -= 1
      })
    return undefined
  }
}

/**
 * Listen on every followed table. The changes made since the page's reads
 * began are sent first, then every live one: taken and listened to in one
 * turn, so none is missed or sent twice.
 */
const listenRows = (
  followed: readonly FollowedTable[],
  on: {
    readonly scope: LabelScope
    readonly channels: RequestRealtime['channels']
    readonly sessionId: string
    readonly since: number | undefined
  },
  deliver: (frame: Frame) => void
): readonly (() => void)[] => {
  const ordered = inOrder(deliver)
  return followed.map((entry) => {
    const channel = { kind: 'table', appId: on.scope.app.name, table: entry.table.name } as const
    const send =
      (marks: Frame) =>
      (event: Frame): void => {
        const sent = frameFor(entry, event, on.sessionId)
        if (sent === undefined) return
        const marked = { ...sent, frame: { ...sent.frame, ...marks } }
        ordered(
          sent.relinked.length === 0 ? marked.frame : withLabels(on.scope, entry.table, marked)
        )
      }
    const missed = replayOf(on.channels, channel, on.since)
    const stop = on.channels.listen(channel, send({}))
    // A stale page reads the table again: the notice names only a table she is admitted to.
    if (missed === 'stale') ordered({ type: 'resync', table: entry.table.name, replay: true })
    else missed.forEach(send({ replay: true }))
    return stop
  })
}

/** A connection that follows no table. */
export const NO_ROWS: ConnectionRows = { listen: () => [], recheck: undefined }

/**
 * What a first opening is sent before the live changes: the changes the table
 * had since the page's reads began, or `stale` when they began longer ago than
 * changes are kept, and the page must read the table again.
 */
export const replayOf = (
  channels: Pick<RequestRealtime['channels'], 'tableChangesSince'>,
  table: { readonly appId: string; readonly table: string },
  since: number | undefined
): readonly Readonly<Record<string, unknown>>[] | 'stale' =>
  since === undefined ? [] : channels.tableChangesSince(table.appId, table.table, since)

/** When the page's reads began (epoch milliseconds), as its script names it on first opening. */
export const sinceOf = (named: string | undefined): number | undefined => {
  const at = Number(named)
  return Number.isFinite(at) && at > 0 ? at : undefined
}

/**
 * Resolve the tables a connection follows for its reader: those she may
 * subscribe to, each with its grant. Resolved before the socket listens, so
 * nothing published once it does is judged without one.
 */
export const resolveConnectionRows = async (
  c: Context,
  app: App,
  input: { readonly tables: readonly string[]; readonly since?: number | undefined }
): Promise<ConnectionRows> => {
  const tables = knownTables(app, input.tables)
  const { since } = input
  if (tables.length === 0) return NO_ROWS
  const { session, userRole, userGroups } = getTableContext(c)
  const { channels } = requestRealtime(c)
  const resolved = await Promise.all(
    tables.map(async (table) => ({
      table,
      grant: await resolveHandshakeGrant(c, session, { userRole, userGroups }, { table, app }),
    }))
  )
  const followed = resolved.filter(
    (entry): entry is FollowedTable =>
      entry.grant?.plan.allowed === true && entry.grant.rows.kind !== 'no-row'
  )
  const rechecks = followed.map(({ table, grant }) =>
    recheckGrant({ c, session, table, app, fingerprint: grant.fingerprint })
  )
  // Her labels are read as her: the reader the page's own reads are made as.
  const scope: LabelScope = {
    c,
    app,
    reader: userRole === '' ? undefined : { session, role: userRole, groups: userGroups },
  }
  return {
    listen: (deliver) =>
      listenRows(followed, { scope, channels, sessionId: session.id, since }, deliver),
    recheck:
      rechecks.length === 0
        ? undefined
        : async (sweep) =>
            (await Promise.all(rechecks.map((recheck) => recheck(sweep)))).every(Boolean),
  }
}
