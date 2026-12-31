/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Bun's SQL client as a table source opens it: toward the address the outbound
 * socket judge returned, TLS verifying the declared host's name. What one
 * answer may weigh is counted as it arrives (`sql-source-gate.ts`).
 */

import { SQL } from 'bun'
import type { ResolvedSqlConnection } from './sql-source-connection'
import type { ReservedSQL } from 'bun'

/** Every connection is replaced after ten minutes, its host judged again. */
export const POOL_LIFETIME_MS = 10 * 60 * 1000

/**
 * The client's options: the JUDGED address dialled, TLS verifying the DECLARED
 * host's name (never the address), so the client is never handed a name it
 * could resolve again.
 */
export const clientOptionsOf = (connection: ResolvedSqlConnection, address: string) =>
  ({
    adapter: 'postgres',
    hostname: address,
    port: connection.port,
    database: connection.database,
    username: connection.username,
    password: connection.password,
    tls:
      connection.tls === 'disable'
        ? false
        : {
            servername: connection.host,
            rejectUnauthorized: true,
            ...(connection.ca === undefined ? {} : { ca: connection.ca }),
          },
    max: connection.poolMax,
    idleTimeout: connection.idleTimeoutSeconds,
    connectionTimeout: 10,
    maxLifetime: POOL_LIFETIME_MS / 1000,
    prepare: true,
  }) as const

/** Open a client toward the judged address, TLS verifying the declared name. */
export const openClient = (connection: ResolvedSqlConnection, address: string): SQL =>
  new SQL(clientOptionsOf(connection, address))

/** Close a client, letting statements in flight finish for a few seconds. */
export const retire = (client: SQL): void => {
  // A close that fails leaves nothing to undo: the client is gone either way.
  void client.close({ timeout: 5 }).catch(() => undefined)
}

/** A connection reserved by `deadline`, or `'late'`; a late reservation is released when it lands. */
export const reserveBy = (client: SQL, deadline: number): Promise<ReservedSQL | 'late'> => {
  const reserving = client.reserve()
  const late = new Promise<'late'>((resolve) => {
    setTimeout(() => resolve('late'), Math.max(0, deadline - Date.now()))
  })
  return Promise.race([reserving, late]).then((won) => {
    if (won === 'late') {
      void reserving.then((reserved) => reserved.release()).catch(() => undefined)
    }
    return won
  })
}
