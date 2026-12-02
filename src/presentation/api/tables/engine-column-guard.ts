/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readonlyFieldWriteMessage } from '@/domain/models/app/tables/computed-field-write-validation'
import {
  engineKeptWriteName,
  type EngineWrite,
} from '@/domain/models/app/tables/field-name-write-validation'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * Refuse a write naming a column the engine keeps (`engineKeptWriteName`):
 * `400`, `VALIDATION_ERROR`, "Cannot write to readonly field '<name>'", for
 * the whole request, so none of it is written.
 *
 * The ONE refusal every records-API write road asks first, before any field
 * permission and before the rule on undeclared names: a create, a batch
 * create, an import (`create`, `skip`, `overwrite`), both branches of an
 * upsert, a `PATCH`, the edit form, a batch update and bulk-update. It is
 * judged for the request's caller: a field the table declares under such a
 * name counts only when she may read or write it, so a field hidden from her
 * is answered as no field at all.
 */
export function refuseEngineKeptColumns(
  c: Context,
  app: App,
  payloads: ReadonlyArray<Readonly<Record<string, unknown>>>,
  write: EngineWrite
): Response | undefined {
  const { tableName, userRole, userGroups } = getTableContext(c)
  const writer = { role: userRole, groups: userGroups }
  const attempted = engineKeptWriteName({ app, tableName, writer }, payloads, write)
  if (attempted === undefined) return undefined
  return c.json(
    { success: false, message: readonlyFieldWriteMessage(attempted), code: 'VALIDATION_ERROR' },
    400
  )
}
