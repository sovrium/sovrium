/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { hiddenWriteNames } from '@/domain/models/app/tables/field-name-write-validation'
import type { App } from '@/domain/models/app'
import type { FieldWriter } from '@/domain/models/app/tables/field-write-permission-service'

/**
 * Check if user has permission to write to specific fields
 *
 * Returns the names the caller is answered for as fields she may not write
 * (`hiddenWriteNames`): the fields the shared rule refuses her
 * (`forbiddenWriteFields` — a field she may not read is writable only through
 * an explicit `write` grant; an admin-equivalent role bypasses it), a computed
 * field she may not read, and, on a table holding a field she may neither read
 * nor write, a name the table does not declare — so every door answers that
 * name exactly as it answers a field she may not write.
 *
 * @param app - Application configuration
 * @param tableName - Name of the table
 * @param writer - The caller's role and groups
 * @param fields - Fields being updated
 * @returns Array of field names user cannot write to (empty if all allowed)
 */
export function validateFieldWritePermissions(
  app: App,
  tableName: string,
  writer: FieldWriter,
  fields: Readonly<Record<string, unknown>>
): readonly string[] {
  return hiddenWriteNames(app, tableName, writer, fields)
}
