/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A `postgres` or `mysql` connection as a pool opens it: its `$env.NAME`
 * values read from the server's environment, its defaults filled in, and the
 * refusals that stop the start before any socket is opened.
 */

import {
  DEFAULT_SQL_STATEMENT_TIMEOUT_MS,
  MAX_SQL_STATEMENT_TIMEOUT_MS,
  type PostgresProps,
} from '@/domain/models/app/connections/sql-source'
import { isReservedVariable } from '@/domain/models/app/env-reserved-variables'
import { parseSqlSourceStatementTimeoutMs } from '@/domain/models/process-env/sql-source-statement-timeout'
import { isListedSocketHost } from '@/infrastructure/egress/socket-address'

/** A declared SQL connection, every value resolved. Never logged, never answered. */
export interface ResolvedSqlConnection {
  readonly name: string
  readonly kind: 'postgres' | 'mysql'
  readonly host: string
  readonly port: number
  readonly database: string
  readonly username: string
  readonly password: string
  readonly tls: 'verify-full' | 'disable'
  readonly ca: string | undefined
  readonly poolMax: number
  readonly idleTimeoutSeconds: number
  /** The operator's `SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS`, else the default: never the connection's. */
  readonly statementBoundMs: number
}

/** A `postgres` or `mysql` connection as the config declares it. */
export interface DeclaredSqlConnection {
  readonly name: string
  readonly type: 'postgres' | 'mysql'
  readonly props: PostgresProps
}

/** Whether a declared connection is one a table source reads. */
export const isSqlSourceConnection = (connection: {
  readonly type: string
}): connection is DeclaredSqlConnection =>
  connection.type === 'postgres' || connection.type === 'mysql'

const ENV_REFERENCE = /^\$env\.([A-Z][A-Z0-9_]*)$/

/**
 * A prop's value: the variable it names, or the literal it is. A variable the
 * server keeps for itself reads as unset, as it does in every other connection.
 */
const resolved = (written: string, env: Readonly<Record<string, string | undefined>>): string => {
  const variable = ENV_REFERENCE.exec(written)?.[1]
  if (variable === undefined) return written
  return isReservedVariable(variable) ? '' : (env[variable] ?? '')
}

/** The connection with its variables read and its defaults applied. */
export const resolveSqlConnection = (
  connection: DeclaredSqlConnection,
  env: Readonly<Record<string, string | undefined>>
): ResolvedSqlConnection => {
  const { props } = connection
  return {
    name: connection.name,
    kind: connection.type,
    host: resolved(props.host, env),
    port: props.port ?? (connection.type === 'postgres' ? 5432 : 3306),
    database: resolved(props.database, env),
    username: resolved(props.username, env),
    password: resolved(props.password, env),
    ...tlsOf(props, env),
    ...limitsOf(env),
  }
}

/** The connection's encryption: `verify-full` unless disabled, and its authority when given. */
const tlsOf = (
  props: PostgresProps,
  env: Readonly<Record<string, string | undefined>>
): Pick<ResolvedSqlConnection, 'tls' | 'ca'> => {
  const ca = props.tls?.ca === undefined ? '' : resolved(props.tls.ca, env)
  return { tls: props.tls?.mode ?? 'verify-full', ca: ca === '' ? undefined : ca }
}

/** The most connections the engine keeps open to one outside database. */
export const SQL_SOURCE_POOL_SIZE = 5

/** Seconds an unused connection to an outside database stays open before it is closed. */
export const SQL_SOURCE_IDLE_TIMEOUT_SECONDS = 30

/**
 * The pool's limits and the statement bound, all the engine's own: the bound
 * is the operator's `SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS`, else the
 * default. A connection never sets its own.
 */
const limitsOf = (
  env: Readonly<Record<string, string | undefined>>
): Pick<ResolvedSqlConnection, 'poolMax' | 'idleTimeoutSeconds' | 'statementBoundMs'> => ({
  poolMax: SQL_SOURCE_POOL_SIZE,
  idleTimeoutSeconds: SQL_SOURCE_IDLE_TIMEOUT_SECONDS,
  statementBoundMs: parseSqlSourceStatementTimeoutMs(env, {
    fallback: DEFAULT_SQL_STATEMENT_TIMEOUT_MS,
    max: MAX_SQL_STATEMENT_TIMEOUT_MS,
  }),
})

/**
 * Why the start stops for this connection before any socket is opened, or
 * `undefined`: clear text toward a host the operator has not listed, and a
 * kind this version does not read yet.
 */
export const connectionStartRefusal = (connection: ResolvedSqlConnection): string | undefined => {
  if (connection.kind === 'mysql') {
    return `Connection '${connection.name}' is a mysql connection: this version reads outside tables from PostgreSQL only.`
  }
  if (connection.tls === 'disable' && !isListedSocketHost(connection.host, connection.port)) {
    return `Connection '${connection.name}' disables TLS toward ${connection.host}, which is not listed in SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: the database password would cross the network in clear text.`
  }
  return undefined
}
