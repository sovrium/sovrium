/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Probe rows for removals on `connections[]` and their `props`. */

import { topLevelKey, type Json, type ProbeEntry } from './shapes'

/** One OAuth2 connection, with `extra` merged into its `props`. */
const oauth2Connection = (extra: Json): Json => ({
  connections: [
    {
      name: 'google',
      type: 'oauth2',
      props: {
        clientId: 'google-client-id',
        clientSecret: 'google-client-secret',
        ...extra,
      },
    },
  ],
})

/** One outside PostgreSQL or MySQL connection, with `extra` merged into its `props`. */
const sqlSourceConnection = (type: 'postgres' | 'mysql', extra: Json): Json => ({
  env: [{ key: 'OPS_DB_PASSWORD', secret: true }],
  connections: [
    {
      name: 'ops-db',
      type,
      props: {
        host: 'db.operations.example',
        database: 'operations',
        username: 'reader',
        password: '$env.OPS_DB_PASSWORD',
        ...extra,
      },
    },
  ],
})

export const CONNECTIONS_PROBES: readonly ProbeEntry[] = [
  [
    '`connections[].props._test` (`seedExpired`, `seedExpiredFor`)',
    [
      topLevelKey(oauth2Connection({}), oauth2Connection({ _test: { seedExpired: true } })),
      topLevelKey(
        oauth2Connection({}),
        oauth2Connection({ _test: { seedExpiredFor: ['alice@example.com'] } })
      ),
    ],
  ],
  [
    '`connections[].props.pool` (`max`, `idleTimeoutSeconds`) on a `postgres` or `mysql` connection',
    [
      topLevelKey(
        sqlSourceConnection('postgres', {}),
        sqlSourceConnection('postgres', { pool: { max: 5 } })
      ),
      topLevelKey(
        sqlSourceConnection('mysql', {}),
        sqlSourceConnection('mysql', { pool: { idleTimeoutSeconds: 30 } })
      ),
    ],
  ],
  [
    '`connections[].props.statementTimeoutMs` on a `postgres` or `mysql` connection',
    [
      topLevelKey(
        sqlSourceConnection('postgres', {}),
        sqlSourceConnection('postgres', { statementTimeoutMs: 5000 })
      ),
      topLevelKey(
        sqlSourceConnection('mysql', {}),
        sqlSourceConnection('mysql', { statementTimeoutMs: 20_000 })
      ),
    ],
  ],
]
