/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isAttachmentFieldType } from './field-type-classifier-service'

/**
 * The columns of a table by which its records name stored files: an attachment
 * cell holds the file, a rich text shows it by its address.
 */
export interface FileNamingColumns {
  readonly attachments: readonly string[]
  readonly texts: readonly string[]
}

/** A table whose records may name files. */
export interface FileNamingTable {
  readonly name: string
  readonly files: FileNamingColumns
}

/** The columns of `fields` that name stored files, in declared order. */
export const fileNamingColumnsOf = (
  fields: readonly { readonly name: string; readonly type: string }[] | undefined
): FileNamingColumns => {
  const namesOf = (accepts: (type: string) => boolean): readonly string[] =>
    (fields ?? []).filter(({ type }) => accepts(type)).map(({ name }) => name)
  return {
    attachments: namesOf(isAttachmentFieldType),
    texts: namesOf((type) => type === 'rich-text'),
  }
}
