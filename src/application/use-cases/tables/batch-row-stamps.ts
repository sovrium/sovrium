/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isGuestSession, SYSTEM_USER_ID } from '@/domain/models/app/auth/guest-session'
import {
  buildCreateAuthorshipOverrides,
  buildUpdateAuthorshipOverrides,
  withoutAuthorshipPersonWrites,
  buildCurrentUserDefaults,
} from '@/domain/models/app/tables/authorship-fields'
import { storedFieldsOf, withStoredFields } from './batch-stored-fields'
import type { App } from '@/domain/models/app'

/**
 * The rows a batch create writes, with what a single create adds to each
 * (`write-record-programs.ts`): an empty date sent as `NULL`, a `user` field
 * defaulting to `$currentUser` filled with the caller where the row leaves it
 * empty (a guest or the system actor is no person), and every
 * `created-by`/`updated-by`-typed field stamped BY NAME with the actor. The
 * infra fills only the literal `created_by`/`updated_by` columns, so without
 * the stamp a custom-named author column (NOT NULL under auth) refused every
 * batch row. A guest stamps nothing.
 */
export const stampBatchCreateRows = (
  userId: string,
  app: App | undefined,
  tableName: string,
  recordsData: readonly Readonly<Record<string, unknown>>[]
): readonly Record<string, unknown>[] => {
  const dated = recordsData.map((fields) => storedFieldsOf(fields, app, tableName))
  if (isGuestSession(userId)) return dated
  const overrides = buildCreateAuthorshipOverrides(app?.tables, tableName, userId)
  return dated.map((fields) => ({
    ...fields,
    ...(userId === SYSTEM_USER_ID
      ? {}
      : buildCurrentUserDefaults(app?.tables, tableName, userId, fields)),
    ...overrides,
  }))
}

/**
 * The rows a batch update writes, with what a single update adds to each: an
 * empty date sent as `NULL`, and every `updated-by`-typed field re-stamped BY
 * NAME with the actor. The infra re-stamps only the literal `updated_by`
 * column, so without it a custom-named editor column kept the previous
 * writer. A guest stamps nothing.
 */
export const stampBatchUpdateRows = <R extends { readonly fields?: Record<string, unknown> }>(
  userId: string,
  app: App | undefined,
  tableName: string,
  recordsData: readonly R[]
): readonly R[] => {
  // A change never writes who made, changed or deleted the record.
  const dated = recordsData.map((record) => {
    const stored = withStoredFields(record, app, tableName)
    return stored.fields === undefined
      ? stored
      : {
          ...stored,
          fields: { ...withoutAuthorshipPersonWrites(app?.tables, tableName, stored.fields) },
        }
  })
  if (isGuestSession(userId)) return dated
  const overrides = buildUpdateAuthorshipOverrides(app?.tables, tableName, userId)
  if (Object.keys(overrides).length === 0) return dated
  return dated.map((record) =>
    record.fields === undefined ? record : { ...record, fields: { ...record.fields, ...overrides } }
  )
}
