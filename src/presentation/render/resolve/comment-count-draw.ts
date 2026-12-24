/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The number a `comments` component in its count display is drawn with,
 * computed on the server so the page arrives with the true total in its HTML.
 *
 * The total is the record's APPROVED, live comments: what every reader of the
 * record sees in its thread (`readCommentSummaries`). It is read only for a
 * reader the comments API would answer a thread: one who may read the record
 * itself (the records API's own gates, {@link callerRecordGateOf}) and its
 * comments (judged before this, by the page pass). Anyone else reads zero, as
 * the API's anti-enumeration 404 reads to the count's island. Every count and
 * empty-thread check of a page is read together ({@link readThreadTotals}).
 *
 * A render with no comment reader (a static build) stamps nothing: the island
 * then reads the number itself once mounted.
 */

import { componentFields, rewriteComponent } from './component-rewrite'
import { callerRecordGateOf, readRowsForCaller } from './record-read-gate'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Component } from '@/domain/models/app/pages/components'

type Table = NonNullable<App['tables']>[number]

/** The key a count component carries its server-drawn total under. */
export const COMMENT_COUNT_KEY = '_commentCount'

/** The total the page pass stamped on a count component; `undefined` unstamped. */
export const stampedCommentCount = (
  props: Readonly<Record<string, unknown>> | undefined
): number | undefined => {
  const value = props?.[COMMENT_COUNT_KEY]
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined
}

/** What the count is read with: the page's reader and its data reader. */
export interface CommentCountContext {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb
}

/** A thread the page reads the total of, and whether that total is a count's. */
export interface ThreadTotalAsk {
  readonly table: Table
  readonly recordId: string
  /** A count reads zero for a record its reader may not read; an empty-thread check does not ask. */
  readonly gated: boolean
}

/** The totals the page's threads were read with, each asked as it was collected. */
export type ThreadTotals = (ask: ThreadTotalAsk) => number

const askKey = (ask: ThreadTotalAsk): string =>
  `${ask.table.name}\u0000${ask.recordId}\u0000${ask.gated ? 'count' : 'thread'}`

/**
 * The records of `table` among `ids` this reader may read, by the records
 * API's gates as the comments API asks them: the table's read grant, then, on a
 * table with a row-level rule, the records themselves, in one read. A record
 * that cannot be read for its rule (absent, an id the table cannot hold) is
 * left out, as the API refuses it.
 */
async function readableIds(
  table: Table,
  ids: readonly string[],
  ctx: CommentCountContext
): Promise<ReadonlySet<string>> {
  const input = { app: ctx.app, tableName: table.name, session: ctx.session, db: ctx.db }
  const gate = callerRecordGateOf(input)
  if (gate.kind === 'refused') return new Set()
  if (gate.rowCheck === undefined) return new Set(ids)
  const { rows } = await readRowsForCaller({
    ...input,
    query: { fields: ['id'], filter: [{ field: 'id', operator: 'in', value: [...ids] }] },
  }).catch(() => ({ rows: [] }))
  return new Set(rows.map((row) => String(row['id'])))
}

/** The totals of one table's threads: one summary read, and one record read for its counts. */
async function tableTotals(
  asks: readonly ThreadTotalAsk[],
  read: NonNullable<DataSourceDb['readCommentSummaries']>,
  ctx: CommentCountContext
): Promise<readonly (readonly [string, number])[]> {
  const table = asks[0]?.table
  if (table === undefined) return []
  const ids = [...new Set(asks.map((ask) => ask.recordId))]
  const gated = [...new Set(asks.filter((ask) => ask.gated).map((ask) => ask.recordId))]
  const [summaries, readable] = await Promise.all([
    read(table, ids, 'counts'),
    gated.length === 0 ? new Set<string>() : readableIds(table, gated, ctx),
  ])
  return asks.map((ask) => [
    askKey(ask),
    ask.gated && !readable.has(ask.recordId) ? 0 : (summaries.get(ask.recordId)?.count ?? 0),
  ])
}

/**
 * The totals of every thread a page draws a count or an empty-thread check
 * of, read together: per table, one read of the summaries and one of the
 * records its counts name, whatever the number of threads. A count reads zero
 * for a record its reader may not read, else the record's approved comments.
 * `undefined` when the render has no comment reader.
 */
export async function readThreadTotals(
  asks: readonly ThreadTotalAsk[],
  ctx: CommentCountContext
): Promise<ThreadTotals | undefined> {
  const read = ctx.db.readCommentSummaries
  if (read === undefined) return undefined
  const byTable = Map.groupBy(asks, (ask) => ask.table.name)
  const entries = await Promise.all(
    [...byTable.values()].map((group) => tableTotals(group, read, ctx))
  )
  const totals = new Map(entries.flat())
  return (ask) => totals.get(askKey(ask)) ?? 0
}

/** The count component with its total stamped; as it came when none was read. */
export const withDrawnCommentCount = (node: Component, count: number | undefined): Component =>
  count === undefined
    ? node
    : rewriteComponent(node, {
        props: { ...componentFields(node.props ?? {}), [COMMENT_COUNT_KEY]: count },
      })
