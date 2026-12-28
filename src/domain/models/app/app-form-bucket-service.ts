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
 * fills declares, else the app's first bucket, else the built-in `system` one.
 */
export const resolveFormBucket = (
  app: {
    readonly tables?: FiledTables
    readonly buckets?: readonly { readonly name: string }[] | undefined
  },
  form: FiledFormShape,
  question: string
): string => {
  const declared = fileColumnOf(form, app.tables, question)?.bucket
  return declared || (app.buckets?.[0]?.name ?? SYSTEM_BUCKET_NAME)
}
