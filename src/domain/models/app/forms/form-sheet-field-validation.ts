/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Refuse a form naming a `sheet` field, as a question or as the target of its
 * mapping. A sheet is a spreadsheet edited on a page by a `spreadsheet`
 * component and written only by batches of operations: no form control can
 * hold it, and the records API would refuse any value a form sent for it.
 */

interface SheetFormShape {
  readonly name: string
  readonly submitTo?: {
    readonly table?: string
    readonly mapping?: Readonly<Record<string, string>>
  }
  readonly fields?: ReadonlyArray<{ readonly kind: string; readonly column?: string }>
}

interface SheetTableShape {
  readonly name: string
  readonly fields?: ReadonlyArray<{ readonly name: string; readonly type?: string }>
}

const refuseForm = (
  form: SheetFormShape,
  tables: ReadonlyArray<SheetTableShape>
): string | undefined => {
  const table = tables.find((candidate) => candidate.name === form.submitTo?.table)
  const sheets = new Set(
    (table?.fields ?? []).filter((field) => field.type === 'sheet').map((field) => field.name)
  )
  if (sheets.size === 0) return undefined
  const named = [
    ...(form.fields ?? []).flatMap((field) =>
      field.kind === 'table-field' && field.column !== undefined ? [field.column] : []
    ),
    ...Object.values(form.submitTo?.mapping ?? {}),
  ].find((column) => sheets.has(column))
  return named === undefined
    ? undefined
    : `Form "${form.name}" names the sheet field "${named}": a sheet is edited on a page by a spreadsheet component, never in a form`
}

/** The first form naming a sheet field, refused naming the form and the field. */
export const validateFormSheetFields = (
  forms: ReadonlyArray<SheetFormShape>,
  tables: ReadonlyArray<SheetTableShape> = []
): string | undefined =>
  forms.reduce<string | undefined>((acc, form) => acc ?? refuseForm(form, tables), undefined)
