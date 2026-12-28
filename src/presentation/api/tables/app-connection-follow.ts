/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What one app connection follows, for the page its reader is on
 * (`app-connection-handlers.ts`): the row events of the page's tables
 * (`app-connection-rows.ts`) and the comment threads drawn on it.
 *
 * The browser names the page by its address and each thread by its table and
 * record (`?page=&follow=table:record,…`, then a `follow` message when she
 * moves to another page in place); it never names a table to stream. The page's
 * tables are the server's own reading of that page (`app-connection-page.ts`),
 * each admitted by her grant; a thread is followed only when her read of its
 * record is admitted exactly as `GET /records/:id` would admit it, and that
 * read is judged again before each frame about it is sent
 * ({@link recordJudge}), afresh whenever the record or her grant changed, so a
 * reader who may no longer read the record learns nothing more of the activity
 * under it.
 */

import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { followedPageTables } from './app-connection-page'
import { NO_ROWS, resolveConnectionRows, type ConnectionRows } from './app-connection-rows'
import { checkCommentReadGate } from './comment-handler-shared'
import { organizationStandingOf } from './subscription-grant'
import type { JudgementClock, StampSource } from './ordered-delivery'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { RequestRealtime } from '@/presentation/api/runtime/request-realtime'
import type { Context } from 'hono'

/** The most threads one page's connection follows; a page drawing more follows the first ones. */
const MAX_FOLLOWED_RECORDS = 32

/** How long one judgement of her read of a record answers the frames that follow it. */
export const JUDGEMENT_WINDOW_MS = 250

/** A record a connection follows: its comment changes and who types under it. */
export interface WatchedRecord {
  readonly table: string
  readonly recordId: string
  /** The page the connection follows, as typing frames name it. */
  readonly pagePath: string
}

/** Everything a connection follows for one page. */
export interface Following {
  /** The page's address, as the browser named it. */
  readonly page: string
  readonly rows: ConnectionRows
  /** The threads followed, each admitted; the first is the one typing frames name. */
  readonly records: readonly WatchedRecord[]
}

/** What the browser names for one page: its address, its threads, and when its reads began. */
export interface FollowRequest {
  readonly page: string | undefined
  readonly follow: string | undefined
  /** Only on the first opening: when the page's reads began (epoch milliseconds). */
  readonly since?: number | undefined
}

/** `table:record,table:record`, each pair once, the first {@link MAX_FOLLOWED_RECORDS} of them. */
export const namedRecords = (
  follow: string | undefined
): readonly { readonly table: string; readonly recordId: string }[] => {
  const pairs = (follow ?? '')
    .split(',')
    .slice(0, MAX_FOLLOWED_RECORDS * 2)
    .map((pair) => {
      const at = pair.indexOf(':')
      return at <= 0 ? undefined : { table: pair.slice(0, at), recordId: pair.slice(at + 1) }
    })
    .filter((pair): pair is { table: string; recordId: string } => pair?.recordId !== undefined)
    .filter((pair) => pair.recordId !== '')
  const unique = new Map(pairs.map((pair) => [`${pair.table}\u0000${pair.recordId}`, pair]))
  return [...unique.values()].slice(0, MAX_FOLLOWED_RECORDS)
}

/** Whether her read of a record is admitted now, exactly as `GET /records/:id` would admit it. */
const admitsRecord = async (
  c: Context,
  app: App,
  record: { readonly table: string; readonly recordId: string }
): Promise<boolean> => {
  const table = findTableByIdOrName(app.tables, record.table)
  if (table === undefined) return false
  const refused = await runDomainPromise(c, checkCommentReadGate(c, app, table, record.recordId))
  return refused === undefined
}

/**
 * The records a connection follows, each admitted; a record she may not read
 * is followed by nobody, and nothing says why. A judgement that fails admits
 * nothing.
 */
const resolveWatchedRecords = async (
  c: Context,
  app: App,
  request: FollowRequest
): Promise<readonly WatchedRecord[]> => {
  const named = namedRecords(request.follow)
  const admitted = await Promise.all(
    named.map((record) => admitsRecord(c, app, record).catch(() => false))
  )
  return named
    .filter((_, index) => admitted[index] === true)
    .map((record) => ({
      table: findTableByIdOrName(app.tables, record.table)?.name ?? record.table,
      recordId: record.recordId,
      pagePath: request.page ?? '',
    }))
}

/** The connection's reader, as a page judges who may open it. */
const pageReaderOf = (c: Context, session: Readonly<UserSession>): SessionInfo => {
  const { userRole, userGroups } = getTableContext(c)
  return { userId: session.userId, role: userRole, groups: userGroups }
}

/**
 * Resolve everything a connection follows for the page the browser names. A
 * connection a thread opened on its own (`?table=&record=`, a thread following
 * under its own key) follows that record only, and no table.
 */
export const resolveFollowing = async (
  c: Context,
  app: App,
  session: Readonly<UserSession>,
  request: FollowRequest
): Promise<Following> => {
  const own = c.req.query('table')
  const legacy = own !== undefined ? `${own}:${c.req.query('record') ?? ''}` : undefined
  const records = await resolveWatchedRecords(c, app, {
    ...request,
    follow: legacy ?? request.follow,
  })
  const rows =
    legacy === undefined
      ? await resolveConnectionRows(c, app, {
          tables: followedPageTables(app, request.page, pageReaderOf(c, session)),
          since: request.since,
        })
      : NO_ROWS
  return { page: request.page ?? '', rows, records }
}

/**
 * {@link resolveFollowing} for the next page of an open connection. One whose
 * holder no longer works where it was opened follows nothing there: the page is
 * read by what the connection was opened with, which is no longer hers.
 */
export const followNextPage = async (
  c: Context,
  app: App,
  session: Readonly<UserSession>,
  request: FollowRequest
): Promise<Following> => {
  const stands = organizationStandingOf(c, session)
  return stands === undefined || (await stands())
    ? resolveFollowing(c, app, session, request)
    : { page: request.page ?? '', rows: { ...NO_ROWS, recheck: async () => false }, records: [] }
}

/** A record, as a judgement about it is kept and dropped. */
type RecordKey = Pick<WatchedRecord, 'table' | 'recordId'>

/** How a connection judges her read of the records it follows, and drops what it kept. */
export interface RecordJudge {
  /** Whether she may still read `record`, judged before a frame about it is sent. */
  readonly judge: (record: WatchedRecord) => Promise<boolean>
  /** Drop the judgement kept for `record`: the record changed, so the next frame is judged afresh. */
  readonly forget: (record: RecordKey) => void
}

const keyOf = (record: RecordKey): string => `${record.table}\u0000${record.recordId}`

/**
 * How a connection judges, before each frame about a record it follows is
 * sent, whether its reader may still read that record. One judgement answers
 * the frames about the same record within {@link JUDGEMENT_WINDOW_MS}, so a
 * burst costs one read per record, but only while nothing that decides it
 * changed: a change to the record ({@link RecordJudge.forget}, on its update,
 * its deletion or a bulk change of its table) or a move of the identity stamp
 * (her role, groups, assignments, account or sessions written, by whatever
 * road) drops it, and the next frame is judged afresh. A failure is a refusal.
 */
export const recordJudge = (
  judge: (record: WatchedRecord) => Promise<boolean>,
  clock: JudgementClock = {}
): RecordJudge => {
  const now = clock.now ?? Date.now
  const recent = new Map<
    string,
    { readonly at: number; readonly stamp: number | undefined; readonly verdict: Promise<boolean> }
  >()
  return {
    judge: (record) => {
      const key = keyOf(record)
      const at = now()
      // Read before the judgement, so a move landing during it is judged next time.
      const stamp = clock.stamp?.()
      const held = recent.get(key)
      if (held !== undefined && held.stamp === stamp && at - held.at < JUDGEMENT_WINDOW_MS) {
        return held.verdict
      }
      const verdict = judge(record).catch(() => false)
      recent.set(key, { at, stamp, verdict })
      return verdict
    },
    forget: (record) => {
      recent.delete(keyOf(record))
    },
  }
}

/**
 * {@link recordJudge} over her read of each record, on the services of the
 * connection's request, for as long as she works where it was opened.
 */
export const recordJudgeFor = (
  c: Context,
  app: App,
  holder: { readonly session: Readonly<UserSession>; readonly stamp: StampSource | undefined }
) => {
  const stands = organizationStandingOf(c, holder.session)
  return recordJudge(
    async (record) =>
      (stands === undefined || (await stands())) && (await admitsRecord(c, app, record)),
    { stamp: holder.stamp }
  )
}

/** Whether a published table change touches `record`: a change naming it, or a bulk change of its table. */
export const changesRecord = (
  event: Readonly<Record<string, unknown>>,
  record: RecordKey
): boolean =>
  event['table'] === record.table &&
  (event['type'] === 'resync' ||
    (event['type'] === 'change' && String(event['recordId']) === record.recordId))

/**
 * Listen on the tables of the records followed: a change to one drops the
 * judgement kept for it, so the next frame about it is judged afresh.
 * Answers how to stop each.
 */
export const forgetOnRecordChange = (
  owner: { readonly realtime: Pick<RequestRealtime, 'channels'>; readonly app: Pick<App, 'name'> },
  records: readonly WatchedRecord[],
  judge: RecordJudge
): readonly (() => void)[] =>
  records.map((record) =>
    owner.realtime.channels.listen(
      { kind: 'table', appId: owner.app.name, table: record.table },
      (event) => {
        if (changesRecord(event, record)) judge.forget(record)
      }
    )
  )

/** The channel a followed record's comment changes and typing travel on. */
export const recordActivityOf = (appName: string, record: RecordKey) =>
  ({
    kind: 'record-activity',
    appId: appName,
    table: record.table,
    recordId: record.recordId,
  }) as const

/** The page a `follow` message names, or none: an address and the threads drawn on it. */
export const followRequestOf = (
  message: Readonly<Record<string, unknown>>
): FollowRequest | undefined =>
  message['type'] === 'follow' && typeof message['page'] === 'string'
    ? {
        page: message['page'],
        follow: typeof message['follow'] === 'string' ? message['follow'] : undefined,
      }
    : undefined
