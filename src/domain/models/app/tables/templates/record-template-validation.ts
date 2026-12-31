/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rules `tables[].templates` must satisfy that need the table's fields,
 * or another table's: run by `AppSchema` (`validateAppDeclarations`), so
 * `sovrium validate` and `sovrium start` refuse the same config with the same
 * sentence. The shapes the schema alone decides (a name, a cron, a time zone,
 * the child-record ceiling) are refused by the schema.
 */

import { isReadonlyComputedFieldType } from '../fields/field'
import { isAiComputeFieldType } from '../fields/field-types/ai/ai-field-types'
import { SYSTEM_STAMPED_FIELD_TYPES } from '../fields/field-types/catalog'
import { TEMPLATE_TOKENS } from './record-template-service'
import type { RecordTemplate } from './record-template'

/** A field, as far as a template value is judged against it. */
interface FieldLike {
  readonly name: string
  readonly type: string
  readonly options?: unknown
  readonly relatedTable?: unknown
  readonly relationType?: unknown
}

/** A table, as far as its templates are judged. */
interface TableLike {
  readonly name: string
  readonly fields: readonly FieldLike[]
  readonly templates?: readonly RecordTemplate[] | undefined
}

/** Whether a field holds a value a template may set. */
const isSettable = (field: FieldLike): boolean =>
  !isReadonlyComputedFieldType(field.type) &&
  !SYSTEM_STAMPED_FIELD_TYPES.has(field.type) &&
  !isAiComputeFieldType(field.type)

/** The field kind each token may be written to. */
const TOKEN_FIELD_TYPES: Readonly<Record<string, ReadonlySet<string>>> = {
  [TEMPLATE_TOKENS.currentUser]: new Set(['user']),
  [TEMPLATE_TOKENS.today]: new Set(['date']),
  [TEMPLATE_TOKENS.now]: new Set(['datetime']),
}

/** The option values a one-of field declares, when they are plain strings. */
const declaredOptions = (field: FieldLike): readonly string[] | undefined => {
  if (field.type !== 'single-select' && field.type !== 'status') return undefined
  const options = Array.isArray(field.options) ? (field.options as readonly unknown[]) : []
  return options.every((option) => typeof option === 'string')
    ? (options as readonly string[])
    : undefined
}

/** Why `value` is refused on `field`, or `undefined` when a create would take it. */
const valueRefusal = (field: FieldLike, value: unknown): string | undefined => {
  const tokenTypes = typeof value === 'string' ? TOKEN_FIELD_TYPES[value] : undefined
  if (tokenTypes !== undefined) {
    return tokenTypes.has(field.type)
      ? undefined
      : `${String(value)} is written only to a ${[...tokenTypes].join(' or ')} field`
  }
  const options = declaredOptions(field)
  if (options !== undefined && value !== null && !options.includes(String(value))) {
    return `Invalid option for field '${field.name}'. Allowed options: ${options.join(', ')}`
  }
  return undefined
}

/** The refusal of one template's values, if any. */
const valuesRefusal = (table: TableLike, template: RecordTemplate): string | undefined => {
  const prefix = `Template "${template.name}" of table "${table.name}"`
  const refusals = Object.entries(template.values ?? {}).map(([name, value]) => {
    const field = table.fields.find((candidate) => candidate.name === name)
    if (field === undefined || !isSettable(field)) {
      return `${prefix}: "${name}" is not a field of the table, or is computed`
    }
    const reason = valueRefusal(field, value)
    return reason === undefined
      ? undefined
      : `${prefix}: the value of "${name}" is refused: ${reason}`
  })
  return refusals.find((refusal) => refusal !== undefined)
}

/** The refusal of one template's child links, if any. */
const childrenRefusal = (
  tables: readonly TableLike[],
  table: TableLike,
  template: RecordTemplate
): string | undefined => {
  const unlinked = (template.children ?? []).find((group) => {
    const field = tables
      .find((candidate) => candidate.name === group.table)
      ?.fields.find((candidate) => candidate.name === group.field)
    return (
      field === undefined ||
      field.type !== 'relationship' ||
      field.relationType !== 'many-to-one' ||
      field.relatedTable !== table.name
    )
  })
  return unlinked === undefined
    ? undefined
    : `Template "${template.name}" of table "${table.name}": children.table "${unlinked.table}" has no field "${unlinked.field}" linking its records to "${table.name}"`
}

/** The refusal of one table's templates, if any. */
const tableRefusal = (tables: readonly TableLike[], table: TableLike): string | undefined => {
  const templates = table.templates ?? []
  const names = templates.map((template) => template.name)
  const repeated = names.find((name, index) => names.indexOf(name) !== index)
  if (repeated !== undefined) return `Table "${table.name}": two templates are named "${repeated}"`
  if (templates.filter((template) => template.default === true).length > 1) {
    return `Table "${table.name}": more than one template is the default`
  }
  const refusals = templates.map(
    (template) => valuesRefusal(table, template) ?? childrenRefusal(tables, table, template)
  )
  return refusals.find((refusal) => refusal !== undefined)
}

/**
 * Every table's templates judged against its fields and the tables its
 * children are created in. `true`, or the first refusal.
 */
export const validateRecordTemplates = (app: {
  readonly tables?: readonly TableLike[] | undefined
}): true | string => {
  const tables = app.tables ?? []
  const refusal = tables
    .filter((table) => (table.templates ?? []).length > 0)
    .map((table) => tableRefusal(tables, table))
    .find((candidate) => candidate !== undefined)
  return refusal ?? true
}
