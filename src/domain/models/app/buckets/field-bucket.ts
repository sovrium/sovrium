/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { App } from '@/domain/models/app'

/**
 * Field types that accept a column-level `bucket` binding: the two attachment
 * types, and `signature`, whose image is stored in its field's bucket.
 *
 * The test-only `'attachment'` alias is deliberately absent: it is parsed as
 * `UnknownFieldSchema` and therefore carries no `bucket` property, so it can
 * only ever resolve to its caller's fallback.
 *
 * Exported because a second question needs the same list: `appUsesStorage`
 * asks whether an app can put a byte in storage AT ALL, and one of the three
 * ways it can is a column of one of these types. Two lists that had to agree
 * about which columns are attachments could not be kept in step by review.
 */
export const BUCKET_BOUND_FIELD_TYPES: ReadonlySet<string> = new Set([
  'single-attachment',
  'multiple-attachments',
  'signature',
])

/**
 * Resolve the storage bucket DECLARED on a table column.
 *
 * Returns the column's `bucket` value, or `undefined` when the table/column
 * is unknown, the column is not of a bucket-bindable type, or the
 * `bucket` prop was omitted.
 *
 * ── Why this returns `undefined` instead of a fallback ────────────────────
 * A caller may need to tell a bucket the column names from one it does not
 * (a shared record's answer leaves out the files of the second). Every caller
 * that WRITES or READS a column's file falls back to the built-in `system`
 * bucket, a form that submits to the column and a `file-preview` that draws it
 * included: whoever reads the record looks there. Never
 * fall back to the app's first declared bucket: it was made for something
 * else, and no reader of the record would find the file in it.
 *
 * Only a form question bound to NO column takes the first declared bucket
 * (`resolveFormBucket`), since no column says where its files belong.
 */
export const resolveFieldBucket = (
  app: Readonly<App>,
  tableName: string,
  fieldName: string
): string | undefined => {
  const table = app.tables?.find((t) => t.name === tableName)
  const field = table?.fields.find((f) => f.name === fieldName)
  if (!field || !BUCKET_BOUND_FIELD_TYPES.has(field.type)) return undefined
  const { bucket } = field as { readonly bucket?: unknown }
  return typeof bucket === 'string' && bucket.length > 0 ? bucket : undefined
}
