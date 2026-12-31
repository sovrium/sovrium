/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { outsideTablesOf, withOwnTablesOnly } from '@/domain/models/app/tables/source-service'
import { initializeSchema } from './schema-initializer'
import type { App } from '@/domain/models/app'
import type { AuthoredTableIds } from '@/domain/models/app/tables/authored-table-ids-service'

/**
 * The schema of the tables the app stores, and of none whose rows live in an
 * outside database: those are named to the migration, with their connection,
 * so a table the app stored that now declares a `source` refuses the start
 * rather than being dropped.
 */
export const initializeOwnSchema = (
  app: App,
  options: { readonly authoredTableIds?: AuthoredTableIds; readonly ephemeral?: boolean }
) =>
  initializeSchema(withOwnTablesOnly(app), {
    authoredTableIds: options.authoredTableIds,
    // A server builds the derived indexes once it listens (on PostgreSQL); a
    // render-and-exit command (`ephemeral`) builds them here, before it exits.
    derivedIndexesAfterListen: options.ephemeral !== true,
    outsideTables: outsideTablesOf(app.tables).map((table) => ({
      name: table.name,
      connection: table.source.connection,
    })),
  })
