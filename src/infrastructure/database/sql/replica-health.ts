/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { collectCauseChain, readSqlState } from '@/domain/errors/driver-failure'

/**
 * How a read replica is judged (`replica-pool.ts`): whether it may answer
 * reads, from what it reports of itself, and what a read it failed does.
 */

/**
 * What a replica reports of itself: whether it is a standby, the WAL it has
 * received and replayed, whether its WAL receiver streams, the age of its last
 * replayed transaction, and the settings its connection reads statements
 * under ({@link READER_SETTINGS}). A database not in recovery reports nulls.
 */
export const HEALTH_STATEMENT = `SELECT pg_is_in_recovery() AS in_recovery,
  CASE WHEN pg_is_in_recovery() THEN pg_last_wal_receive_lsn()::text END AS receive_lsn,
  CASE WHEN pg_is_in_recovery() THEN pg_last_wal_replay_lsn()::text END AS replay_lsn,
  EXISTS (SELECT 1 FROM pg_stat_wal_receiver WHERE status = 'streaming') AS receiver_streaming,
  CASE WHEN pg_is_in_recovery() THEN EXTRACT(EPOCH FROM (now() - pg_last_xact_replay_timestamp()))::float8 END AS seconds_since_replay,
  current_setting('search_path') AS search_path,
  current_setting('standard_conforming_strings') AS standard_conforming_strings`

/**
 * The settings the replica rule reads a statement under (`access-statement.ts`):
 * a name without a schema is a table of the app, in `public`, and a backslash
 * in a string is a character. Each replica connection asks for them where the
 * replica accepts startup parameters; a replica whose connections hold
 * anything else is left out, whatever sent them there (a pooler that refuses
 * startup parameters, a role or a database with its own setting).
 */
export const READER_SETTINGS = {
  search_path: 'public',
  standard_conforming_strings: 'on',
} as const

/** A setting of {@link READER_SETTINGS}, named. */
export type ReaderSetting = keyof typeof READER_SETTINGS

/** The first setting the health statement's `row` reports otherwise than {@link READER_SETTINGS}, if any. */
export const unreadSetting = (row: Readonly<Record<string, unknown>>): ReaderSetting | undefined =>
  (Object.keys(READER_SETTINGS) as readonly ReaderSetting[]).find(
    (name) => row[name] !== READER_SETTINGS[name]
  )

/**
 * What a replica's health check found: current, too far behind (or reporting
 * nothing), or holding a setting the replica rule does not read statements
 * under, named.
 */
export type HealthAnswer = 'current' | 'behind' | ReaderSetting

/** Whether a replica reporting `lag` seconds (`null`: none reported) may answer reads. */
export const replicaWithinLag = (lag: number | null | undefined, maxLagSeconds: number): boolean =>
  lag === null || lag === undefined || !Number.isFinite(lag) || lag <= maxLagSeconds

/** A replica's report, as {@link HEALTH_STATEMENT} reads it. */
export interface ReplicaProbeRow {
  readonly inRecovery: boolean
  readonly receiveLsn: string | null
  readonly replayLsn: string | null
  readonly receiverStreaming: boolean
  readonly secondsSinceReplay: number | null
}

/** A WAL position (`X/Y`, two hexadecimal halves) as one number, or `undefined`. */
const lsnOf = (lsn: string | null): bigint | undefined => {
  const match = lsn === null ? null : /^([\dA-F]+)\/([\dA-F]+)$/i.exec(lsn)
  return match === null ? undefined : (BigInt(`0x${match[1]}`) << 32n) + BigInt(`0x${match[2]}`)
}

/**
 * Whether a replica may answer reads. A database not in recovery (a logical
 * subscriber, a primary of its own) is current. A standby is current when it
 * has replayed all the WAL it received and its receiver is streaming, however
 * long ago its last transaction was (a quiet primary sends none); otherwise its
 * lag is the age of its last replayed transaction, and a standby reporting
 * neither is left out.
 */
export const replicaHealthOf = (row: ReplicaProbeRow, maxLagSeconds: number): boolean => {
  if (!row.inRecovery) return true
  const received = lsnOf(row.receiveLsn)
  const replayed = lsnOf(row.replayLsn)
  const caughtUp =
    row.receiverStreaming &&
    received !== undefined &&
    replayed !== undefined &&
    replayed >= received
  if (caughtUp) return true
  return row.secondsSinceReplay !== null && replicaWithinLag(row.secondsSinceReplay, maxLagSeconds)
}

/** What a read a replica failed does: answered by the primary, with or without the replica. */
export type ReplicaFailureAction = 'fall-back-and-leave-out' | 'fall-back' | 'raise'

/** Failures of the replica itself: it cannot be reached, is going away, or lacks the schema yet. */
const REPLICA_OWN_SQLSTATES: ReadonlySet<string> = new Set([
  '57P01', // admin shutdown
  '57P02', // crash shutdown
  '57P03', // cannot connect now
  '3D000', // the database does not exist
  '42P01', // an unknown table
  '42703', // an unknown column
  '42883', // an unknown function
])

/** Refusals of this one read that the primary answers, the replica staying in rotation. */
const ONE_READ_SQLSTATES: ReadonlySet<string> = new Set([
  '25006', // a statement that is not read-only
  '40001', // cancelled for a conflict with recovery
  '57P05', // its connection was ended for idling before the read ran
])

/** Connection failures named by the driver or the system, not by the server. */
const CONNECTION_CODE =
  /^(ERR_POSTGRES_(CONNECTION_\w+|IDLE_TIMEOUT|LIFETIME_TIMEOUT|TLS_\w+|AUTHENTICATION_\w+|SASL_\w+|UNSUPPORTED_AUTHENTICATION_METHOD|UNKNOWN_AUTHENTICATION_METHOD)|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|ECONNABORTED)$/

/** Every code a failure carries along its cause chain: SQLSTATEs and driver codes alike. */
const codesOf = (cause: unknown): readonly string[] =>
  collectCauseChain(cause).flatMap((node) =>
    [readSqlState(node), node.code].filter((code): code is string => typeof code === 'string')
  )

/** A connection ended from outside: the server's `idle_session_timeout` (`57P05`), a proxy or a NAT cutting it. */
const ENDED_SESSION_SQLSTATES: ReadonlySet<string> = new Set(['57P01', '57P05'])

/**
 * Whether `cause` is the loss of the connection a statement was sent on (a
 * connection failure, closed, reset or ended from outside), rather than an
 * answer of the database: the same statement may then be sent again on
 * another connection.
 */
export const isConnectionFailure = (cause: unknown): boolean =>
  codesOf(cause).some(
    (code) =>
      code.startsWith('08') || ENDED_SESSION_SQLSTATES.has(code) || CONNECTION_CODE.test(code)
  )

/**
 * What a read the replica failed does. The replica's own failures (a
 * connection that cannot open or was lost, a server shutting down, a schema it
 * does not hold yet) send the read to the primary and leave the replica out
 * until a probe finds it answering. A refusal as not read-only, a
 * cancellation for a conflict with recovery, or a connection the replica ended
 * for idling (`idle_session_timeout`, the read never ran) sends that one read
 * to the primary. Every other error is the caller's answer, as the primary would have
 * given it.
 */
export const replicaFailureAction = (cause: unknown): ReplicaFailureAction => {
  const codes = codesOf(cause)
  const replicaOwn = codes.some(
    (code) => code.startsWith('08') || REPLICA_OWN_SQLSTATES.has(code) || CONNECTION_CODE.test(code)
  )
  if (replicaOwn) return 'fall-back-and-leave-out'
  return codes.some((code) => ONE_READ_SQLSTATES.has(code)) ? 'fall-back' : 'raise'
}
