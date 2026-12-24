/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import {
  ForeignWrites,
  type ForeignWritesShape,
  type ForeignWritesVerdict,
} from '@/application/ports/services/foreign-writes'
import { parseDatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import {
  openPostgresListenerClient,
  builtDriverHandles,
  dbClientGeneration,
  hasBuiltDbClient,
} from '@/infrastructure/database/drizzle/db-bun'
import { installOwnWriteAdmission } from '@/infrastructure/database/sql/own-write-admission'
import { requestPoolSettings } from '@/infrastructure/database/sql/postgres-client-options'
import {
  requestPoolSize,
  writeListenerBudget,
} from '@/infrastructure/database/sql/postgres-connection-budget'
import { logWarning } from '@/infrastructure/logging/logger'
import { makePostgresForeignWrites } from './foreign-writes-postgres'
import { makeServerPresence, whileAlone } from './server-presence'
import { makeServerVoice } from './server-presence-voice'
import type { ServerPresence, ServerPresenceHandles } from './server-presence-state'
import type { SQL } from 'bun'
import type { Scope } from 'effect'

/** Close the listener's client. Never fails: the release arm must not. */
const closeListenerClient = (sql: SQL): Effect.Effect<void> =>
  // effect-promise: total -- `SQL.close()`'s rejection is caught.
  Effect.promise(() => sql.close().catch(() => undefined))

/** The foreign writes of a process that hears nothing: no kept answer is ever trusted. */
const HEARS_NOTHING: ForeignWritesShape = {
  catchUp: Effect.succeed<ForeignWritesVerdict>('unknown'),
  catchUpWithin: () => Effect.succeed<ForeignWritesVerdict>('unknown'),
  admitWrite: Effect.succeed(true),
}

/**
 * A server's presence, its words said through the server's voice, and every
 * write of the process asked of it before it leaves
 * (`database/sql/own-write-admission.ts`) for as long as the scope is open.
 */
const presenceOver = (
  pool: SQL,
  handles: Omit<ServerPresenceHandles, 'pool' | 'rest' | 'stopping'>
): Effect.Effect<ServerPresence, never, Scope.Scope> =>
  Effect.gen(function* () {
    const voice = makeServerVoice({ pool, connections: requestPoolSize() })
    const generation = dbClientGeneration()
    // Its pool is closed, or another took its place: when the server stops,
    // when a process re-points its client, or when the client is rebuilt.
    const retired = () => !hasBuiltDbClient(pool) || dbClientGeneration() !== generation
    const presence = yield* makeServerPresence({
      ...handles,
      pool: voice,
      rest: voice.rest,
      // A word failing then is no failure, and the writes it would hold go out through another pool.
      stopping: retired,
      retired,
    })
    // The admission is asked under the driver, outside any Effect: with this layer's services.
    // It asks only the writes sent over THIS pool: a client built over another
    // (the next server's boot, in the same process) is never refused by a
    // server whose pool is retired.
    const services = yield* Effect.context<never>()
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        installOwnWriteAdmission(
          {
            open: presence.takesWritesNow,
            admit: () => Effect.runPromiseWith(services)(presence.admitWrite),
            called: presence.asked,
            holding: presence.holding,
            keepVoice: voice.keepFor,
          },
          pool
        )
      ),
      (remove) => Effect.sync(remove)
    )
    return presence
  })

/** A server that only says it is there: it trusts nothing kept, and takes writes as any server does. */
const speaksOnly = (presence: ServerPresence): ForeignWritesShape => ({
  ...HEARS_NOTHING,
  admitWrite: presence.admitWrite,
})

/**
 * The PostgreSQL foreign-writes listener of a server: one `LISTEN` connection
 * opened on the database URL and closed with the runtime, its heartbeat
 * carried by the word the server says on the primary's pool. It is one of the connections `DATABASE_POOL_MAX`
 * counts, opened only when the budget holds it beside one request connection
 * (`writeListenerBudget`); without room the server starts without it, says so
 * once, and answers `unknown`. Outside PostgreSQL it runs nothing and answers
 * `unknown`.
 *
 * A server also says it is there to the other servers of its database, with
 * or without a listener, trusts what it kept only while it hears none, and
 * takes its first write only once the others have had the time to hear it
 * (`server-presence.ts`).
 */
export const PostgresForeignWritesLive = Layer.effect(
  ForeignWrites,
  Effect.gen(function* () {
    if (parseDatabaseDialectConfig(process.env).dialect !== 'postgres') return HEARS_NOTHING
    const pool = builtDriverHandles().primary
    const budget = writeListenerBudget()
    if (!budget.open) {
      logWarning(budget.warning)
      return pool === undefined ? HEARS_NOTHING : speaksOnly(yield* presenceOver(pool, {}))
    }
    const listener = yield* Effect.acquireRelease(Effect.sync(openPostgresListenerClient), (sql) =>
      sql === undefined ? Effect.void : closeListenerClient(sql)
    )
    if (pool === undefined) return HEARS_NOTHING
    if (listener === undefined) return speaksOnly(yield* presenceOver(pool, {}))
    const { writes, heartbeat } = yield* makePostgresForeignWrites({ listener, pool })
    // A server nobody calls stops speaking once its pool would close an idle connection.
    const idleSeconds = requestPoolSettings().idleTimeoutSeconds
    const presence = yield* presenceOver(pool, {
      listener,
      heartbeat,
      quietAfterMs: idleSeconds > 0 ? idleSeconds * 1000 : undefined,
    })
    return whileAlone(presence, writes)
  })
)
