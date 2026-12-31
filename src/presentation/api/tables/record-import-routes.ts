/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { checkImportRoute } from './record-import-check-handlers'
import { importColumnsRoute } from './record-import-columns-handlers'
import { importRecordsRoute } from './record-import-handlers'
import type { App } from '@/domain/models/app'
import type { Hono } from 'hono'

/** The import of a file: what its columns are, what it would do, then its rows. */
export function chainImportRoutesMethods(honoApp: Hono, app: App): void {
  honoApp
    .post('/api/tables/:tableId/records/import/columns', importColumnsRoute(app))
    .post('/api/tables/:tableId/records/import/check', checkImportRoute(app))
    .post('/api/tables/:tableId/records/import', importRecordsRoute(app))
}
