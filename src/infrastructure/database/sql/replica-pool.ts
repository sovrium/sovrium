/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { logInfo, logWarning } from '@/infrastructure/logging/logger'
import { noteWrite, replicaReadsAllowed } from '../drizzle/read-routing'
import { readsOnlyAppTables } from './access-statement'
import {
  postgresClientOptions,
  probePostgresRuntimeSettings,
  refusesRuntimeSettings,
  requestPoolSettings,
} from './postgres-client-options'
import { isReadOnlyStatement } from './read-only-statement'
import { READER_SETTINGS, replicaFailureAction, type HealthAnswer } from './replica-health'
import {
  PROBE_INTERVAL_MS,
  awaitAnswer,
  forgetCheckConnection,
  healthAnswerOf,
  withinDeadline,
  type Answered,
} from './replica-health-check'
import { isCurrentPool, leaveOutSilent, markDown, type ReplicaState } from './replica-state'
import { abandonableStatement } from './statement-abandonment'

/**
 * The read replicas of one instance (`DATABASE_READ_REPLICA_URLS`), and the
 * primary client that sends them its reads.
 *
 * A read reaches a replica only when the request allowed it
 * (`replicaReadsAllowed`), the statement only reads (`isReadOnlyStatement`),
 * every table it names is one of the app's own (`readsOnlyAppTables`: what
 * the engine keeps for itself, accounts and sessions, links, form and
 * signature state, runs, files, is always read on the primary) and a replica
 * is healthy. Everything else stays on the primary: writes,
 * transactions (a transaction runs on the connection the primary opened for
 * it), every statement outside a request that allowed replicas.
 *
 * A replica is left out until a probe finds it answering and within
 * `DATABASE_REPLICA_MAX_LAG_SECONDS`: the start probes every replica once
 * before the server listens (`prepare`), each probe within 3 seconds. A read
 * a replica fails is answered by the primary only when the failure is the
 * replica's own ({@link replicaFailureAction}); every other error is the
 * caller's answer. A read a replica has not answered within 3 seconds asks
 * whether the replica still answers: the health statement, on the pool the
 * read was sent on, within the same 3 seconds. A replica that answers it is
 * alive: the read keeps waiting on it (checked again every
 * {@link PROBE_INTERVAL_MS} while it waits), never runs again on the primary,
 * and the replica keeps its place and its pool. A replica that does not is
 * left out, the pool the read was sent on is closed, which releases every read
 * still waiting on it to the primary, once, and the next probe opens a new
 * pool. A probe that goes unanswered closes the pool it probed the same way.
 * Health checks and probes run on one connection each replica pool keeps for
 * them, so a check never queues behind the reads it judges; one check runs at
 * a time per pool, shared by every read waiting on it, and a kept connection
 * cut from outside is replaced by a fresh one for one more try before the
 * replica is called silent. What a read or a probe saw on a pool a newer one
 * has since replaced leaves the replica in rotation. Probes run inside
 * the connection budget, at most every {@link PROBE_INTERVAL_MS}, when reads ask for a
 * replica: no timer runs while nobody reads. Each replica connection opens
 * with `default_transaction_read_only = on` where the replica accepts startup
 * parameters (a physical standby refuses writes on its own), with the
 * settings the replica rule reads statements under ({@link READER_SETTINGS}):
 * a replica whose connections hold others is left out.
 *
 * A replica is named in logs by its position in the list, never by its URL,
 * which can carry a password.
 */

/** Seconds a replica connection may take to open before the read falls back to the primary. */
const REPLICA_CONNECT_TIMEOUT_SECONDS = 3

/** How long one probe of a replica may take, at start and after, before it is taken as down. */
const PROBE_TIMEOUT_MS = 3000

/**
 * How long a read sent to a replica may go unanswered before the replica is
 * asked whether it still answers, and how long that check may take: one
 * deadline bounds both. A slow statement on a replica that answers runs to its
 * end there, bounded by `DATABASE_STATEMENT_TIMEOUT_MS` where it is set.
 */
const REPLICA_READ_DEADLINE_MS = 3000

/** The lag ceiling a check applies when the caller names none (`DATABASE_REPLICA_MAX_LAG_SECONDS`'s default). */
const DEFAULT_MAX_LAG_SECONDS = 5

export interface ReplicaSet {
  /** The primary client with its reads routed to the replicas. */
  readonly route: (primary: SQL) => SQL
  /** Probe every replica once, each within 3 seconds: what the start awaits before it listens. Never rejects. */
  readonly prepare: () => Promise<void>
  /** Close every replica pool. Never rejects. */
  readonly close: () => Promise<void>
}

/** How a replica's pool is built: its size, the request pools' settings, and read-only. */
export interface ReplicaPoolOptions {
  readonly poolSize: number
  readonly maxLagSeconds: number
}

/**
 * The replica's client, built once the replica has been seen to accept startup
 * parameters (it then opens every connection read-only, with the statement
 * timeout) or to refuse them (a pooler: none sent). `undefined` while the
 * replica cannot be reached at all.
 */
const clientOf = async (
  replica: ReplicaState,
  options: ReplicaPoolOptions
): Promise<SQL | undefined> => {
  if (replica.client !== undefined) return replica.client
  const accepted = await probePostgresRuntimeSettings(replica.url, REPLICA_CONNECT_TIMEOUT_SECONDS)
  if (!accepted && !refusesRuntimeSettings(replica.url)) return undefined
  const built = postgresClientOptions(replica.url, {
    max: options.poolSize,
    ...requestPoolSettings(),
    readOnly: true,
  })
  replica.client = new SQL({ ...built, connectionTimeout: REPLICA_CONNECT_TIMEOUT_SECONDS })
  return replica.client
}

/**
 * Say once that the replica is left out for a setting its connections hold
 * (`answer`), naming the setting, never the replica's URL; forget it once the
 * replica no longer holds it.
 */
const warnRefusedSetting = (replica: ReplicaState, answer: HealthAnswer): void => {
  const setting = answer === 'current' || answer === 'behind' ? undefined : answer
  if (setting !== undefined && replica.refusedSetting !== setting) {
    logWarning(
      `[database] read replica ${String(replica.position)} is left out: its connections do not use ${setting} = ${READER_SETTINGS[setting]}, which its reads need. Set it on the replica's database role or on the pooler in front of it`
    )
  }
  replica.refusedSetting = setting
}

/** Read the replica's health and set it, noting in `probed` the pool it read. */
const checkHealth = async (
  replica: ReplicaState,
  options: ReplicaPoolOptions,
  probed: { client?: SQL }
): Promise<void> => {
  const client = await clientOf(replica, options)
  if (client === undefined) {
    markDown(replica, 'the connection could not be opened')
    return
  }
  probed.client = client
  const answer = await healthAnswerOf(client, options.maxLagSeconds)
  const healthy = answer === 'current'
  if (answer === 'behind' && (!replica.down || !replica.probed)) {
    logWarning(
      `[database] read replica ${String(replica.position)} is more than ${String(options.maxLagSeconds)} seconds behind; its reads go to the primary until it catches up`
    )
  }
  warnRefusedSetting(replica, answer)
  if (healthy && replica.down && replica.probed) {
    logInfo(`[database] read replica ${String(replica.position)} answers again`)
  }
  replica.down = !healthy
  replica.probed = true
}

/**
 * Probe the replica within `timeoutMs` ({@link PROBE_TIMEOUT_MS}): a probe that
 * takes longer leaves it out and closes the pool it probed. Never rejects.
 */
export const probeReplica = async (
  replica: ReplicaState,
  options: ReplicaPoolOptions,
  timeoutMs: number = PROBE_TIMEOUT_MS
): Promise<void> => {
  replica.probing = true
  const probed: { client?: SQL } = {}
  const checking = checkHealth(replica, options, probed)
  // A late failure, once the probe gave up, has no reader left.
  checking.catch(() => undefined)
  try {
    const outcome = await withinDeadline(checking, timeoutMs)
    if (outcome === 'timeout') {
      leaveOutSilent(replica, probed.client, 'no answer within 3 seconds')
    }
  } catch (cause) {
    markDown(replica, cause)
  } finally {
    replica.checkedAt = Date.now()
    replica.probing = false
  }
}

/** The SQL query a Drizzle session awaits, or calls `.values()` on first. */
export interface RunnableQuery extends PromiseLike<unknown> {
  readonly values: () => PromiseLike<unknown>
}

/** What the read with a fallback hands back: a lazy promise with the driver query's `values()`. */
export interface FallbackQuery extends RunnableQuery {
  readonly catch: Promise<unknown>['catch']
  readonly finally: Promise<unknown>['finally']
}

/**
 * A read sent to `replica`'s current pool, answered by `primary` instead when
 * the failure is the replica's ({@link replicaFailureAction}), or when the
 * replica, asked after `deadlineMs` without an answer, does not answer its
 * health check within `deadlineMs` either: it is then left out and the pool
 * the read was sent on is closed, and a late answer is dropped, so the read is
 * answered once. A replica that answers the check keeps the read, which is
 * never run again on the primary. Executed once, when it is first awaited,
 * like a driver query.
 */
export const readWithFallback = (
  run: (client: SQL) => RunnableQuery,
  replica: ReplicaState,
  primary: SQL,
  deadlineMs: number = REPLICA_READ_DEADLINE_MS
): FallbackQuery => {
  const maxLagSeconds = replica.maxLagSeconds ?? DEFAULT_MAX_LAG_SECONDS
  const attempt = async (values: boolean): Promise<unknown> => {
    const send = (client: SQL) => (values ? run(client).values() : run(client))
    const { client } = replica
    if (client === undefined) return send(primary)
    const onReplica = Promise.resolve(send(client)).then((rows): Answered => ({ rows }))
    // A late failure, once the pool is closed, has no reader left.
    onReplica.catch(() => undefined)
    try {
      const answered = await awaitAnswer(
        onReplica,
        { client, deadlineMs, maxLagSeconds },
        deadlineMs
      )
      if (answered !== 'silent') return answered.rows
      leaveOutSilent(
        replica,
        client,
        'no answer to a read, nor to a health check, within 3 seconds'
      )
    } catch (cause) {
      const action = replicaFailureAction(cause)
      if (action === 'raise') throw cause
      if (action === 'fall-back-and-leave-out' && isCurrentPool(replica, client)) {
        markDown(replica, cause)
      }
    }
    return send(primary)
  }
  const memo: { rows?: Promise<unknown>; values?: Promise<unknown> } = {}
  const rows = (): Promise<unknown> => (memo.rows ??= attempt(false))
  return {
    values: () => (memo.values ??= attempt(true)),
    then: (onFulfilled, onRejected) => rows().then(onFulfilled, onRejected),
    catch: (onRejected) => rows().catch(onRejected),
    finally: (onFinally) => rows().finally(onFinally),
  }
}

/** Whether `statement` may be answered by a replica: the request allows it, it only reads, and it reads only app tables. */
export const mayAnswerOnReplica = (statement: string): boolean =>
  replicaReadsAllowed() && isReadOnlyStatement(statement) && readsOnlyAppTables(statement)

/**
 * The auth library writing its own signing keys (created on the first session
 * check that needs one, and on rotation): key material no caller reads back,
 * so it is not the request's write and does not send its reads to the primary.
 */
const writesSigningKeys = (statement: string): boolean =>
  /^\s*insert\s+into\s+"auth"\s*\.\s*"jwks"/i.test(statement)

/** The client methods that open a transaction: what runs in one may write. */
const TRANSACTION_METHODS: ReadonlySet<PropertyKey> = new Set(['begin', 'transaction'])

/**
 * `primary`, its read-only statements sent to `pick()`'s replica when the
 * request allows it. A statement that may write, or a transaction, is noted as
 * the request's write: the rest of the request reads the primary, and its
 * answer carries the read-your-writes marker.
 */
const routeReadsOf = (
  primary: SQL,
  pick: () => (ReplicaState & { readonly client: SQL }) | undefined
): SQL =>
  new Proxy(primary, {
    get(target, property): unknown {
      if (property !== 'unsafe') {
        if (TRANSACTION_METHODS.has(property)) noteWrite()
        const value: unknown = Reflect.get(target, property, target)
        return typeof value === 'function' ? value.bind(target) : value
      }
      return (statement: string, parameters?: unknown[]): unknown => {
        if (!isReadOnlyStatement(statement) && !writesSigningKeys(statement)) noteWrite()
        const replica = mayAnswerOnReplica(statement) ? pick() : undefined
        // A replica's pool is not gated: its read is stopped with its request here, as the
        // primary's is by its gate (which a read the primary answers instead goes through).
        const send = (client: SQL) =>
          client === target
            ? client.unsafe(statement, parameters)
            : abandonableStatement(statement, () => client.unsafe(statement, parameters))()
        return replica === undefined
          ? target.unsafe(statement, parameters)
          : readWithFallback(send, replica, target)
      }
    },
  })

/** A replica that may answer: probed, answering, and with its client built. */
const isAnswering = (replica: ReplicaState): replica is ReplicaState & { readonly client: SQL } =>
  !replica.down && replica.client !== undefined

/**
 * The replica pools of `urls`, each `poolSize` connections, with the request
 * pools' idle and statement timeouts, opened read-only. Every replica is left
 * out until its first probe: {@link ReplicaSet.prepare} at start, else the
 * first read that asks for one.
 */
export const openReplicaSet = (
  urls: readonly string[],
  poolSize: number,
  maxLagSeconds: number
): ReplicaSet => {
  const options: ReplicaPoolOptions = { poolSize, maxLagSeconds }
  const replicas: readonly ReplicaState[] = urls.map((url, index) => ({
    position: index + 1,
    url,
    maxLagSeconds,
    client: undefined,
    down: true,
    probed: false,
    checkedAt: 0,
    probing: false,
  }))
  const turn = { next: 0 }

  /** An answering replica, in turn; probes the ones not checked lately. */
  const pick = () => {
    const now = Date.now()
    replicas
      .filter((replica) => !replica.probing && now - replica.checkedAt >= PROBE_INTERVAL_MS)
      .forEach((replica) => void probeReplica(replica, options))
    const healthy = replicas.filter(isAnswering)
    if (healthy.length === 0) return undefined
    turn.next = (turn.next + 1) % healthy.length
    return healthy[turn.next]
  }

  const prepare = async (): Promise<void> => {
    await Promise.all(replicas.map((replica) => probeReplica(replica, options)))
  }

  /** Each pool's kept connection is given back first: a pool drains before it closes. */
  const close = async (): Promise<void> => {
    await Promise.all(
      replicas.map((replica) => {
        const { client } = replica
        if (client !== undefined) forgetCheckConnection(client)
        return (client?.close() ?? Promise.resolve()).catch((cause: unknown) =>
          logWarning(`[database] read replica ${String(replica.position)} did not close cleanly`, {
            reason: String(cause),
          })
        )
      })
    )
  }

  return { route: (primary: SQL): SQL => routeReadsOf(primary, pick), prepare, close }
}
