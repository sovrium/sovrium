/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  HEALTH_STATEMENT,
  isConnectionFailure,
  replicaHealthOf,
  unreadSetting,
  type HealthAnswer,
} from './replica-health'

/**
 * Whether a read replica still answers, asked on a connection its pool keeps
 * for that (`replica-pool.ts`): what a probe reads, and what a read with no
 * answer by its deadline asks before it gives the replica up.
 */

/** How often a replica's health is re-read, at most, and checked again while a slow read waits. */
export const PROBE_INTERVAL_MS = 5000

/** What runs the health statement: a pool's kept connection, or the pool itself. */
interface HealthReader {
  readonly unsafe: (statement: string) => PromiseLike<unknown>
}

/** A connection kept out of the reads, given back to its pool by `release`. */
interface KeptConnection extends HealthReader {
  readonly release?: () => Promise<void>
}

/** A pool the replica routing reads through; `reserve` keeps a connection out of the reads. */
export interface ReplicaClient extends HealthReader {
  readonly reserve?: () => Promise<KeptConnection>
  readonly close: (options?: { readonly timeout?: number }) => Promise<void>
}

/** The connection each replica pool keeps for its health checks and probes, by pool. */
const kept = new WeakMap<object, Promise<KeptConnection>>()

/**
 * The connection `client` keeps for health checks, reserved on its first
 * check (a probe, before the pool takes any read) and kept for the pool's
 * life: the reads use the others. A pool that cannot reserve one checks on
 * itself. A reservation that fails is forgotten, so the next check tries again.
 */
const checkConnectionOf = (client: ReplicaClient): Promise<KeptConnection> => {
  const known = kept.get(client)
  if (known !== undefined) return known
  const reserving: Promise<KeptConnection> =
    client.reserve === undefined ? Promise.resolve(client) : client.reserve()
  kept.set(client, reserving)
  reserving.catch(() => kept.delete(client))
  return reserving
}

/**
 * Forget the connection `client` keeps and give it back to the pool: after it
 * failed (the next check reserves another), or before the pool closes.
 */
export const forgetCheckConnection = (client: ReplicaClient): void => {
  const known = kept.get(client)
  kept.delete(client)
  void known
    ?.then((reader) => (reader === client ? undefined : reader.release?.()))
    .catch(() => undefined)
}

type HealthRow = {
  readonly in_recovery: boolean
  readonly receive_lsn: string | null
  readonly replay_lsn: string | null
  readonly receiver_streaming: boolean
  readonly seconds_since_replay: number | null
  readonly search_path?: string
  readonly standard_conforming_strings?: string
}

/** The health statement, read once on the connection `client` keeps; rejects as the statement does. */
const readHealth = async (client: ReplicaClient, maxLagSeconds: number): Promise<HealthAnswer> => {
  const reader = await checkConnectionOf(client)
  const rows = (await reader.unsafe(HEALTH_STATEMENT)) as ReadonlyArray<HealthRow>
  const row = rows[0]
  if (row === undefined) return 'behind'
  const setting = unreadSetting(row)
  if (setting !== undefined) return setting
  const current = replicaHealthOf(
    {
      inRecovery: row.in_recovery,
      receiveLsn: row.receive_lsn,
      replayLsn: row.replay_lsn,
      receiverStreaming: row.receiver_streaming,
      secondsSinceReplay: row.seconds_since_replay,
    },
    maxLagSeconds
  )
  return current ? 'current' : 'behind'
}

/** {@link readHealth}, the kept connection given back when it fails, so the next check reserves another. */
const readHealthOrForget = async (
  client: ReplicaClient,
  maxLagSeconds: number
): Promise<HealthAnswer> => {
  try {
    return await readHealth(client, maxLagSeconds)
  } catch (cause) {
    forgetCheckConnection(client)
    throw cause
  }
}

/**
 * One check: on the kept connection, and once more on a fresh one when the
 * kept one was lost. A connection kept idle between checks can be cut from
 * outside (the server's `idle_session_timeout`, a proxy, a NAT); its loss says
 * nothing of the replica, which a fresh connection asks. Any other failure,
 * or a second loss, is the check's answer.
 */
const checkOnce = async (client: ReplicaClient, maxLagSeconds: number): Promise<HealthAnswer> => {
  try {
    return await readHealthOrForget(client, maxLagSeconds)
  } catch (cause) {
    if (!isConnectionFailure(cause)) throw cause
  }
  return readHealthOrForget(client, maxLagSeconds)
}

/** The check in flight on each pool, which every caller asking meanwhile shares. */
const inFlight = new WeakMap<object, Promise<HealthAnswer>>()

/**
 * What `client`'s replica answers its health statement, `maxLagSeconds`
 * applied; rejects as the statement does. One check runs at a time per pool:
 * the reads waiting on a replica, and a probe, share the one in flight rather
 * than queueing theirs behind it on the one kept connection.
 */
export const healthAnswerOf = (
  client: ReplicaClient,
  maxLagSeconds: number
): Promise<HealthAnswer> => {
  const running = inFlight.get(client)
  if (running !== undefined) return running
  const checking = checkOnce(client, maxLagSeconds).finally(() => {
    if (inFlight.get(client) === checking) inFlight.delete(client)
  })
  inFlight.set(client, checking)
  return checking
}

/** Whether `client`'s replica may answer reads ({@link healthAnswerOf} is `'current'`). */
export const answersHealthCheck = async (
  client: ReplicaClient,
  maxLagSeconds: number
): Promise<boolean> => (await healthAnswerOf(client, maxLagSeconds)) === 'current'

/** `outcome`, or `'timeout'` once `ms` have passed; the timer never outlives the race. */
export const withinDeadline = async <T>(
  outcome: Promise<T>,
  ms: number
): Promise<T | 'timeout'> => {
  const timer: { id?: ReturnType<typeof setTimeout> } = {}
  const deadline = new Promise<'timeout'>((resolve) => {
    timer.id = setTimeout(() => resolve('timeout'), ms)
  })
  try {
    return await Promise.race([outcome, deadline])
  } finally {
    clearTimeout(timer.id)
  }
}

/** A read's rows, once the replica answered it. */
export interface Answered {
  readonly rows: unknown
}

/**
 * Wait for `onReplica`, sent on `client`: `ms` first, then, while the replica
 * answers its health check (on `client`, within `deadlineMs`, raced with the
 * read itself), another {@link PROBE_INTERVAL_MS}. `'silent'` once a check
 * goes unanswered or fails. Every timer ends with its own race.
 */
export const awaitAnswer = async (
  onReplica: Promise<Answered>,
  sent: {
    readonly client: ReplicaClient
    readonly deadlineMs: number
    readonly maxLagSeconds: number
  },
  ms: number
): Promise<Answered | 'silent'> => {
  const { client, deadlineMs, maxLagSeconds } = sent
  const answered = await withinDeadline(onReplica, ms)
  if (answered !== 'timeout') return answered
  const check = answersHealthCheck(client, maxLagSeconds).then(
    (alive) => ({ alive }),
    () => ({ alive: false })
  )
  const verdict = await withinDeadline(Promise.race([onReplica, check]), deadlineMs)
  if (verdict === 'timeout') return 'silent'
  if (!('alive' in verdict)) return verdict
  return verdict.alive ? awaitAnswer(onReplica, sent, PROBE_INTERVAL_MS) : 'silent'
}
