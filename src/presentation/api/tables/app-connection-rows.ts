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

import { scopeChangeToReader } from '@/domain/models/app/tables/realtime-row-scope-service'
import { relationshipFieldNames } from '@/domain/models/app/tables/record-id-service'
import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import { addChannelListener } from '@/infrastructure/realtime/channel-manager'
import { KEPT_MS, tableChangesSince } from '@/infrastructure/realtime/recent-table-changes'
import { tableChannel } from '@/infrastructure/realtime/record-change-publisher'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import {
  readRuleOf,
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
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables/table'
import type { RecheckSweep } from '@/infrastructure/realtime/connection-counter'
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

/** The frame one published event sends this reader, or none. */
const frameFor = (
  followed: FollowedTable,
  event: Readonly<Record<string, unknown>>,
  sessionId: string
): Readonly<Record<string, unknown>> | undefined => {
  const { table, grant } = followed
  const scoped = scopeChangeToReader(event, readRuleOf(table, grant))
  if (scoped === undefined) return undefined
  const { oldRecord: _previous, ...wire } = toWebSocketWireMessage(
    readableChange(grant.columns, scoped),
    undefined
  )
  return withOwnMutationId(
    withStringRelationshipLinks(wire, relationshipFieldNames(table)),
    event,
    sessionId
  )
}

/** A connection that follows no table. */
export const NO_ROWS: ConnectionRows = { listen: () => [], recheck: undefined }

/**
 * What a first opening is sent before the live changes: the changes the table
 * had since the page's reads began, or `stale` when they began longer ago than
 * changes are kept, and the page must read the table again.
 */
export const replayOf = (
  channel: string,
  since: number | undefined
): readonly Readonly<Record<string, unknown>>[] | 'stale' => {
  if (since === undefined) return []
  const now = Date.now()
  return now - since > KEPT_MS ? 'stale' : tableChangesSince(channel, since, now)
}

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
  return {
    // The changes made since the page's reads began are sent first, then every
    // live one: taken and listened to in one turn, so none is missed or sent twice.
    listen: (deliver) =>
      followed.map((entry) => {
        const channel = tableChannel(app.name, entry.table.name)
        const send =
          (marks: Readonly<Record<string, unknown>>) =>
          (event: Readonly<Record<string, unknown>>): void => {
            const frame = frameFor(entry, event, session.id)
            if (frame !== undefined) deliver({ ...frame, ...marks })
          }
        const missed = replayOf(channel, since)
        const stop = addChannelListener(channel, send({}))
        // A stale page reads the table again: the notice names only a table she is admitted to.
        if (missed === 'stale') deliver({ type: 'resync', table: entry.table.name, replay: true })
        else missed.forEach(send({ replay: true }))
        return stop
      }),
    recheck:
      rechecks.length === 0
        ? undefined
        : async (sweep) =>
            (await Promise.all(rechecks.map((recheck) => recheck(sweep)))).every(Boolean),
  }
}
