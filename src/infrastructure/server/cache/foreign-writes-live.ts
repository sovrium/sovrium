/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { ForeignWrites } from '@/application/ports/services/foreign-writes'
import { parseDatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import { PostgresForeignWritesLive } from './foreign-writes-postgres-live'
import { SqliteForeignWritesLive } from './foreign-writes-sqlite'

/**
 * What a server's runtime knows of the writes other processes make to its
 * database, on the engine it runs: SQLite's `data_version` probe, or the
 * PostgreSQL listener with its heartbeat (its connection counted against
 * `DATABASE_POOL_MAX`, opened only when the budget holds it, released with
 * the runtime). Chosen when the runtime is built, from the environment of
 * that boot.
 *
 * Only a server's own boot installs it (`atServerBoot`): a CLI verb, a static
 * build or a unit test builds a runtime with the port's default, which runs
 * nothing and trusts no kept answer.
 */
export const foreignWritesLayerFor = (host: { readonly atServerBoot?: boolean }) =>
  host.atServerBoot === true
    ? Layer.unwrap(
        Effect.sync(() =>
          parseDatabaseDialectConfig(process.env).dialect === 'postgres'
            ? PostgresForeignWritesLive
            : SqliteForeignWritesLive
        )
      )
    : Layer.succeed(ForeignWrites, ForeignWrites.defaultValue())
