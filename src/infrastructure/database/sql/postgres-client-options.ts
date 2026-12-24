/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { parseDatabaseReplicaSettings } from '@/domain/models/process-env/database/database-replica-settings'
import { logWarning } from '@/infrastructure/logging/logger'
import { READER_SETTINGS } from './replica-health'

/**
 * The options every PostgreSQL client the engine opens is built with.
 *
 * `jit = off` is sent as a startup parameter on each connection. PostgreSQL's
 * JIT compiler kicks in on a query whose estimated cost crosses
 * `jit_above_cost`, and the engine's queries — a record page, a lookup view, a
 * catalog probe — are short: compiling them costs more than it saves, and the
 * planner's estimate over a lookup view is high enough to trigger it. One
 * builder, so the pool and every short-lived client agree and a unit test has
 * one place to assert.
 *
 * A connection pooler in front of the server can refuse a startup parameter it
 * does not know: a stock PgBouncer answers « unsupported startup parameter:
 * jit » and refuses the CONNECTION, which would stop the app from starting at
 * all. So the setting is sent only to a database that has been seen to accept
 * it — {@link probePostgresRuntimeSettings}, run first thing when migrations
 * run (every start, and `sovrium migrate`) — and a client built before or
 * without that probe sends none: JIT then stays the server's default, which
 * costs speed, never the start.
 */

/** PostgreSQL runtime settings sent when a connection opens. */
export const POSTGRES_RUNTIME_SETTINGS = { jit: 'off' } as const

/**
 * Seconds a pooled connection may sit idle before the pool closes it itself.
 *
 * A server, a pooler or a network path may end an idle connection on its own
 * schedule (PostgreSQL's `idle_session_timeout`, a proxy's idle cut, a NAT
 * table expiry). The pool does not notice until it hands that connection to
 * the next query, which then fails with « terminating connection due to
 * idle-session timeout » — a request that did nothing wrong answers with an
 * error. Work that runs after a quiet spell is exposed first: the realtime
 * re-check sweep runs every 30 seconds, and against a server that ends idle
 * sessions after 30 seconds its first read met a dead connection and closed a
 * healthy subscription. Retiring idle connections at 20 seconds keeps the pool
 * ahead of any such cut down to that bound, at the cost of reopening a
 * connection after a quiet spell.
 */
export const POSTGRES_POOL_IDLE_TIMEOUT_SECONDS = 20

/** What {@link postgresClientOptions} builds: Bun `SQL`'s own option names. */
export interface PostgresClientOptions {
  readonly url: string
  readonly max?: number
  readonly idleTimeout?: number
  readonly connection?: Readonly<Record<string, string>>
}

/**
 * The settings of the pools that serve requests (the primary's request pool
 * and every read replica's), read from the environment: the idle time after
 * which a connection is closed (`DATABASE_POOL_IDLE_TIMEOUT_SECONDS`, else
 * {@link POSTGRES_POOL_IDLE_TIMEOUT_SECONDS}) and the statement timeout
 * (`DATABASE_STATEMENT_TIMEOUT_MS`, else none). Migrations and backups run on
 * the maintenance slot, which never carries the statement timeout.
 */
export const requestPoolSettings = (
  env: Readonly<Record<string, string | undefined>> = process.env
): { readonly idleTimeoutSeconds: number; readonly statementTimeoutMs?: number } => {
  const parsed = parseDatabaseReplicaSettings(env)
  const settings = parsed.ok ? parsed.settings : undefined
  return {
    idleTimeoutSeconds: settings?.poolIdleTimeoutSeconds ?? POSTGRES_POOL_IDLE_TIMEOUT_SECONDS,
    ...(settings?.statementTimeoutMs === undefined
      ? {}
      : { statementTimeoutMs: settings.statementTimeoutMs }),
  }
}

/** A pool's size and, for a pool that serves requests, its {@link requestPoolSettings}. */
interface PoolOptions {
  readonly max?: number
  readonly idleTimeoutSeconds?: number
  readonly statementTimeoutMs?: number
  /** A read replica's pool: every transaction read-only, under the replica rule's settings. */
  readonly readOnly?: boolean
  /**
   * The connection that holds a `LISTEN`: it runs no statement once
   * subscribed, so the server must not end it for idling
   * ({@link LISTENER_SESSION_SETTINGS}).
   */
  readonly listener?: boolean
}

/**
 * What a `LISTEN` connection opens with beside the runtime settings. It sits
 * idle for as long as it listens (a notice it receives is not a statement), so
 * a server's `idle_session_timeout` would end it once per interval: every
 * notice sent until the driver listens again is lost, and the server stops
 * trusting what it keeps, then forgets it all. Switched off for that session
 * alone; every other connection keeps the server's setting.
 */
export const LISTENER_SESSION_SETTINGS = { idle_session_timeout: '0' } as const

/**
 * The startup parameters a connection opens with, sent only to a database
 * seen to accept them (a pooler may refuse the connection over one it does not
 * know): the runtime settings, the statement timeout of a request pool, and
 * on a replica read-only transactions and the settings the replica rule reads
 * statements under (the primary keeps the server's own), and on a `LISTEN`
 * connection no idle cut.
 */
export const startupParameters = (
  accepted: boolean,
  pool: PoolOptions | undefined
): Readonly<Record<string, string>> | undefined => {
  if (!accepted) return undefined
  const timeout: Readonly<Record<string, string>> =
    pool?.statementTimeoutMs === undefined
      ? {}
      : { statement_timeout: String(pool.statementTimeoutMs) }
  const readOnly: Readonly<Record<string, string>> =
    pool?.readOnly === true ? { default_transaction_read_only: 'on', ...READER_SETTINGS } : {}
  const listener: Readonly<Record<string, string>> =
    pool?.listener === true ? LISTENER_SESSION_SETTINGS : {}
  return { ...POSTGRES_RUNTIME_SETTINGS, ...timeout, ...readOnly, ...listener }
}

/**
 * The database URLs whose server (or pooler) accepted the runtime settings.
 * Process-wide by design: every client of the process reads the one answer.
 */
const acceptingUrls = new Set<string>()

/** The database URLs that refused them — probed once, and said once. */
const refusingUrls = new Set<string>()

/** Whether a probe has seen `url` accept the runtime settings. */
export const acceptsRuntimeSettings = (url: string): boolean => acceptingUrls.has(url)

/** Whether a probe has seen `url` answer and refuse them (a pooler such as PgBouncer). */
export const refusesRuntimeSettings = (url: string): boolean => refusingUrls.has(url)

/** Whether the statement-timeout warning was printed: once per process. */
const warned = { statementTimeout: false }

/**
 * A database that refuses startup parameters cannot be sent the statement
 * timeout either: said once, naming the variable and where to set it instead.
 */
const warnStatementTimeoutNotSent = (): void => {
  if (warned.statementTimeout || requestPoolSettings().statementTimeoutMs === undefined) return
  warned.statementTimeout = true
  logWarning(
    '[database] DATABASE_STATEMENT_TIMEOUT_MS is not sent: the connection refuses startup parameters (a pooler?). Set statement_timeout on the pooler or on the database role instead.'
  )
}

/**
 * The options for a PostgreSQL client on `url`: for a pool (a size is given),
 * that size and its idle retirement (the one given, else the default above);
 * the runtime settings above once `url` has been seen to accept them; and a
 * statement timeout when one is given (request pools only).
 */
export const postgresClientOptions = (
  url: string,
  pool?: Readonly<PoolOptions>
): PostgresClientOptions => {
  const connection = startupParameters(acceptsRuntimeSettings(url), pool)
  return {
    url,
    ...(pool?.max === undefined
      ? {}
      : {
          max: pool.max,
          idleTimeout: pool.idleTimeoutSeconds ?? POSTGRES_POOL_IDLE_TIMEOUT_SECONDS,
        }),
    ...(connection === undefined ? {} : { connection }),
  }
}

/** A refusal of the startup parameter itself, as opposed to a database that is down. */
export const isStartupParameterRefusal = (error: unknown): boolean =>
  /unsupported startup parameter|unrecognized configuration parameter/i.test(String(error))

/**
 * Open one connection WITH the runtime settings and remember whether it was
 * accepted. Never rejects: a refusal (a pooler) leaves the settings off and
 * says so; any other failure leaves them off quietly, and the caller's own
 * first query reports it.
 *
 * @total
 */
export const probePostgresRuntimeSettings = async (
  url: string,
  /** How long the connection may take to open, in seconds; the driver's default when absent. */
  connectionTimeoutSeconds?: number
): Promise<boolean> => {
  if (acceptingUrls.has(url)) return true
  if (refusingUrls.has(url)) return false
  const client = new SQL({
    url,
    max: 1,
    connection: POSTGRES_RUNTIME_SETTINGS,
    ...(connectionTimeoutSeconds === undefined
      ? {}
      : { connectionTimeout: connectionTimeoutSeconds }),
  })
  const accepted = await client.unsafe('SELECT 1').then(
    () => true,
    (error: unknown) => {
      if (isStartupParameterRefusal(error)) {
        refusingUrls.add(url)
        logWarning(
          '[database] the connection refuses runtime settings (a pooler such as PgBouncer?) — JIT compilation is left to the server',
          { reason: String(error) }
        )
        warnStatementTimeoutNotSent()
      }
      return false
    }
  )
  await client.close().catch(() => undefined)
  if (accepted) {
    acceptingUrls.add(url)
  }
  return accepted
}
