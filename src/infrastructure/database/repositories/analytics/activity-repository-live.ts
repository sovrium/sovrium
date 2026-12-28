/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { ActivityRepository } from '@/application/ports/repositories/analytics/activity-repository'
import { getActivityById } from '@/infrastructure/database/table-queries/activity-queries'
import {
  getRecordHistory,
  labelHistoryEntry,
} from '@/infrastructure/database/table-queries/query-helpers/activity-queries'
import { checkRecordExists } from '@/infrastructure/database/table-queries/query-helpers/record-validation-queries'
import { layerWithinOrganization } from '@/infrastructure/database/table-queries/statement/tenant-relation'

/**
 * Live implementation of ActivityRepository using activity-queries infrastructure
 *
 * Maps port method names to infrastructure function names.
 */
export const ActivityRepositoryLive = layerWithinOrganization(ActivityRepository, {
  getRecordHistory: (db, dialect) => (config) => getRecordHistory(db, dialect, config),
  checkRecordExists: (db, dialect) => (config) =>
    checkRecordExists({ client: db, dialect }, config),
  labelHistoryEntry: (db, dialect) => (config) => labelHistoryEntry(db, dialect, config),
  getActivityById: (db, dialect) => (activityId) =>
    getActivityById({ client: db, dialect }, activityId),
})
