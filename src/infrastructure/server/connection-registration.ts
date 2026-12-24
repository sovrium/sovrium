/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { runSeedAllConnectionDefinitions } from '@/infrastructure/connections/connection-definition-seeder'
import type { App } from '@/domain/models/app'

/**
 * Register the config's connections in the database, as a start does.
 *
 * A step bound to a connection checks, before it builds a header, that the
 * connection still exists in `system.connections`: that check is what refuses
 * a run whose connection has been deleted. A start writes those rows (name,
 * provider and type, never a credential). A host command that runs steps on a
 * database no server has started on, such as `sovrium automations test`, has
 * to write them too, or every connection-bound step reads as deleted.
 *
 * The same idempotent upsert the start runs, with the start's tolerance: a
 * failure is logged and never stops the command, because the start does not
 * stop on it either.
 */
export const registerConfigConnections = (app: App): Promise<void> =>
  runSeedAllConnectionDefinitions({ connections: app.connections })
