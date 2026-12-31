/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SYSTEM_BUCKET_NAME } from './buckets/bucket-identity'
import {
  fileColumnOf,
  type FiledFormShape,
  type FiledTables,
} from './forms/form-file-column-service'

/**
 * The bucket the files of a form's `question` go to: the one the column it
 * fills names, else the built-in `system` one, where whoever reads the record
 * looks for a file of that column (`resolveFieldBucket`). No column says where
 * the files of a question filling none belong: they go to the app's first
 * bucket, else to `system`.
 */
export const resolveFormBucket = (
  app: {
    readonly tables?: FiledTables
    readonly buckets?: readonly { readonly name: string }[] | undefined
  },
  form: FiledFormShape,
  question: string
): string => {
  const column = fileColumnOf(form, app.tables, question)
  return (column === undefined ? app.buckets?.[0]?.name : column.bucket) || SYSTEM_BUCKET_NAME
}
