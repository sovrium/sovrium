/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { buildUserFilterConditions } from '@/infrastructure/database/table-queries/query-helpers/aggregation-helpers'
import type { TenantDialect } from './statement/tenant-relation'
import type { RowLevelFilterNode } from '@/domain/models/app/tables/row-level-evaluator-service'

/**
 * A bucket's download condition as a WHERE condition over the file catalogue.
 *
 * The condition arrives as the records list projects a table's read rule for
 * one reader, its leaves naming the four fields a file condition reads. It is
 * compiled by the records query's own compiler (`buildUserFilterConditions`:
 * every column validated and written as an identifier, every value bound),
 * over the catalogue rows presented under those four names. That
 * presentation IS the column map: `uploadedBy` is `uploaded_by_id`,
 * `mimeType` is `mime_type`, `key` is `key`, and `folder` is the first
 * segment of the key, empty (`NULL`) when the key holds no `/`, as
 * `folderOfKey` reads it in memory. A row whose field is `NULL` satisfies no
 * comparison, `neq` included, on both sides.
 */
export const bucketFileRuleCondition = (
  dialect: TenantDialect,
  bucket: string,
  rule: RowLevelFilterNode
): SQL => {
  const files = fileStorageMetadataTable()
  const slash =
    dialect.kind === 'sqlite' ? sql`instr(${files.key}, '/')` : sql`strpos(${files.key}, '/')`
  const folder = sql`CASE WHEN ${slash} > 0 THEN substr(${files.key}, 1, ${slash} - 1) END`
  const [predicate = sql`(1 = 0)`] = buildUserFilterConditions(dialect, {
    and: [rule],
  })
  const id = sql.identifier('id')
  const facts = sql`SELECT ${files.id} AS ${id}, ${files.key} AS ${sql.identifier('key')}, ${files.uploadedById} AS ${sql.identifier('uploadedBy')}, ${files.mimeType} AS ${sql.identifier('mimeType')}, ${folder} AS ${sql.identifier('folder')} FROM ${files} WHERE ${files.bucket} = ${bucket}`
  return sql`${files.id} IN (SELECT ${id} FROM (${facts}) AS ${sql.identifier('bucket_file_facts')} WHERE ${predicate})`
}
