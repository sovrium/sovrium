/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { languageMergesIn } from '@/domain/models/app/tables/translatable-write-service'
import { storedValuesIn } from '@/domain/models/app/tables/user-list-field-service'
import type { App } from '@/domain/models/app'

/** A written row in its stored form (`storedValuesIn`), as a single write stores it. */
export const storedFieldsOf = (
  fields: Readonly<Record<string, unknown>>,
  app: App | undefined,
  tableName: string
): Readonly<Record<string, unknown>> =>
  languageMergesIn(app, tableName, storedValuesIn(app?.tables, tableName, fields))

/** A batch update entry whose fields are in their stored form ({@link storedFieldsOf}). */
export const withStoredFields = <R extends { readonly fields?: Record<string, unknown> }>(
  record: R,
  app: App | undefined,
  tableName: string
): R =>
  record.fields === undefined
    ? record
    : { ...record, fields: { ...storedFieldsOf(record.fields, app, tableName) } }
