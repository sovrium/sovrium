/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * No approval request keeps what a person whose account was erased asked an
 * agent, nor her address among its approvers, whenever the erasure was.
 *
 * An erasure does both as it passes (`account-purge-held-calls.ts`). This pass
 * holds the same rule afterwards, for an erasure an earlier release did and for a
 * request raised as one ended. It runs with the pass over the run history
 * (`automation-run-erasure-sweep.ts`): after the server starts, then every day.
 *
 * - A decided call asked in a chat or through the execute endpoint, by nobody the
 *   request can still name and not by a visitor, loses its call, its message and
 *   its outcome (`unasked-call-service.ts` judges the ones that wait the same way).
 * - An approver's address pinned to an account that no longer exists becomes the
 *   words that name nobody. An address pinned to none is left: nothing says whose
 *   it was.
 *
 * It walks the requests by their primary key, a page at a time, reading whether a
 * request holds a call and never the call, and looks each pinned account up by its
 * own. It writes only the rows that change, by primary key, in short transactions,
 * the event loop free between two pages. When no account at all is found, none can
 * be told erased and nothing is changed.
 */

import { sql } from 'drizzle-orm'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { isAskedByPerson } from '@/domain/models/app/agents/unasked-call-service'
import { toApproverAccounts } from '@/domain/models/app/automations/actions/approval/approver-validation'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { logError, logInfo } from '@/infrastructure/logging/logger'
import { rewriteApprovers } from './account-purge-held-calls'
import { originOf } from './agent-approval-origin'
import { inShortTransactions, yieldToEventLoop } from './short-transactions'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { DatabaseService } from './drizzle/layer'

/** How many requests one read answers. */
const PAGE = 500

/** What the pass reads of one request. */
interface RequestRow {
  readonly id: string
  /** A decided call with no asker and no run, which still holds something. */
  readonly isCallOfNobody: boolean
  readonly origin: unknown
  readonly approvers: unknown
}

const jsonOf = (text: unknown): unknown =>
  typeof text === 'string' ? parseJsonText(text) : undefined

/** The next page of requests after `after`, by the primary key. */
const pageAfter = async (
  { client, dialect }: DatabaseService,
  after: string
): Promise<readonly RequestRow[]> => {
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT id, CAST(origin AS TEXT) AS origin, CAST(approvers AS TEXT) AS approvers,
               CASE WHEN agent_name IS NOT NULL AND agent_run_id IS NULL AND requested_by_id IS NULL
                     AND status <> 'pending'
                     AND (action_payload IS NOT NULL OR message IS NOT NULL OR execution IS NOT NULL)
                    THEN 1 ELSE 0 END AS call_of_nobody
        FROM ${dialect.sql.systemTableRef('automation_approval_requests')}
        WHERE id > ${after} ORDER BY id LIMIT ${PAGE}`
  )
  return rows.map((row) => ({
    id: String(row['id']),
    isCallOfNobody: Number(row['call_of_nobody']) === 1,
    origin: jsonOf(row['origin']),
    approvers: jsonOf(row['approvers']),
  }))
}

/** Whether a call nobody can be named for was asked by a person, and not by a visitor. */
const isOfErasedAsker = (row: RequestRow): boolean => {
  if (!row.isCallOfNobody) return false
  const origin = originOf({ origin: row.origin, agentRunId: null, message: null })
  return origin !== undefined && isAskedByPerson(origin) && origin.visitor !== true
}

/** Those of `accounts` that no longer exist, looked up by the accounts' primary key. */
const goneAmong = async (
  { client, dialect }: DatabaseService,
  accounts: readonly string[]
): Promise<ReadonlySet<string>> => {
  const found = await inTurn(chunksOf(accounts), (chunk) =>
    executeRawOn(
      dialect.kind,
      client,
      sql`SELECT id FROM ${dialect.sql.authTableRef('user')} WHERE id IN (${inList(chunk)})`
    )
  )
  const held = new Set(found.flat().map((row) => String(row['id'])))
  return new Set(accounts.filter((account) => !held.has(account)))
}

/** The accounts a request pinned its approvers to. */
const pinnedBy = (row: RequestRow): readonly string[] =>
  Object.values(toApproverAccounts(row.approvers) ?? {})

/** Hold the rule over one page; answers how many requests changed. */
const holdOverPage = async (
  database: DatabaseService,
  page: readonly RequestRow[]
): Promise<number> => {
  const emptied = page.filter(isOfErasedAsker).map((row) => row.id)
  await inShortTransactions(database, emptied, async ({ tx, dialect }, ids) => {
    await executeRawOn(
      dialect.kind,
      tx,
      sql`UPDATE ${dialect.sql.systemTableRef('automation_approval_requests')} SET action_payload = NULL, message = NULL, execution = NULL
          WHERE id IN (${inList(ids)}) AND requested_by_id IS NULL`
    )
  })
  const gone = await goneAmong(database, [...new Set(page.flatMap(pinnedBy))])
  const naming = page.filter((row) => pinnedBy(row).some((account) => gone.has(account)))
  let rewritten = 0
  await inShortTransactions(
    database,
    naming.map((row) => row.id),
    async (on, ids) => {
      rewritten += await rewriteApprovers(
        on,
        sql`id IN (${inList(ids)})`,
        (_address, account) => account !== undefined && gone.has(account)
      )
    }
  )
  return emptied.length + rewritten
}

/** Whether the accounts can vouch for who is gone: at least one is there. */
const holdsAnAccount = async ({ client, dialect }: DatabaseService): Promise<boolean> =>
  (
    await executeRawOn(
      dialect.kind,
      client,
      sql`SELECT id FROM ${dialect.sql.authTableRef('user')} LIMIT 1`
    )
  ).length > 0

/**
 * One pass over the approval requests (see the module header). Never rejects: a
 * failure is logged with its cause, and the next pass starts again.
 */
export const holdErasuresOverRequests = async (database: DatabaseService): Promise<void> => {
  try {
    if (!(await holdsAnAccount(database))) return
    let changed = 0
    for (let page = await pageAfter(database, ''); page.length > 0;) {
      changed += await holdOverPage(database, page)
      await yieldToEventLoop()
      page = page.length < PAGE ? [] : await pageAfter(database, page.at(-1)?.id ?? '')
    }
    if (changed === 0) return
    logInfo(
      `[approval-request-erasures] Took what erased people left out of ${String(changed)} approval request(s)`
    )
  } catch (error) {
    logError(
      '[approval-request-erasures] the approval requests were not all read; the next pass tries again',
      error
    )
  }
}
