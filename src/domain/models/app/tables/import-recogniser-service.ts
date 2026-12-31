/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The fields an import compares records by: which one recognises a row, and
 * how a database reads the value of each.
 */

import { recordTitleFields } from './record-title-service'
import { NUMBER_FIELD_TYPES } from './stored-value-service'

/** How a stored value is looked up in a set: as a text, a number, a day or a record's key. */
export type StoredReading = 'text' | 'number' | 'day' | 'key'

interface FieldEntry {
  readonly name: string
  readonly type: string
  readonly unique?: unknown
  readonly relationType?: unknown
}

const TEXT_TYPES: ReadonlySet<string> = new Set([
  'single-line-text',
  'long-text',
  'email',
  'url',
  'phone-number',
  'single-select',
  'barcode',
])

/** The kinds of link that store one key in the record's own column. */
const SINGLE_LINKS: ReadonlySet<unknown> = new Set(['many-to-one', 'one-to-one', undefined])

/** How the values of `field` are looked up, or `undefined` for a value no set can hold. */
export const storedReadingOf = (field: FieldEntry): StoredReading | undefined => {
  if (TEXT_TYPES.has(field.type)) return 'text'
  if (NUMBER_FIELD_TYPES.has(field.type) && field.type !== 'count') return 'number'
  if (field.type === 'date') return 'day'
  return field.type === 'relationship' && SINGLE_LINKS.has(field.relationType) ? 'key' : undefined
}

/** Whether a field is recognised as a name is: case, accents, spaces and signs aside. */
export const isReadAsName = (field: FieldEntry): boolean => field.type === 'single-line-text'

/**
 * The field that recognises a row: the one the reader chose, else the first
 * the app keeps unique that the file fills, else the first the file fills
 * among those that name a record. `undefined` when there is none.
 *
 * @param usable - the fields the file fills whose value the reader may compare
 */
export const recogniserOf = <F extends FieldEntry>(
  fields: readonly F[],
  usable: ReadonlySet<string>,
  chosen?: string
): F | undefined => {
  const candidates = fields.filter(
    (field) => usable.has(field.name) && storedReadingOf(field) !== undefined
  )
  if (chosen !== undefined) return candidates.find((field) => field.name === chosen)
  const [title] = recordTitleFields(candidates)
  return (
    candidates.find((field) => field.unique === true) ??
    candidates.find((field) => field.name === title)
  )
}
