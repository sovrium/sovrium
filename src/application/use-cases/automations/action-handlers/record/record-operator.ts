/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { servingOwnTablesOnly } from './outside-table-refusal'
import { FILTERED, notingTableRead } from './read-notes'
import { inStepOrganization } from './step-organization'
import type { ActionHandler } from '../shared'

/**
 * What every record operator is wrapped in: it serves the app's own tables
 * only, inside the organisation its step names where the run serves them all.
 */

/** An operator that only reads. */
export const readingRecords = (handler: ActionHandler): ActionHandler =>
  servingOwnTablesOnly(inStepOrganization('reads', notingTableRead(handler)))

/** An operator that writes the records its step holds. */
export const writingRecords = (handler: ActionHandler): ActionHandler =>
  servingOwnTablesOnly(inStepOrganization('writes', handler))

/** An operator that writes the records a filter finds. */
export const writingFoundRecords = (handler: ActionHandler): ActionHandler =>
  writingRecords(notingTableRead(handler, FILTERED))
