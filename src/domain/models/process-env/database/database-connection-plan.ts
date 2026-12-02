/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How one instance spends its PostgreSQL connection budget.
 *
 * `DATABASE_POOL_MAX` is the instance's TOTAL: at no instant does one process
 * hold more PostgreSQL connections than that number. It is split four ways:
 *
 * - `listeners` — one `LISTEN` connection for each AI listener the app uses
 *   (the compute listener, the knowledge listener), held for the life of the
 *   server;
 * - `writeListener` — 0 or 1: the server's connection that hears what other
 *   processes write (`sovrium seed`, `sovrium import --apply`), opened only
 *   when the budget leaves the request pool a connection beside it (from
 *   {@link writeListenerMinimum}); a command opens none;
 * - `maintenance` — ONE connection for every short-lived client (migrations,
 *   their pre-flight, schema initialisation, the dry run, the command-search
 *   index, the runtime-settings probe), which run one after another;
 * - `requestPool` — everything left, the pool that serves requests.
 *
 * With read replicas (`replicas` above zero), the primary keeps half of the
 * budget, rounded up (never less than its own minimum, nor so much that a
 * replica is left too few), and the replicas share the rest equally, at least
 * {@link REPLICA_MINIMUM} connections each (each replica pool keeps one of its
 * connections for its health checks, so a check never queues behind the reads
 * it judges): `replicaPool` is the size of EACH replica's pool. The total
 * never grows past `DATABASE_POOL_MAX`.
 *
 * Bun's driver opens every connection of a pool on its first query, so a
 * pool's size is its footprint from the first read: the split has to hold from
 * the start, not merely under load.
 */
export interface DatabaseConnectionPlan {
  readonly requestPool: number
  readonly maintenance: 1
  readonly listeners: number
  /** The connection that hears other processes' writes: 1 when the budget has room for it. */
  readonly writeListener: 0 | 1
  /** The pool of each read replica; 0 without replicas. */
  readonly replicaPool: number
}

/** A budget too small for this app: what it was, and the smallest it accepts. */
export interface DatabaseConnectionRefusal {
  readonly poolMax: number
  readonly minimum: number
  readonly listeners: number
  readonly replicas: number
}

/** The fewest connections a replica's pool holds: one for its health checks, one for reads. */
const REPLICA_MINIMUM = 2

/** The primary's share of `poolMax` beside `replicas` read replicas (see the plan above). */
const primaryShareOf = (poolMax: number, primaryMinimum: number, replicas: number): number =>
  replicas === 0
    ? poolMax
    : Math.max(
        primaryMinimum,
        Math.min(Math.ceil(poolMax / 2), poolMax - REPLICA_MINIMUM * replicas)
      )

/**
 * The smallest budget that holds the write listener beside one request
 * connection: `3 + listeners + 2 × replicas`.
 */
export const writeListenerMinimum = (listeners: number, replicas: number): number =>
  3 + Math.max(0, Math.floor(listeners)) + REPLICA_MINIMUM * Math.max(0, Math.floor(replicas))

/**
 * Split `poolMax` connections between the request pool, the maintenance slot,
 * the `listeners` `LISTEN` connections, the write listener (when `writeListener`
 * asks for it and the budget reaches {@link writeListenerMinimum}) and the
 * `replicas` read replicas' pools — or refuse when `poolMax` cannot give the
 * request pool one connection and each replica two (the minimum is
 * `2 + listeners + 2 × replicas`: the write listener never raises it).
 */
export const planDatabaseConnections = (input: {
  readonly poolMax: number
  readonly listeners: number
  readonly replicas?: number
  /** Whether this process wants the write listener (a server does; a command does not). */
  readonly writeListener?: boolean
}):
  | { readonly ok: true; readonly plan: DatabaseConnectionPlan }
  | { readonly ok: false; readonly refusal: DatabaseConnectionRefusal } => {
  const listeners = Math.max(0, Math.floor(input.listeners))
  const replicas = Math.max(0, Math.floor(input.replicas ?? 0))
  // A fractional value counts its whole connections only: the driver cannot
  // build a pool of 2.5 connections (it fails on the first query).
  const poolMax = Math.floor(input.poolMax)
  const primaryMinimum = 2 + listeners
  const minimum = primaryMinimum + REPLICA_MINIMUM * replicas
  if (poolMax < minimum) {
    return { ok: false, refusal: { poolMax: input.poolMax, minimum, listeners, replicas } }
  }
  const writeListener =
    input.writeListener === true && poolMax >= writeListenerMinimum(listeners, replicas) ? 1 : 0
  const primaryShare = primaryShareOf(poolMax, primaryMinimum + writeListener, replicas)
  return {
    ok: true,
    plan: {
      requestPool: primaryShare - 1 - listeners - writeListener,
      maintenance: 1,
      listeners,
      writeListener,
      replicaPool: replicas === 0 ? 0 : Math.floor((poolMax - primaryShare) / replicas),
    },
  }
}

/** The sentence a boot refused for a budget too small is stopped with. */
export const describeDatabaseConnectionRefusal = (refusal: DatabaseConnectionRefusal): string => {
  const { listeners, replicas } = refusal
  const parts = [
    '1 to serve requests',
    '1 for migrations and maintenance',
    ...(listeners === 0
      ? []
      : [`${String(listeners)} for the AI listener${listeners === 1 ? '' : 's'} it declares`]),
    ...(replicas === 0
      ? []
      : [
          `${String(REPLICA_MINIMUM)} for each of its ${String(replicas)} read replica${replicas === 1 ? '' : 's'}`,
        ]),
  ]
  const listed =
    parts.length === 2
      ? parts.join(', ')
      : `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1) ?? ''}`
  return (
    `DATABASE_POOL_MAX=${String(refusal.poolMax)} is too small for this app: it needs at least ` +
    `${String(refusal.minimum)} PostgreSQL connections — ${listed}. ` +
    `Set DATABASE_POOL_MAX to ${String(refusal.minimum)} or more.`
  )
}

/**
 * The warning a server prints once when its budget leaves no room for the
 * write listener: it starts without it, and reads every answer from the database.
 */
export const describeWriteListenerOmission = (poolMax: number, minimum: number): string =>
  `DATABASE_POOL_MAX=${String(poolMax)} leaves no connection to hear what other processes ` +
  `write: this server reads every answer from the database. Set DATABASE_POOL_MAX to ` +
  `${String(minimum)} or more to open it.`

/**
 * A driver message with every URL in it left out, and every `password=` value
 * of a key/value connection string: either may carry a password, and no log
 * line may.
 */
const withoutUrls = (message: string): string =>
  message
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S*/gi, '<url>')
    .replace(/\b(password|pass|pwd)\s*=\s*('[^']*'|"[^"]*"|\S+)/gi, '$1=<hidden>')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * The warning a server prints once when its write listener could not open:
 * `reason` is the driver's message, with any URL left out.
 */
export const describeWriteListenerUnavailable = (reason: string): string =>
  `The connection that hears what other processes write could not open ` +
  `(${withoutUrls(reason) || 'no reason given'}): this server reads every answer from ` +
  `the database until it does.`
