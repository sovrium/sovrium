/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a record names a stored file, as a statement asks it and as its answer
 * reads: an attachment by its cell, a rich text by the addresses written in it.
 */

import { sql, type SQL } from 'drizzle-orm'
import { bucketFileKeysIn, parseBucketFileUrl } from '@/domain/kernel/url/bucket-file-url'
import { keysInCell } from './table-queries/query-helpers/file-reference-helpers'
import type { FileNamingColumns } from '@/domain/models/app/tables/file-naming-columns-service'

/** What every address of a stored file holds, whichever bucket serves it. */
const FILE_ADDRESS = '%/api/buckets/%'

/** The columns a statement reads the names from, and which rows may hold one; `undefined` for none. */
export const fileNamingSelection = ({
  attachments,
  texts,
}: FileNamingColumns): { readonly columns: SQL; readonly holdsOne: SQL } | undefined =>
  attachments.length + texts.length === 0
    ? undefined
    : {
        columns: sql.join(
          [...attachments, ...texts].map((column) => sql.identifier(column)),
          sql`, `
        ),
        holdsOne: sql`(${sql.join(
          [
            ...attachments.map((column) => sql`${sql.identifier(column)} IS NOT NULL`),
            ...texts.map((column) => sql`${sql.identifier(column)} LIKE ${FILE_ADDRESS}`),
          ],
          sql` OR `
        )})`,
      }

/** The keys the cells of one row name: compare them with keys that exist. */
export const fileKeysOfRow = (
  { attachments, texts }: FileNamingColumns,
  row: Readonly<Record<string, unknown>>
): readonly string[] => [
  ...attachments
    .flatMap((column) => keysInCell(row[column]))
    .map((key) => parseBucketFileUrl(key)?.key ?? key),
  ...texts.flatMap((column) => bucketFileKeysIn(String(row[column] ?? ''))),
]
