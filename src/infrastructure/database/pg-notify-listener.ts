/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { pinPostgresSslMode } from '@/domain/kernel/sql/postgres-ssl-mode'
import { openPostgresNotifyClient } from '@/infrastructure/database/drizzle/db-bun'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import {
  CREATE_NOTIFICATION_KEY_TABLE,
  freshNotificationKey,
  INSERT_NOTIFICATION_KEY,
  notificationKeyOf,
  SELECT_NOTIFICATION_KEY,
  verifiedPayload,
  type NotificationKey,
} from './notification-signature'
import { postgresClientOptions } from './sql/postgres-client-options'
import type { SQL } from 'bun'
import type { Context, Scope } from 'effect'

/**
 * One PostgreSQL `LISTEN` connection as a scoped layer.
 *
 * PostgreSQL cannot make an outbound call from PL/pgSQL, so a trigger that
 * needs one (an AI refinement, an embedding) emits `pg_notify` and a listener
 * does the round trip out of band. Every such listener is the same skeleton:
 * decide whether this boot has a reason to listen, read the key the triggers
 * sign with, optionally install the triggers, `LISTEN` on one channel on a
 * dedicated connection, hand each payload whose signature verifies
 * (`notification-signature.ts`) to a handler that may never crash the server,
 * and `UNLISTEN` and close when the scope ends. This module is that skeleton;
 * each listener keeps only its gate and its payload handling.
 *
 * ## The driver is Bun's own (`Bun.SQL#listen`)
 *
 * The same driver as every other connection of the engine, and as the
 * write listener (`server/cache/foreign-writes-postgres-live.ts`). A dropped
 * connection is reconnected by the driver with backoff and the channel
 * listened on again; the drop is logged with its cause, and so is the return,
 * since a notification sent while the connection was down is not received.
 *
 * ## The connection is a scoped resource (standing rule E3)
 *
 * `Effect.acquireRelease` over the connection, inside a `Layer.effect` —
 * Effect 4's SCOPED layer constructor; there is no `Layer.scoped`. The scope
 * belongs to the server's domain `ManagedRuntime`, so the connection closes on
 * success, on failure and on interruption alike, and two servers in one process
 * never share it.
 *
 * The service value is a {@link PgNotifyListenerStatus} rather than nothing: a
 * layer providing `never` cannot be named in a merged list, and "did this boot
 * actually LISTEN?" is the one fact a caller (or a test) wants from it.
 */

/** What a built listener layer reports about itself. */
export interface PgNotifyListenerStatus {
  /** `true` only when a connection is open and `LISTEN` succeeded. */
  readonly listening: boolean
}

const INERT: PgNotifyListenerStatus = { listening: false }

/** What one connection is opened for. */
export interface PgNotifySetup {
  /** The channel to `LISTEN` on. */
  readonly channel: string
  /** Log prefix, such as `[ai-compute]`. */
  readonly label: string
  /** Statements run once, in order, before `LISTEN`; each failure is swallowed. */
  readonly setupSql: readonly string[]
  /** Called with each non-empty payload on {@link PgNotifySetup.channel}. */
  readonly onNotification: (raw: string) => void
  /** Told why the connection could not be opened (it then resolves `undefined`). */
  readonly onOpenFailure: (error: unknown) => void
}

/** An open `LISTEN`: the client that holds it and its subscription. Opaque to callers. */
export interface PgNotifyConnection {
  readonly sql: SQL
  readonly subscription: SQL.ListenSubscription
  /** Set before the release closes it, so the close is not logged as a drop. */
  readonly lifetime: { closing: boolean }
}

/**
 * The driver boundary as one injectable pair.
 *
 * Taken as a parameter so the acquire/release contract can be driven by a unit
 * test without `mock.module`, which contaminates Bun's process-global module
 * cache for every later test file (`@docs/infrastructure/testing/bun-test.md`).
 * Nothing in production passes anything but {@link livePgNotifyDriver}.
 */
export interface PgNotifyListenerDriver {
  readonly open: (
    databaseUrl: string,
    setup: PgNotifySetup
  ) => Promise<PgNotifyConnection | undefined>
  readonly close: (connection: PgNotifyConnection, channel: string) => Promise<void>
}

/**
 * Deadline for opening each connection, in seconds, so an address that accepts
 * nothing never holds the listener's boot.
 */
const LISTENER_CONNECT_TIMEOUT_SECONDS = 10

/**
 * The options of one single-connection client. The TLS mode is pinned as this
 * listener always had it (`postgres-ssl-mode.ts`); the startup parameters are
 * the ones the database was seen to accept, plus the listener's no-idle-cut.
 */
const clientOptions = (databaseUrl: string, listener: boolean) => ({
  ...postgresClientOptions(databaseUrl, { listener }),
  url: pinPostgresSslMode(databaseUrl),
  max: 1,
  connectionTimeout: LISTENER_CONNECT_TIMEOUT_SECONDS,
})

/**
 * Read the signing key and run the setup statements, on a client of its own,
 * closed before the `LISTEN` opens: the listener never holds more than the one
 * connection the budget counts for it. Statements run one after the other on
 * that one connection. Rejects only when the database cannot be reached.
 */
const prepare = async (
  databaseUrl: string,
  setup: PgNotifySetup
): Promise<NotificationKey | undefined> => {
  const sql = openPostgresNotifyClient(clientOptions(databaseUrl, false))
  try {
    // Unreachable is the caller's open failure, not a key that cannot be read.
    await sql.connect()
    // Before the setup: a trigger it installs signs with the key it reads.
    const key = await notificationKeyFor(sql)
    await setup.setupSql.reduce(
      (chain, statement) =>
        chain.then(() =>
          sql
            .unsafe(statement)
            .simple()
            .then(
              () => undefined,
              () => undefined
            )
        ),
      Promise.resolve()
    )
    return key
  } finally {
    await sql.close().catch(() => undefined)
  }
}

/**
 * Prepare, then subscribe — or resolve `undefined`.
 *
 * Never rejects: a listener that cannot connect is a degraded feature, not a
 * failed boot. The `catch` has to be here rather than in the caller, because
 * this thunk is the acquire half of an `Effect.acquireRelease` and a rejecting
 * acquire would take the whole layer build down with it.
 *
 * @total
 */
const connect = async (
  databaseUrl: string,
  setup: PgNotifySetup
): Promise<PgNotifyConnection | undefined> => {
  const lifetime = { closing: false }
  const listens = { count: 0 }
  const sql = openPostgresNotifyClient({
    ...clientOptions(databaseUrl, true),
    onclose: (error: Error | null) => {
      if (lifetime.closing) return
      logError(`${setup.label} listener connection lost; reconnecting`, error ?? undefined)
    },
  })
  try {
    const key = await prepare(databaseUrl, setup)
    const subscription = await sql.listen(
      setup.channel,
      (payload) => {
        if (!payload) return
        const verified = verifiedPayload(key, payload)
        if (verified === undefined) {
          logWarning(`Dropped a notification on "${setup.channel}" that no Sovrium trigger sent.`)
          return
        }
        setup.onNotification(verified)
      },
      () => {
        listens.count += 1
        if (listens.count > 1)
          logWarning(
            `${setup.label} listener reconnected; notifications sent while it was down were not received`
          )
      }
    )
    return { sql, subscription, lifetime }
  } catch (error: unknown) {
    setup.onOpenFailure(error)
    lifetime.closing = true
    await sql.close().catch(() => undefined)
    return undefined
  }
}

/**
 * The key the engine's triggers sign their notifications with, stored first
 * when none is (`notification-signature.ts`). `undefined` when it cannot be
 * read: every notification is then dropped, the safe direction.
 *
 * @total
 */
const notificationKeyFor = async (sql: SQL): Promise<NotificationKey | undefined> => {
  try {
    const fresh = freshNotificationKey()
    await sql.unsafe(CREATE_NOTIFICATION_KEY_TABLE)
    await sql.unsafe(INSERT_NOTIFICATION_KEY, [fresh.inner, fresh.outer])
    const rows = (await sql.unsafe(SELECT_NOTIFICATION_KEY)) as readonly unknown[]
    return notificationKeyOf(rows[0])
  } catch (error: unknown) {
    logError('[notifications] could not read the key notifications are signed with', error)
    return undefined
  }
}

/**
 * `UNLISTEN` then close. Best-effort on both, and never rejects.
 *
 * @total
 */
const disconnect = async (connection: PgNotifyConnection): Promise<void> => {
  connection.lifetime.closing = true
  await connection.subscription.unlisten().catch(() => undefined)
  await connection.sql.close().catch(() => undefined)
}

/** The production driver boundary. */
export const livePgNotifyDriver: PgNotifyListenerDriver = { open: connect, close: disconnect }

/** Why a boot listens: where, what to install first, and what to do with a payload. */
export interface PgNotifySubscription {
  readonly databaseUrl: string
  readonly setupSql?: readonly string[]
  /** Handles one payload. A rejection is logged; it never reaches the server. */
  readonly onPayload: (raw: string) => Promise<void>
}

export interface PgNotifyListenerOptions<R = never> {
  /** The `pg_notify` channel. */
  readonly channel: string
  /** Log prefix, such as `[ai-compute]`. */
  readonly label: string
  /**
   * Whether this boot has a reason to listen: the subscription, or `undefined`
   * to resolve inert without opening a connection. It runs in the layer's
   * scope, so what it acquires for the payload handler lives as long as the
   * listener does; what it reads from the composition stays required on the layer.
   */
  readonly shouldListen: Effect.Effect<PgNotifySubscription | undefined, never, Scope.Scope | R>
  /** Told why the connection could not be opened. Silent by default. */
  readonly onOpenFailure?: (error: unknown) => void
  readonly driver?: PgNotifyListenerDriver
}

/** The listener, scoped to the layer that builds it. */
export const makePgNotifyListenerLayer = <Identifier, R = never>(
  service: Context.Key<Identifier, PgNotifyListenerStatus>,
  options: PgNotifyListenerOptions<R>
): Layer.Layer<Identifier, never, Exclude<R, Scope.Scope>> =>
  Layer.effect(
    service,
    Effect.gen(function* () {
      const subscription = yield* options.shouldListen
      if (subscription === undefined) return INERT
      const driver = options.driver ?? livePgNotifyDriver
      const { channel, label } = options

      const client = yield* Effect.acquireRelease(
        // effect-promise: total -- `connect` catches its own rejections and resolves `undefined`; see its doc comment.
        Effect.promise(() =>
          driver.open(subscription.databaseUrl, {
            channel,
            label,
            setupSql: subscription.setupSql ?? [],
            onNotification: (raw) => {
              // Fire-and-forget: the handler is best-effort background work and
              // must never crash the server on a transient failure.
              void subscription.onPayload(raw).catch((error: unknown) => {
                logError(`${label} payload handler error`, error)
              })
            },
            onOpenFailure: options.onOpenFailure ?? (() => undefined),
          })
        ),
        (open) =>
          open === undefined
            ? Effect.void
            : // effect-promise: total -- `disconnect` swallows both cleanup rejections.
              Effect.promise(() => driver.close(open, channel))
      )

      return client === undefined ? INERT : { listening: true }
    })
  )
