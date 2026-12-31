/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a migration has something to record. A table whose correction waits
 * on a column that holds values is sent through the whole migration at every
 * start, which leaves it as it was: with the config unchanged too, a history
 * row would say, once per start, that something had been migrated.
 */

import { Effect } from 'effect'
import { generateSchemaChecksum, getStoredChecksum } from './migration-audit-trail'
import type { SQLExecutionError, TransactionLike } from '../sql/sql-execution'
import type { TableOutcome } from '../table-operations'
import type { App } from '@/domain/models/app'

/** Whether all a migration met is a correction still waiting: one table or more, and none changed. */
export const onlyStoodAside = (outcomes: readonly TableOutcome[]): boolean =>
  outcomes.includes('stood-aside') && !outcomes.includes('changed')

/** Whether to add a history row. Asked before the checksum of this config is stored. */
export const migrationIsWorthRecording = (
  tx: TransactionLike,
  app: App,
  outcomes: readonly TableOutcome[]
): Effect.Effect<boolean, SQLExecutionError> =>
  onlyStoodAside(outcomes)
    ? Effect.map(getStoredChecksum(tx), (stored) => stored !== generateSchemaChecksum(app))
    : Effect.succeed(true)
