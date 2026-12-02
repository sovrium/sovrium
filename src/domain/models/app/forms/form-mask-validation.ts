/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Refuse a `mask` on a question that cannot take one, naming the form and the
 * field: a mask writes a fixed text, so it belongs on a short text or a phone
 * (a standalone `short-text` or `phone`, a table field bound to a
 * `single-line-text` or `phone-number` column). The mask itself (at least one
 * placeholder, 64 characters at most, no lone `\` at its end) is the schema's
 * to refuse.
 */

const MASKABLE_INPUTS: ReadonlySet<string> = new Set(['short-text', 'phone'])
const MASKABLE_COLUMNS: ReadonlySet<string> = new Set(['single-line-text', 'phone-number'])

interface MaskFieldShape {
  readonly kind: string
  readonly column?: string
  readonly name?: string
  readonly inputType?: string
  readonly mask?: string
}

interface MaskFormShape {
  readonly name: string
  readonly submitTo?: { readonly table?: string }
  readonly fields?: ReadonlyArray<MaskFieldShape>
}

interface MaskTableShape {
  readonly name: string
  readonly fields?: ReadonlyArray<{ readonly name: string; readonly type?: string }>
}

/** Whether a field takes a mask, by its input type or its column's type. */
const takesMask = (field: MaskFieldShape, columnTypes: ReadonlyMap<string, string>): boolean => {
  if (field.kind === 'standalone') return MASKABLE_INPUTS.has(field.inputType ?? '')
  if (field.kind !== 'table-field') return false
  return MASKABLE_COLUMNS.has(columnTypes.get(field.column ?? '') ?? '')
}

const refuseForm = (
  form: MaskFormShape,
  tables: ReadonlyArray<MaskTableShape>
): string | undefined => {
  const table = tables.find((candidate) => candidate.name === form.submitTo?.table)
  const columnTypes = new Map(
    (table?.fields ?? []).map((column) => [column.name, column.type ?? ''] as const)
  )
  const refused = (form.fields ?? []).find(
    (field) => field.mask !== undefined && !takesMask(field, columnTypes)
  )
  if (refused === undefined) return undefined
  const name = refused.kind === 'table-field' ? refused.column : refused.name
  return `forms '${form.name}' field '${name ?? refused.kind}': a mask applies to a short-text or phone question, or a single-line-text or phone-number column, only`
}

/** The first mask refusal across the forms, if any. */
export const validateFormMasks = (
  forms: ReadonlyArray<MaskFormShape>,
  tables: ReadonlyArray<MaskTableShape> = []
): string | undefined =>
  forms.reduce<string | undefined>((acc, form) => acc ?? refuseForm(form, tables), undefined)
