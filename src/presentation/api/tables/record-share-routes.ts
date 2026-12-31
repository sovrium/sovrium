/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  handleListReceivedShares,
  handleListRecordShares,
  handleMintRecordShare,
  handleRemoveRecordShare,
} from './record-share-handlers'
import type { App } from '@/domain/models/app'
import type { Hono } from 'hono'

/**
 * The record-share routes. Registered AHEAD of the table middleware: a
 * recipient whose role cannot read the table must still reach her own share
 * (to leave it, or to share further at `full`), so each route judges the
 * caller itself, on the share programs, and answers every case it refuses
 * with the records 404. Signed-in callers only: `/api/tables/*` and
 * `/api/shares` both require a session before any route runs.
 */
export function chainRecordShareRoutes(honoApp: Hono, app: App): void {
  honoApp
    .get('/api/shares', (c) => handleListReceivedShares(c, app))
    .get('/api/tables/:tableId/records/:recordId/shares', (c) => handleListRecordShares(c, app))
    .post('/api/tables/:tableId/records/:recordId/shares', (c) => handleMintRecordShare(c, app))
    .delete('/api/tables/:tableId/records/:recordId/shares/:shareId', (c) =>
      handleRemoveRecordShare(c, app)
    )
}
