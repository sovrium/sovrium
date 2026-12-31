/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Refuse a shaped question (a numbered scale, a matrix, a ranking) that cannot
 * mean what its author wrote, naming the form and the field:
 *
 *  - `scale` on a table field whose column is not an `integer` one, `matrix`
 *    on one whose column is not a `json` one, or `ranking` on one whose column
 *    is not a `multi-select` one: the answer has nowhere to go;
 *  - a standalone ranking listing fewer than two options: there is nothing to
 *    put in order;
 *  - `min` or `max` beside the `nps` preset, which is always 0 to 10;
 *  - a matrix listing one row value, or one column value, twice.
 */

interface ShapeFieldShape {
  readonly kind: string
  readonly column?: string
  readonly name?: string
  readonly scale?: {
    readonly preset?: string
    readonly min?: number
    readonly max?: number
  }
  readonly matrix?: {
    readonly rows: ReadonlyArray<{ readonly value: string }>
    readonly columns: ReadonlyArray<{ readonly value: string }>
  }
  readonly ranking?: boolean
  readonly inputType?: string
  readonly options?: ReadonlyArray<unknown>
}

interface ShapeFormShape {
  readonly name: string
  readonly submitTo?: { readonly table?: string }
  readonly fields?: ReadonlyArray<ShapeFieldShape>
}

interface ShapeTableShape {
  readonly name: string
  readonly fields?: ReadonlyArray<{ readonly name: string; readonly type?: string }>
}

/** The name a field is posted under: its column, or its own name. */
const fieldNameOf = (field: ShapeFieldShape): string =>
  (field.kind === 'table-field' ? field.column : field.name) ?? ''

/** The column a shaped table field must be bound to, by shape. */
const REQUIRED_COLUMN_TYPE = { scale: 'integer', matrix: 'json', ranking: 'multi-select' } as const

/** The shape a table field declares, if it declares one. */
const shapeOf = (field: ShapeFieldShape): keyof typeof REQUIRED_COLUMN_TYPE | undefined => {
  if (field.scale !== undefined) return 'scale'
  if (field.matrix !== undefined) return 'matrix'
  if (field.ranking === true) return 'ranking'
  return undefined
}

const refuseColumn = (
  form: ShapeFormShape,
  field: ShapeFieldShape,
  table: ShapeTableShape | undefined
): string | undefined => {
  const shape = field.kind === 'table-field' ? shapeOf(field) : undefined
  if (shape === undefined) return undefined
  const type = table?.fields?.find((column) => column.name === field.column)?.type
  const wanted = REQUIRED_COLUMN_TYPE[shape]
  if (type === undefined || type === wanted) return undefined
  return `forms '${form.name}' field '${fieldNameOf(field)}' declares ${shape}, which draws ${/^[aeiou]/.test(wanted) ? 'an' : 'a'} ${wanted} column; the column is ${type}`
}

/** The first value listed twice, if one is. */
const repeatedValue = (entries: ReadonlyArray<{ readonly value: string }>): string | undefined =>
  entries.find((entry, index) => entries.findIndex((other) => other.value === entry.value) < index)
    ?.value

const refuseRepeatedMatrixValue = (
  form: ShapeFormShape,
  field: ShapeFieldShape
): string | undefined => {
  if (field.matrix === undefined) return undefined
  const row = repeatedValue(field.matrix.rows)
  const column = row === undefined ? repeatedValue(field.matrix.columns) : undefined
  const [part, value] = row !== undefined ? ['row', row] : ['column', column]
  return value === undefined
    ? undefined
    : `forms '${form.name}' field '${fieldNameOf(field)}' lists the matrix ${part} value '${value}' twice`
}

const refusePresetRange = (form: ShapeFormShape, field: ShapeFieldShape): string | undefined => {
  const { scale } = field
  if (scale?.preset !== 'nps' || (scale.min === undefined && scale.max === undefined))
    return undefined
  return `forms '${form.name}' field '${fieldNameOf(field)}' sets min or max beside the nps preset, which always runs from 0 to 10`
}

const refuseShortRanking = (form: ShapeFormShape, field: ShapeFieldShape): string | undefined =>
  field.kind === 'standalone' && field.inputType === 'ranking' && (field.options?.length ?? 0) < 2
    ? `forms '${form.name}' field '${fieldNameOf(field)}' is a ranking with fewer than two options to put in order`
    : undefined

const refuseForm = (
  form: ShapeFormShape,
  tables: ReadonlyArray<ShapeTableShape>
): string | undefined => {
  const table = tables.find((candidate) => candidate.name === form.submitTo?.table)
  return (form.fields ?? []).reduce<string | undefined>(
    (acc, field) =>
      acc ??
      refuseColumn(form, field, table) ??
      refusePresetRange(form, field) ??
      refuseRepeatedMatrixValue(form, field) ??
      refuseShortRanking(form, field),
    undefined
  )
}

/** The first shaped-question refusal across the forms, if any. */
export const validateFormQuestionShapes = (
  forms: ReadonlyArray<ShapeFormShape>,
  tables: ReadonlyArray<ShapeTableShape>
): string | undefined =>
  forms.reduce<string | undefined>((acc, form) => acc ?? refuseForm(form, tables), undefined)
