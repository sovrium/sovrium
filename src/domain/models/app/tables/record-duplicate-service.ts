/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a duplicate copies: the pure half of `POST /records/:id/duplicate`.
 *
 * A copy carries the value of every field its caller may read unmasked AND may
 * write on a create. Nothing the engine stamps or computes is copied (a new
 * value is drawn or recomputed), nor anything that would give a file or a
 * signature two owners. A field the caller may not read is left as a create
 * omitting it leaves it, so a value she cannot see never moves into a record
 * she owns.
 */

import { unmaskedFieldReader } from './field-read-filter-service'
import { forbiddenWriteFields, type FieldWriter } from './field-write-permission-service'
import { isReadonlyComputedFieldType } from './fields/field'
import { isAiComputeFieldType } from './fields/field-types/ai/ai-field-types'
import { SYSTEM_STAMPED_FIELD_TYPES } from './fields/field-types/catalog'
import { findTableByName } from './table-lookup-service'
import { uniqueFieldSetsOf } from './unique-collision-visibility-service'
import { isWriteOnlyField } from './write-only-field-service'
import type { App } from '@/domain/models/app'

/** The most child rows one duplicate copies, counted over the rows its caller may read. */
export const MAX_DUPLICATE_CHILD_ROWS = 500

/** The refusal past {@link MAX_DUPLICATE_CHILD_ROWS}. */
export const DUPLICATE_CHILD_ROWS_REFUSAL = `A record can be duplicated with at most ${MAX_DUPLICATE_CHILD_ROWS} child records`

/** Field kinds a copy never carries, beyond the computed and stamped ones. */
const NEVER_COPIED_TYPES: ReadonlySet<string> = new Set([
  'single-attachment',
  'multiple-attachments',
  'signature',
  'button',
  // A sheet is written by batches of operations only: a copy starts with an empty document.
  'sheet',
])

/** The fields a duplicate copies, split by where their value is read. */
export interface CopiedFields {
  /** Fields whose value is a column of the stored row. */
  readonly columns: readonly string[]
  /** Many-to-many fields: their links are read from the junction, narrowed to her reach. */
  readonly manyToMany: readonly string[]
}

interface FieldShape {
  readonly name: string
  readonly type: string
  readonly relationType?: unknown
}

/** Whether a field of this kind ever carries a value into a copy. */
const isCopiableKind = (field: FieldShape): boolean =>
  !isReadonlyComputedFieldType(field.type) &&
  !SYSTEM_STAMPED_FIELD_TYPES.has(field.type) &&
  !isAiComputeFieldType(field.type) &&
  !NEVER_COPIED_TYPES.has(field.type) &&
  // A one-to-many relationship holds nothing of its own.
  !(field.type === 'relationship' && field.relationType === 'one-to-many')

/**
 * The fields of `tableName` a duplicate made by `caller` copies: each one she
 * may read unmasked and may write on a create, of a kind a copy carries.
 */
export const copiedFieldsOf = (app: App, tableName: string, caller: FieldWriter): CopiedFields => {
  const fields = (findTableByName(app.tables, tableName)?.fields ?? []) as readonly FieldShape[]
  const readsWhole = unmaskedFieldReader(app, tableName, caller)
  const copied = fields.filter(
    (field) =>
      isCopiableKind(field) &&
      !isWriteOnlyField(app, tableName, field.name) &&
      readsWhole(field.name) &&
      forbiddenWriteFields(app, tableName, caller, { [field.name]: undefined }).length === 0
  )
  const isManyToMany = (field: FieldShape) =>
    field.type === 'relationship' && field.relationType === 'many-to-many'
  return {
    columns: copied.filter((field) => !isManyToMany(field)).map((field) => field.name),
    manyToMany: copied.filter(isManyToMany).map((field) => field.name),
  }
}

/**
 * The fields a duplicate copies into a child record of `link.table`: those
 * {@link copiedFieldsOf} names, less the link (which the write points at the
 * copy) and every field held unique on its own (its own `unique`, or a
 * one-field top-level `unique` entry), which is left as a
 * create omitting it leaves it, since a child's values cannot be replaced in
 * the request and a copied unique value would always collide.
 */
export const childCopiedFieldsOf = (
  app: App,
  link: DuplicateChildLink,
  caller: FieldWriter
): CopiedFields => {
  const table = findTableByName(app.tables, link.table)
  // Held unique on its own: a field's `unique` or a one-field top-level `unique`.
  const uniqueAlone =
    table === undefined
      ? []
      : uniqueFieldSetsOf(table).flatMap((set) => (set.length === 1 ? set : []))
  const left = new Set([link.field, ...uniqueAlone])
  const copied = copiedFieldsOf(app, link.table, caller)
  return {
    columns: copied.columns.filter((name) => !left.has(name)),
    manyToMany: copied.manyToMany.filter((name) => !left.has(name)),
  }
}

/** The values of `names` a row holds, a key it lacks left out. */
export const pickCopiedValues = (
  row: Readonly<Record<string, unknown>>,
  names: readonly string[]
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    names.filter((name) => Object.hasOwn(row, name)).map((name) => [name, row[name]])
  )

/** One `children` entry of a duplicate. */
export interface DuplicateChildLink {
  readonly table: string
  readonly field: string
}

/** Whether `link.field` is a many-to-one relationship of `link.table` pointing at `tableName`. */
export const isChildLinkTo = (app: App, tableName: string, link: DuplicateChildLink): boolean => {
  const field = (findTableByName(app.tables, link.table)?.fields ?? []).find(
    (candidate) => candidate.name === link.field
  ) as (FieldShape & { readonly relatedTable?: unknown }) | undefined
  return (
    field !== undefined &&
    field.type === 'relationship' &&
    field.relationType === 'many-to-one' &&
    field.relatedTable === tableName
  )
}

/** The refusal of the first `children` entry that is not a link to `tableName`, if any. */
export const childLinkRefusal = (
  app: App,
  tableName: string,
  children: readonly DuplicateChildLink[]
): string | undefined => {
  const index = children.findIndex((link) => !isChildLinkTo(app, tableName, link))
  const link = children[index]
  return link === undefined
    ? undefined
    : `children[${index}]: "${link.table}.${link.field}" is not a link to this table`
}
