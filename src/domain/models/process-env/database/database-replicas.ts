/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Read replicas and pool settings, PostgreSQL only.
 *
 * Env vars: DATABASE_READ_REPLICA_URLS, DATABASE_POOL_IDLE_TIMEOUT_SECONDS,
 * DATABASE_STATEMENT_TIMEOUT_MS, DATABASE_REPLICA_MAX_LAG_SECONDS,
 * DATABASE_READ_YOUR_WRITES_SECONDS. `DATABASE_POOL_MAX` keeps its resolver in
 * `./database-dialect` and stays the instance's whole budget: with replicas,
 * the primary keeps half of it, rounded up, and the replicas share the rest.
 *
 * The shape only: nothing reads it yet. The rules (which reads a replica
 * serves, the signed read-your-writes marker, the refusals at start) are the
 * story's, `docs/user-stories/as-developer/infrastructure/scaling.md`.
 *
 * @public Schema authored ahead of the boot parser and the pools that read it.
 */
export const DatabaseReplicasEnvSchema = Schema.Struct({
  readReplicaUrls: Schema.optional(
    Schema.Array(
      Schema.String.pipe(
        Schema.annotate({
          description:
            'A read replica of the primary database, as a postgres:// or postgresql:// URL (DATABASE_READ_REPLICA_URLS is a comma-separated list of them)',
          examples: ['postgresql://reader:password@replica-1.internal:5432/app'],
        }),
        Schema.check(Schema.isPattern(/^postgres(ql)?:\/\/.+/))
      )
    ).pipe(
      Schema.annotate({
        description:
          'Read replicas (DATABASE_READ_REPLICA_URLS), eight at most. A GET or HEAD outside /api/auth/ and /api/admin/ from a caller holding no read-your-writes marker reads a healthy replica; every other read, and every write, uses the primary. Refused on SQLite',
      }),
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(8))
    )
  ),
  poolIdleTimeoutSeconds: Schema.optional(
    Schema.Int.pipe(
      Schema.annotate({
        description:
          'Seconds a pooled connection may stay idle before it is closed (DATABASE_POOL_IDLE_TIMEOUT_SECONDS)',
        examples: [30],
      }),
      Schema.check(Schema.isGreaterThan(0))
    )
  ),
  statementTimeoutMs: Schema.optional(
    Schema.Int.pipe(
      Schema.annotate({
        description:
          "Milliseconds after which a request's statement is cancelled, on the primary and on every replica (DATABASE_STATEMENT_TIMEOUT_MS); migrations and backups are exempt",
        examples: [15_000],
      }),
      Schema.check(Schema.isGreaterThan(0))
    )
  ),
  replicaMaxLagSeconds: Schema.optional(
    Schema.Int.pipe(
      Schema.annotate({
        description:
          'A replica reporting a lag above this many seconds is left out until it catches up (DATABASE_REPLICA_MAX_LAG_SECONDS), a whole number from 1 to 60, 5 by default; a replica reporting none is taken as current. With replicas, what a page or a list shows may be this old; who may see it is always decided from the primary',
        examples: [5],
      }),
      Schema.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(60))
    )
  ),
  readYourWritesSeconds: Schema.optional(
    Schema.Int.pipe(
      Schema.annotate({
        description:
          'Seconds a caller who wrote keeps reading the primary, carried by a signed marker the caller holds (DATABASE_READ_YOUR_WRITES_SECONDS), a whole number from 1 to 300, 10 by default, and at least DATABASE_REPLICA_MAX_LAG_SECONDS',
        examples: [10],
      }),
      Schema.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(300))
    )
  ),
})

/** @public */
export type DatabaseReplicasEnv = Schema.Schema.Type<typeof DatabaseReplicasEnvSchema>
