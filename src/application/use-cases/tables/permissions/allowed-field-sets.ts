/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import { forbiddenWriteFields } from '@/domain/models/app/tables/field-write-permission-service'
import type { FieldCaller } from './authorization-caller'
import type { Table } from '@/domain/models/app'

/**
 * The table's declared fields an `Allowed` caller may read, and may write — set
 * only when the door asked for them; absent, the door applies its own field
 * rules. Computed by the field-level evaluators every door already asks:
 * `isFieldReadableByCaller` and `forbiddenWriteFields`.
 */
export interface AllowedFields {
  readonly readableFields?: readonly string[]
  readonly writableFields?: readonly string[]
}

/** The field sets of an `Allowed` verdict, for a door that asked for them. */
export const fieldSetsOf = (
  table: Table,
  fields: FieldCaller | undefined,
  writes: boolean
): AllowedFields => {
  if (fields === undefined) return {}
  const { app, role, groups } = fields
  const names = table.fields.map((field) => field.name)
  const readableFields = names.filter((name) =>
    isFieldReadableByCaller(app, table.name, { role, groups }, name)
  )
  if (!writes) return { readableFields }
  const proposed = Object.fromEntries(names.map((name) => [name, true]))
  const refused = new Set(forbiddenWriteFields(app, table.name, { role, groups }, proposed))
  return { readableFields, writableFields: names.filter((name) => !refused.has(name)) }
}
