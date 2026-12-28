/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A PostgreSQL dump under replay by `psql`, and what the database kept of it.
 *
 * The replay is one transaction that names itself first (`dumpReplay`), so when
 * it does not succeed the database is asked how that transaction ended: a
 * message of `psql` says why it stopped, never what was kept.
 */

import {
  openedPostgresAddress,
  withoutOpenedPassword,
} from '@/infrastructure/database/postgres-address'
import { dumpReplay } from '@/infrastructure/database/postgres-dump-replay'
import { withShortLivedPostgres } from '@/infrastructure/filesystem/install-store-clients'
import { runClientTool } from '@/infrastructure/process/client-tool'
import type { PostgresReplayEnd } from '@/application/ports/services/backup-workspace'
import type { ProjectDatabase } from '@/infrastructure/database/postgres-dump'

/** The line the replay's first statement prints: the number of its transaction. */
const TRANSACTION = /sovrium-replay (\d+)/

/**
 * What `psql` prints when a statement of the dump ends the transaction. What
 * follows such a statement is kept as it comes, whatever became of the first part.
 * Looked for anywhere in what it printed: the dump may print too, on the same line.
 */
const ENDED_BY_THE_DUMP = /COMMIT|ROLLBACK|PREPARE TRANSACTION/

/**
 * Whether the database says that transaction `id` was undone. The lock it holds
 * is taken first: a server may still be ending the transaction of a `psql` that
 * is gone. No answer in time is no.
 */
const isUndone = (databaseUrl: string, id: string, lock: string): Promise<boolean> =>
  withShortLivedPostgres(
    databaseUrl,
    (sql) =>
      sql.begin(async (tx) => {
        await tx`SET LOCAL lock_timeout = '10s'`
        await tx`SELECT pg_advisory_xact_lock(${lock}::text::bigint)`
        const rows: readonly { readonly status: string | null }[] =
          await tx`SELECT txid_status(${id}::text::bigint) AS status`
        return rows[0]?.status === 'aborted'
      }),
    { connectionTimeout: 10 }
  ).catch(() => false)

/**
 * Whether nothing of a replay that did not succeed was kept, from what `psql`
 * printed and what the database answers. In doubt, no. `isUndoneIn` stands in for
 * the database in a test.
 */
export const isLeftAsItWas = async (
  databaseUrl: string,
  output: string,
  lock: string,
  isUndoneIn: typeof isUndone = isUndone
): Promise<boolean> => {
  const id = TRANSACTION.exec(output)?.[1]
  // It is printed before the first line of the dump is read, so silence means none was.
  if (id === undefined) return output.trim() === ''
  return !ENDED_BY_THE_DUMP.test(output) && (await isUndoneIn(databaseUrl, id, lock))
}

/** A replay under way: how it ends, never a rejection, and how to end it early. */
export interface RunningReplay {
  readonly ended: Promise<PostgresReplayEnd>
  readonly stop: () => void
}

/** Start replaying `dump`; with `replace`, the app's own objects are dropped first. */
export const startReplay = (
  { databaseUrl, project }: ProjectDatabase,
  dump: Uint8Array,
  replace: boolean
): RunningReplay => {
  const stopping = new AbortController()
  const run = async (): Promise<PostgresReplayEnd> => {
    const { address, password } = openedPostgresAddress(databaseUrl)
    const { argv, script, lock } = dumpReplay(address, dump, replace)
    const call = { argv, project, own: { PGPASSWORD: password } }
    const end = await runClientTool(call, script, stopping.signal)
    if (end.failure === undefined) return { kind: 'replayed' }
    return {
      kind: 'stopped',
      cause: new Error(withoutOpenedPassword(databaseUrl, end.failure)),
      leftAsItWas: await isLeftAsItWas(databaseUrl, end.output, lock),
    }
  }
  return {
    ended: run().catch(
      (cause: unknown) => ({ kind: 'stopped', cause, leftAsItWas: false }) as const
    ),
    stop: () => stopping.abort(),
  }
}
