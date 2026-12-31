/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Emptying the runs the run index names, a page at a time, in short
 * transactions: what an erasure and the run sweep share, whatever the entry
 * names (`run-named-people-service.ts`).
 */

import { sql, type SQL } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { emptyRuns, settledRunsNaming } from './account-purge-run-people'
import { inShortTransactions } from './short-transactions'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { DatabaseService } from './drizzle/layer'

/** How many distinct keys of the run index one read answers. */
const KEYS_PAGE = 1000

/** The next page of distinct keys the run index holds under `name`, after the key `after`. */
export const indexedKeys = async (
  { client, dialect }: DatabaseService,
  name: string,
  after: string
): Promise<readonly string[]> =>
  (
    await executeRawOn(
      dialect.kind,
      client,
      sql`SELECT DISTINCT record_id FROM ${dialect.sql.systemTableRef('automation_run_refs')}
          WHERE table_name = ${name} AND record_id > ${after} ORDER BY record_id LIMIT ${KEYS_PAGE}`
    )
  ).map((row) => String(row['record_id']))

/** Run `each` over the ids `search` answers, a page after the other; answers how many there were. */
export const overPages = async (
  search: (after: string) => Promise<readonly string[]>,
  each: (page: readonly string[]) => Promise<void>
): Promise<number> => {
  let total = 0
  for (let page = await search(''); page.length > 0; page = await search(page.at(-1) ?? '')) {
    await each(page)
    total += page.length
  }
  return total
}

/** Empty every settled run whose index holds such a `key` under `name`; answers how many were. */
export const emptyRunsWhose = async (
  database: DatabaseService,
  name: string,
  key: (held: SQL) => SQL
): Promise<number> => {
  let emptied = 0
  await overPages(
    (after) => settledRunsNaming(database, { name, key, holding: true }, after),
    (runIds) =>
      inShortTransactions(database, runIds, async (on, slice) => {
        emptied += await emptyRuns(on, slice)
      })
  )
  return emptied
}

/** Empty every settled run whose index holds one of `keys` under `name`; answers how many were. */
export const emptyRunsHolding = async (
  database: DatabaseService,
  name: string,
  keys: readonly string[]
): Promise<number> => {
  const emptied = await inTurn(chunksOf(keys), (chunk) =>
    emptyRunsWhose(database, name, (held) => sql`${held} IN (${inList(chunk)})`)
  )
  return emptied.reduce((total, some) => total + some, 0)
}
