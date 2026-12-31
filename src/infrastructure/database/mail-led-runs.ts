/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every run a received message led to, and their deletion: what erasing an
 * address, erasing an account and the retention of received email share.
 *
 * A message leads to the run it starts, to that run started again however many
 * times, and to every run one of these started, at any depth. Each of them names
 * the message's own run (`message_run_id`), so one read of an index finds them,
 * whichever runs in between kept a row. A run recorded before that column is
 * found by what it carries instead: the root of its mail chain (`root_run_id`),
 * the run that handed it its data (`relay`), and, for a run started again, the
 * sender or the message its starting data names. Only runs an email trigger
 * started are read for that: an address anybody else wrote in a run is no sign
 * that a message led to it.
 *
 * Runs are read in short pages and deleted in short transactions, the last
 * started first, so nothing else waits and a deletion that stops half-way leaves
 * each run it did not reach findable from the message.
 */

import { sql } from 'drizzle-orm'
import { executeRawOn, type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import { inPacedSlices, newPace, pacedTransaction } from './short-transactions'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { DatabaseService, Dialect } from './drizzle/layer'

/**
 * How the deletion of runs is sliced: each run holds its steps and a place in
 * every index of the history, so a few are as heavy as many of anything else.
 */
const HEAVY = { first: 5, targetMs: 15 }

/** The database, or a transaction open on it. */
interface ReadsOn {
  readonly tx: Readonly<RawSqlRunner>
  readonly dialect: Dialect
}

/** One received message, as its line in the ledger names it and the run it started. */
export interface ReceivedMessage {
  readonly automationName: string
  readonly messageId: string
  readonly runId: string | undefined
}

/** A run an email trigger started: from a message, or started again from what one received. */
interface ReceivedRun {
  readonly id: string
  readonly automationName: string
  /** The run its message started, when this is another one. */
  readonly messageRunId: string | undefined
  readonly messageId: string | undefined
  readonly sender: string | undefined
}

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** How a message is told from any other: its automation and its id, as the ledger's key. */
export const messageKey = (automationName: string, messageId: string): string =>
  JSON.stringify([automationName, messageId])

/** The next `limit` runs an email trigger started, after the run `after`. */
const receivedRunsAfter = async (
  { client, dialect }: DatabaseService,
  after: string,
  limit: number
): Promise<readonly ReceivedRun[]> => {
  const starting = sql`r.trigger_data`
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT r.id, r.message_run_id, d.name AS automation,
          ${dialect.sql.jsonTextAt(starting, ['messageId'])} AS message_id,
          ${dialect.sql.jsonTextAt(starting, ['from', 'address'])} AS sender
        FROM ${dialect.sql.systemTableRef('automation_runs')} AS r
        JOIN ${dialect.sql.systemTableRef('automation_definitions')} AS d ON d.id = r.automation_id
        WHERE r.origin = 'mail' AND r.root_run_id > ${after} AND r.id = r.root_run_id
        ORDER BY r.root_run_id LIMIT ${limit}`
  )
  return rows.map((row) => ({
    id: String(row['id']),
    automationName: String(row['automation']),
    messageRunId: textOf(row['message_run_id']),
    messageId: textOf(row['message_id']),
    sender: textOf(row['sender'])?.toLowerCase(),
  }))
}

/** The ids of the runs an email trigger started that `matches` takes, read a short page at a time. */
const receivedRunsWhere = async (
  database: DatabaseService,
  matches: (run: ReceivedRun) => boolean
): Promise<readonly string[]> => {
  const pace = newPace()
  let found: readonly string[] = []
  for (let after: string | undefined = ''; after !== undefined;) {
    const limit = pace.size()
    const started = performance.now()
    const page: readonly ReceivedRun[] = await receivedRunsAfter(database, after, limit)
    pace.took(limit, performance.now() - started)
    found = [...found, ...page.filter(matches).map((run) => run.id)]
    after = page.length < limit ? undefined : page.at(-1)?.id
  }
  return found
}

/** The runs the messages from `address` (lower-cased) started, started again included. */
export const runsReceivedFrom = async (
  database: DatabaseService,
  address: string
): Promise<readonly string[]> => {
  const { client, dialect } = database
  const kept = await runsOfMessagesFrom({ tx: client, dialect }, address)
  const naming = await receivedRunsWhere(database, (run) => run.sender === address)
  return [...new Set([...kept, ...naming])]
}

/** The runs the messages still kept from `address` (lower-cased) started. */
export const runsOfMessagesFrom = async (
  { tx, dialect }: ReadsOn,
  address: string
): Promise<readonly string[]> =>
  (
    await executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT run_id FROM ${dialect.sql.systemTableRef('inbound_emails')}
          WHERE from_address = ${address} AND run_id IS NOT NULL`
    )
  ).map((row) => String(row['run_id']))

/** The runs `messages` started, and those started again before each named the message's run. */
export const runsReceivedAs = async (
  database: DatabaseService,
  messages: readonly ReceivedMessage[]
): Promise<readonly string[]> => {
  if (messages.length === 0) return []
  const keys = new Set(messages.map((one) => messageKey(one.automationName, one.messageId)))
  const again = await receivedRunsWhere(
    database,
    (run) =>
      run.messageRunId === undefined &&
      run.messageId !== undefined &&
      keys.has(messageKey(run.automationName, run.messageId))
  )
  return [...new Set([...messages.flatMap(({ runId }) => runId ?? []), ...again])]
}

/** The runs that name one of `runIds` as the run they go back to, came from or were handed data by. */
const ledStraightFrom = async (
  { tx, dialect }: ReadsOn,
  runIds: readonly string[]
): Promise<readonly string[]> => {
  const runs = dialect.sql.systemTableRef('automation_runs')
  const ids = inList(runIds)
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id FROM ${runs} WHERE message_run_id IN (${ids})
        UNION SELECT id FROM ${runs} WHERE origin = 'mail' AND root_run_id IN (${ids})
        UNION SELECT id FROM ${runs}
          WHERE relay IS NOT NULL AND ${dialect.sql.jsonExtractPath(sql`relay`, 'run')} IN (${ids})`
  )
  return rows.map((row) => String(row['id']))
}

/** `started` and every run they led to, at any depth, each once, the first started first. */
export const runsLedBy = async (
  { client, dialect }: DatabaseService,
  started: readonly string[]
): Promise<readonly string[]> => {
  const found = new Set(started)
  for (let next: readonly string[] = [...found]; next.length > 0;) {
    const led = await inTurn(chunksOf(next), (chunk) =>
      ledStraightFrom({ tx: client, dialect }, chunk)
    )
    next = [...new Set(led.flat())].filter((id) => !found.has(id))
    next.forEach((id) => found.add(id))
  }
  return [...found]
}

/**
 * Read what deleting the runs `ids` touches, on SQLite: a transaction there runs
 * on the event loop, and would wait for the disk on every page of a run last
 * read weeks ago, while a read of its own runs beside it. PostgreSQL deletes
 * beside its clients.
 */
const readAhead = async (
  { client, dialect }: DatabaseService,
  ids: readonly string[]
): Promise<void> => {
  if (!dialect.sql.singleWriter) return
  const slice = inList(ids)
  await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT
          (SELECT sum(length(trigger_data)) FROM ${dialect.sql.systemTableRef('automation_runs')} WHERE id IN (${slice})) AS runs,
          (SELECT sum(length(input) + length(output)) FROM ${dialect.sql.systemTableRef('automation_run_steps')} WHERE run_id IN (${slice})) AS steps`
  )
}

/**
 * Delete `started` and every run they led to, with their steps, what waits on
 * them and the calls their agents hold (`ON DELETE CASCADE` on the run). Answers
 * how many runs went.
 */
export const deleteRunsLedBy = async (
  database: DatabaseService,
  started: readonly string[]
): Promise<number> => {
  let deleted = 0
  const leaving = await runsLedBy(database, started)
  const pace = newPace(HEAVY)
  await inPacedSlices(leaving.toReversed(), pace, async (slice) => {
    await readAhead(database, slice)
    await pacedTransaction(database, pace, slice, async ({ tx, dialect }) => {
      const gone = await executeRawOn(
        dialect.kind,
        tx,
        sql`DELETE FROM ${dialect.sql.systemTableRef('automation_runs')}
            WHERE id IN (${inList(slice)}) RETURNING id`
      )
      deleted += gone.length
    })
  })
  return deleted
}
