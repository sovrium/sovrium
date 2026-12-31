/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { serverNow } from '@/domain/models/process-env/dev-clock'

/**
 * The event's time, read from this server's clock (`SOVRIUM_DEV_CLOCK` when it
 * is pinned) and never from the database's column default.
 *
 * Every window an event is read back through ends at this server's "now". A
 * PostgreSQL server on another machine keeps its own clock: one that runs ahead
 * would stamp an event after the end of the window opened right after it, and
 * the event would be missing from the list until that window caught up. SQLite
 * already stamps from this process, so both databases now record the same way.
 */
export const serverClockStamp = (): { readonly timestamp: Date } => ({
  timestamp: new Date(serverNow(process.env).getTime()),
})
