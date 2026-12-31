/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { openedPostgresAddress } from '@/infrastructure/database/postgres-address'
import { runClientToolToFile } from '@/infrastructure/process/client-tool'

/** A PostgreSQL database, and the project it is backed up or restored for. */
export interface ProjectDatabase {
  readonly databaseUrl: string
  /** The folder of that project, which no program is started from. */
  readonly project: string
}

/**
 * Dump the database Sovrium opens to a new file at `path`, as plain SQL made by
 * `pg_dump`; answers its size in bytes, or refuses with what `pg_dump` reported.
 */
export const dumpPostgres = async (
  { databaseUrl, project }: ProjectDatabase,
  path: string
): Promise<number> => {
  const { address, password } = openedPostgresAddress(databaseUrl)
  const argv = [
    'pg_dump',
    '--no-owner',
    '--no-privileges',
    '--format=plain',
    `--dbname=${address}`,
  ] as const
  return runClientToolToFile({ argv, project, own: { PGPASSWORD: password } }, path)
}
