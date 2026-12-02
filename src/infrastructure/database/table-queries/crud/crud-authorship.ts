/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/**
 * The authorship join of a trash read: the SELECT list naming the creator,
 * updater and deleter of each row, the LEFT JOINs onto the user table that
 * supply them, and the mapping that folds the flat columns into user objects.
 */

/**
 * Build SELECT field list for authorship columns
 */
export function buildAuthorshipSelectFields(authorshipColumns: {
  readonly hasCreatedBy: boolean
  readonly hasUpdatedBy: boolean
  readonly hasDeletedBy: boolean
}): readonly string[] {
  const createdByFields = authorshipColumns.hasCreatedBy
    ? [
        'created_by_user.id AS "createdByUserId"',
        'created_by_user.name AS "createdByUserName"',
        'created_by_user.email AS "createdByUserEmail"',
      ]
    : []

  const updatedByFields = authorshipColumns.hasUpdatedBy
    ? [
        'updated_by_user.id AS "updatedByUserId"',
        'updated_by_user.name AS "updatedByUserName"',
        'updated_by_user.email AS "updatedByUserEmail"',
      ]
    : []

  const deletedByFields = authorshipColumns.hasDeletedBy
    ? [
        'deleted_by_user.id AS "deletedByUserId"',
        'deleted_by_user.name AS "deletedByUserName"',
        'deleted_by_user.email AS "deletedByUserEmail"',
      ]
    : []

  return ['t.*', ...createdByFields, ...updatedByFields, ...deletedByFields]
}

/**
 * Build query with conditional JOINs for authorship tables
 */
export function buildAuthorshipJoins(
  dialect: Dialect,
  baseQuery: Readonly<ReturnType<typeof sql>>,
  authorshipColumns: {
    readonly hasCreatedBy: boolean
    readonly hasUpdatedBy: boolean
    readonly hasDeletedBy: boolean
  }
): Readonly<ReturnType<typeof sql>> {
  const authUser = dialect.sql.authTableRef('user')
  const queryWithCreatedBy = authorshipColumns.hasCreatedBy
    ? sql`${baseQuery} LEFT JOIN ${authUser} created_by_user ON t.created_by = created_by_user.id`
    : baseQuery

  const queryWithUpdatedBy = authorshipColumns.hasUpdatedBy
    ? sql`${queryWithCreatedBy} LEFT JOIN ${authUser} updated_by_user ON t.updated_by = updated_by_user.id`
    : queryWithCreatedBy

  const queryWithDeletedBy = authorshipColumns.hasDeletedBy
    ? sql`${queryWithUpdatedBy} LEFT JOIN ${authUser} deleted_by_user ON t.deleted_by = deleted_by_user.id`
    : queryWithUpdatedBy

  return queryWithDeletedBy
}

/** The account a pair of joined columns names, or none when the join found nobody. */
const authorOf = (
  id: unknown,
  name: unknown,
  email: unknown
):
  | { readonly id: string; readonly name: string | undefined; readonly email: string | undefined }
  | undefined =>
  id === null || id === undefined
    ? undefined
    : {
        id: id as string,
        name: name as string | undefined,
        // An account without an address (a guest's, one made by phone) reads with none.
        email: readableAddress(email as string | undefined) ?? undefined,
      }

/**
 * Transform row data to include user objects for authorship fields
 */
export function transformRowWithAuthorship(
  row: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> {
  const {
    createdByUserId,
    createdByUserName,
    createdByUserEmail,
    updatedByUserId,
    updatedByUserName,
    updatedByUserEmail,
    deletedByUserId,
    deletedByUserName,
    deletedByUserEmail,
    ...recordFields
  } = row
  const createdByUser = authorOf(createdByUserId, createdByUserName, createdByUserEmail)
  const updatedByUser = authorOf(updatedByUserId, updatedByUserName, updatedByUserEmail)
  const deletedByUser = authorOf(deletedByUserId, deletedByUserName, deletedByUserEmail)

  return {
    ...recordFields,
    ...(createdByUser ? { created_by_user: createdByUser } : {}),
    ...(updatedByUser ? { updated_by_user: updatedByUser } : {}),
    ...(deletedByUser ? { deleted_by_user: deletedByUser } : {}),
  }
}
