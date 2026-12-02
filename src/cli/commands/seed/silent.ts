/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { withActivityLogSilenced } from '@/domain/models/app/tables/activity-change-service'
import type { App } from '@/domain/models/app'

/**
 * The app with every table's record writes kept out of the activity log.
 * Seeding is an operator loading data, not a sequence of business events, so
 * no run of the seeder — this command in any mode, with or without `--request`
 * or `--as`, `sovrium import --apply`, or an `app/seed` step — leaves an
 * activity-log entry for a row it writes; a nightly reload would otherwise
 * bury what people actually did. The mark is the engine's own: no config can
 * set it.
 */
export const silenced = (app: Readonly<App>): App => withActivityLogSilenced(app)
