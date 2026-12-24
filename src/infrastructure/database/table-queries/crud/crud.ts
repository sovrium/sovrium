/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// Re-export all CRUD operations from modular files
export { listRecords, computeAggregations, getRecord } from './crud-read'
export { listTrash } from './crud-trash'
export { computeGroupedAggregations } from './crud-group'
export { readDayWindow } from './crud-day-window'
export { createRecord, updateRecord, deleteRecord, permanentlyDeleteRecord } from './crud-write'
export { restoreRecord } from './crud-restore'
