/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a grid column sorts and filters is the engine's call, made from the
 * type of the field it reads: a column sorts and filters when its field holds a
 * value that compares, and no config key asks for it or forbids it.
 *
 * These are the field types whose value does NOT compare. A `button` stores
 * nothing (it is an action); an attachment, a signature or a sheet is a file or
 * a document; rich text, JSON, an array and a map point have no order a reader
 * would recognise. A column over one of them draws a plain header: no sort
 * button, no `aria-sort`, no filter.
 *
 * Pure and import-free, so the grid island reads it without loading a schema.
 */
export const UNCOMPARABLE_FIELD_TYPES: readonly string[] = [
  'button',
  'json',
  'array',
  'single-attachment',
  'multiple-attachments',
  'rich-text',
  'geolocation',
  'signature',
  'sheet',
]

/**
 * Whether a column over a field of this type sorts and filters. A column whose
 * type is unknown (a system endpoint's row key, which declares none) compares.
 *
 * @param fieldType - The bound field's type, when the grid knows it.
 */
export const fieldTypeCompares = (fieldType: string | undefined): boolean =>
  fieldType === undefined || !UNCOMPARABLE_FIELD_TYPES.includes(fieldType)
