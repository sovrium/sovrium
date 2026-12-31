/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Refuse a form field `capture` on a field that takes no file.
 *
 * `capture` is the camera hint of an HTML file input: on any other control a
 * browser has nothing to do with it, so an author who wrote one on a number or
 * a text field expects a camera the page will never open. A field takes a file
 * when it is a standalone `attachment` field, or a table-bound field over a
 * `single-attachment` or `multiple-attachments` column.
 */

interface CaptureFormShape {
  readonly name: string
  readonly submitTo?: { readonly table?: string }
  readonly fields?: readonly unknown[]
}

interface CaptureTableShape {
  readonly name: string
  readonly fields?: ReadonlyArray<{ readonly name: string; readonly type?: string }>
}

interface CaptureFieldShape {
  readonly kind?: unknown
  readonly name?: unknown
  readonly column?: unknown
  readonly inputType?: unknown
  readonly capture?: unknown
}

const ATTACHMENT_COLUMN_TYPES: ReadonlySet<string> = new Set([
  'single-attachment',
  'multiple-attachments',
])

/** Whether `field` draws a file input, read against the form's bound `table`. */
export const takesFile = (
  field: CaptureFieldShape,
  table: CaptureTableShape | undefined
): boolean => {
  if (field.kind === 'standalone') return field.inputType === 'attachment'
  if (field.kind !== 'table-field') return false
  const column = table?.fields?.find((candidate) => candidate.name === field.column)
  return column?.type !== undefined && ATTACHMENT_COLUMN_TYPES.has(column.type)
}

const refusal = (formName: string, fieldName: string): string =>
  `form '${formName}' field '${fieldName}': \`capture\` asks a phone to open its camera instead of the file chooser, so it is only for an attachment field (a standalone \`attachment\` field, or one bound to a \`single-attachment\` or \`multiple-attachments\` column). Remove it from this field.`

/** The first form field declaring `capture` without taking a file, as its refusal. */
export const validateFormFileCaptures = (
  forms: readonly CaptureFormShape[],
  tables: readonly CaptureTableShape[]
): string | undefined =>
  forms.reduce<string | undefined>((acc, form) => {
    if (acc !== undefined) return acc
    const table = tables.find((candidate) => candidate.name === form.submitTo?.table)
    const refused = (form.fields ?? []).find((entry) => {
      if (entry === null || typeof entry !== 'object') return false
      const field = entry as CaptureFieldShape
      return field.capture !== undefined && !takesFile(field, table)
    }) as CaptureFieldShape | undefined
    if (refused === undefined) return undefined
    const name = refused.name ?? refused.column
    return refusal(form.name, typeof name === 'string' ? name : '')
  }, undefined)
