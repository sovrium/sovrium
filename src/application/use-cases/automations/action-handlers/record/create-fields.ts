/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { buildCreateAuthorshipOverrides } from '@/domain/models/app/tables/authorship-fields'
import { storedValuesIn } from '@/domain/models/app/tables/user-list-field-service'
import type { App } from '@/domain/models/app'

/**
 * The fields an automation step creates a row with: its values in their stored
 * form (an empty or blank date read as "no date", `null`), then the actor's
 * authorship stamps. `createRecordProgram` puts values in that form too, but
 * last: the run's write journal, the value checks and the business rules read
 * them before it, so a templated `{{trigger.data.due}}` that resolved to `''`
 * must already be "no date" here.
 */
export const automationCreateFields = (
  app: App,
  tableName: string,
  fields: Readonly<Record<string, unknown>>,
  actorId: string
): Readonly<Record<string, unknown>> => ({
  ...storedValuesIn(app.tables, tableName, fields),
  ...buildCreateAuthorshipOverrides(app.tables, tableName, actorId),
})
