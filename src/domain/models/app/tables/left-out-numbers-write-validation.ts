/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bound on the JSON a record write holds: the objects of its JSON values,
 * added up over every field and every row of the one write, may leave out only
 * so many whole numbers (`values-left-out-numbers.ts`). A text and a structure
 * count alike, since a field that keeps JSON reads a text back as JSON: what
 * was stored reads back as it was written.
 *
 * Only the fields that keep JSON are looked at, so a write naming none of them
 * costs one pass over the table's fields. A `sheet` is not one of them here:
 * its document is the engine's own, its cells keyed by address, and a value a
 * client writes there is refused whatever it holds.
 */

import { createValuesLeftOutCount } from '@/domain/kernel/format/values-left-out-numbers'
import { TEXT_STORED_JSON_FIELD_TYPES } from './stored-json-service'
import { isUserListField } from './user-list-field-service'
import type { FieldFormatViolation } from './record-write-values-validation'

/** Minimal structural shape this module needs from a table's field list. */
type FieldDeclaration = {
  readonly name: string
  readonly type: string
  readonly allowMultiple?: unknown
}

/** The sentence refusing a write whose JSON leaves out too many whole numbers. */
export const leftOutNumbersMessage = (field: string): string =>
  `Field '${field}' holds JSON whose objects leave out too many whole numbers. Send it in smaller parts.`

/**
 * The field types that keep JSON beside {@link TEXT_STORED_JSON_FIELD_TYPES}: a
 * single file, kept as its key or as a JSON description of the file, and the
 * answers of AI held as JSON, which a write reads as JSON to compare them.
 */
const OTHER_JSON_FIELD_TYPES: ReadonlySet<string> = new Set([
  'single-attachment',
  'ai-extract',
  'ai-tag',
  'ai-sentiment',
])

/**
 * Whether what a caller writes to `field` is kept as JSON, or read back as JSON
 * when it is text. A field type stored as JSON or as a list that is missing
 * here fails `sql-type-mappings.test.ts`, which walks every type of the schema.
 */
export const keepsWrittenJson = (field: FieldDeclaration): boolean =>
  field.type !== 'sheet' &&
  (TEXT_STORED_JSON_FIELD_TYPES.has(field.type) ||
    OTHER_JSON_FIELD_TYPES.has(field.type) ||
    isUserListField(field))

/** The JSON texts a value brings: itself, or the items of an `array` field, each read as JSON on its own. */
const textsOf = (field: FieldDeclaration, value: unknown): readonly string[] => {
  if (typeof value === 'string') return [value]
  return field.type === 'array' && Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

/**
 * The value with which one write's JSON passes the bound, its field and the
 * position of its row; `undefined` when the whole write stays within it.
 */
export const findLeftOutNumbersViolation = (
  tableFields: readonly FieldDeclaration[],
  rows: readonly Readonly<Record<string, unknown>>[]
): (FieldFormatViolation & { readonly index: number }) | undefined => {
  const fields = tableFields.filter(keepsWrittenJson)
  if (fields.length === 0) return undefined
  const count = createValuesLeftOutCount()
  const passes = (field: FieldDeclaration, value: unknown): boolean =>
    count.takeStructure(value) || textsOf(field, value).some(count.takeText)
  const over = rows
    .flatMap((row, index) =>
      fields
        .filter((field) => Object.hasOwn(row, field.name))
        .map((field) => ({ field, index, value: row[field.name] }))
    )
    .find(({ field, value }) => passes(field, value))
  return over === undefined
    ? undefined
    : {
        field: over.field.name,
        message: leftOutNumbersMessage(over.field.name),
        index: over.index,
      }
}
