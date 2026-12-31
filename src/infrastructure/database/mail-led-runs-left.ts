/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The runs received email led to whose message is no longer kept: what the
 * sweep of received email finishes, after a deletion that stopped half-way and
 * for a run that was still going when its message left.
 *
 * They are found from the runs they go back to, by index. Such a run is:
 * - kept while the ledger holds its message, by the run or by the message's id;
 * - gone with all it led to once it is no longer there;
 * - kept until its own age passes its automation's retention, when only the
 *   message is gone.
 */

import { and, eq, gte, isNull, sql, type SQL } from 'drizzle-orm'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { inboundEmails as inboundPg } from '@/infrastructure/database/drizzle/schema/inbound-emails'
import { inboundEmails as inboundSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/inbound-emails'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { messageKey } from './mail-led-runs'
import { inList, STATEMENT_SLICE } from './sql/statement-slices'
import type { DatabaseService, Dialect } from './drizzle/layer'

const inbound = resolveDialectSchema(inboundPg, inboundSqlite)

/** How long a message is given to name the run it started before that run is judged. */
const BEING_RECEIVED_MS = 60 * 60 * 1000

/** Before when a message of each automation is past its retention, and of any other. */
export interface ReceivedBefore {
  readonly byAutomation: ReadonlyMap<string, Date>
  readonly otherwise: Date
}

/** What is known of a run others go back to. */
interface SourceRun {
  readonly id: string
  readonly automationName: string
  readonly messageRunId: string | null
  readonly messageId: string | null
  readonly createdAt: Date
}

/** The two links a run goes back by: its message's run, or the root of its mail chain. */
const LINKS: readonly {
  readonly column: Readonly<SQL>
  readonly when: Readonly<SQL>
}[] = [
  { column: sql`message_run_id`, when: sql`message_run_id IS NOT NULL` },
  { column: sql`root_run_id`, when: sql`origin = 'mail'` },
]

/** The next page of the runs others go back to by `link`, after the run `after`. */
const sourcesAfter = async (
  { client, dialect }: DatabaseService,
  link: (typeof LINKS)[number],
  after: string
): Promise<readonly string[]> =>
  (
    await executeRawOn(
      dialect.kind,
      client,
      sql`SELECT DISTINCT ${link.column} AS id FROM ${dialect.sql.systemTableRef('automation_runs')}
          WHERE ${link.when} AND ${link.column} > ${after}
          ORDER BY ${link.column} LIMIT ${STATEMENT_SLICE}`
    )
  ).map((row) => String(row['id']))

/** Those of `runIds` that no message of the ledger names as the run it started. */
const namedByNoMessage = async (
  { client, dialect }: DatabaseService,
  runIds: readonly string[]
): Promise<readonly string[]> => {
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT run_id FROM ${dialect.sql.systemTableRef('inbound_emails')}
        WHERE run_id IN (${inList(runIds)})`
  )
  const named = new Set(rows.map((row) => String(row['run_id'])))
  return runIds.filter((id) => !named.has(id))
}

const nullableText = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/** The rows of `runIds` that are still there. */
const sourceRunsOf = async (
  { client, dialect }: DatabaseService,
  runIds: readonly string[]
): Promise<readonly SourceRun[]> =>
  (
    await executeRawOn(
      dialect.kind,
      client,
      sql`SELECT r.id, r.message_run_id, r.created_at, d.name AS automation,
            ${dialect.sql.jsonTextAt(sql`r.trigger_data`, ['messageId'])} AS message_id
          FROM ${dialect.sql.systemTableRef('automation_runs')} AS r
          JOIN ${dialect.sql.systemTableRef('automation_definitions')} AS d ON d.id = r.automation_id
          WHERE r.id IN (${inList(runIds)})`
    )
  ).map((row) => ({
    id: String(row['id']),
    automationName: String(row['automation']),
    messageRunId: nullableText(row['message_run_id']),
    messageId: nullableText(row['message_id']),
    createdAt: new Date(row['created_at'] as string | number | Date),
  }))

/** The keys (`messageKey`) of the messages of `sources` the ledger still holds. */
const messagesKept = async (
  client: DatabaseService['client'],
  dialect: Dialect,
  sources: readonly SourceRun[]
): Promise<ReadonlySet<string>> => {
  const asked = sources.filter((run) => run.messageId !== null)
  if (asked.length === 0) return new Set()
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT automation_name, message_id FROM ${dialect.sql.systemTableRef('inbound_emails')}
        WHERE automation_name IN (${inList([...new Set(asked.map((run) => run.automationName))])})
          AND message_id IN (${inList(asked.map((run) => String(run.messageId)))})`
  )
  return new Set(
    rows.map((row) => messageKey(String(row['automation_name']), String(row['message_id'])))
  )
}

/** Whether a message is being received now: recorded, its run started and not yet named on it. */
const isReceiving = async (client: DatabaseService['client'], now: Date): Promise<boolean> =>
  (
    await client
      .select({ id: inbound.id })
      .from(inbound)
      .where(
        and(
          isNull(inbound.runId),
          eq(inbound.status, 'started'),
          gte(inbound.receivedAt, new Date(now.getTime() - BEING_RECEIVED_MS))
        )
      )
      .limit(1)
  ).length > 0

/** Those of `runIds` whose message has left, so that what goes back to them leaves too. */
const leftBehindAmong = async (
  database: DatabaseService,
  runIds: readonly string[],
  past: ReceivedBefore
): Promise<readonly string[]> => {
  const { client, dialect } = database
  const unnamed = await namedByNoMessage(database, runIds)
  if (unnamed.length === 0) return []
  const sources = new Map((await sourceRunsOf(database, unnamed)).map((run) => [run.id, run]))
  const kept = await messagesKept(client, dialect, [...sources.values()])
  const receiving = await isReceiving(client, new Date())
  return unnamed.filter((id) => {
    const run = sources.get(id)
    // A message whose run is not named on it yet is told by nothing here: the next pass judges.
    if (run === undefined) return !receiving
    // Led by another run itself, it stays or leaves with that one.
    if (run.messageRunId !== null) return false
    if (run.messageId !== null && kept.has(messageKey(run.automationName, run.messageId))) {
      return false
    }
    return run.createdAt < (past.byAutomation.get(run.automationName) ?? past.otherwise)
  })
}

/** The runs whose message has left, that others go back to, each once. */
export const runsWhoseMessageLeft = async (
  database: DatabaseService,
  past: ReceivedBefore
): Promise<readonly string[]> => {
  const left = new Set<string>()
  for (const link of LINKS) {
    for (let page = await sourcesAfter(database, link, ''); page.length > 0;) {
      for (const id of await leftBehindAmong(database, page, past)) left.add(id)
      page = await sourcesAfter(database, link, page.at(-1) ?? '')
    }
  }
  return [...left]
}
