/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows of a form's submissions CSV export, before any encoding: the
 * columns in form-declaration order and one row per submission, every field
 * the caller's role may not read blanked (the column is kept, so a reader sees
 * that a value exists and is withheld rather than that the field is absent).
 *
 * Encoding the rows is the presentation edge's job — one encoder writes both
 * the HTTP download and the MCP text, so they are the same bytes.
 */

import { Schema } from 'effect'
import { coerceCsvValue, neutraliseCsvFormula } from '@/domain/kernel/format/csv-format'
import { htmlToTextLines } from '@/domain/kernel/sanitize/html-sanitization'
import {
  evaluatePermission,
  OPEN_WHEN_UNDECLARED,
  permits,
  type PermissionCaller,
} from '@/domain/models/app/auth/permission-evaluation'
import { repeatRowLines } from '@/domain/models/app/forms/form-repeat-service'
import { richTextQuestionsOf } from '@/domain/models/app/forms/form-rich-text-answer-service'
import type { App } from '@/domain/models/app'
import type { PermissionValue } from '@/domain/models/app/auth/permissions'
import type { Form, FormField } from '@/domain/models/app/forms'

/** The inline export cap; past it the file is cut short and flagged. */
export const EXPORT_INLINE_CAP = 1000

/**
 * Whether the caller's role may read a form field. A field with no
 * `permissions.read` is readable; an admin outranks a field allow-list, so the
 * operator running an export sees every column rather than a blank one.
 */
const isFieldReadable = (field: FormField, caller: PermissionCaller): boolean => {
  const { permissions } = field as { readonly permissions?: { readonly read?: PermissionValue } }
  return permits(
    evaluatePermission(permissions?.read, caller, {
      whenUndeclared: OPEN_WHEN_UNDECLARED,
      adminOverride: 'admin-outranks-everything',
    })
  )
}

/** The column a field lands in, across the field kinds that carry a value. */
const fieldName = (field: FormField): string => {
  if (field.kind === 'table-field') return field.column
  if (field.kind === 'standalone') return field.name
  if (field.kind === 'calculation') return field.name
  if (field.kind === 'signature') return field.name
  return ''
}

/** A repeating group's column: one per group, headed by its label. */
const columnOf = (field: FormField): string =>
  field.kind === 'repeat' ? field.label : fieldName(field)

/** The CSV columns, in form-declaration order. */
export const csvColumns = (form: Form): ReadonlyArray<string> => [
  'id',
  'submitted_at',
  'status',
  'classification',
  ...form.fields.map(columnOf).filter((name) => name.length > 0),
]

/** A submitted value as one CSV cell: an upload by its URL or name, a list joined. */
const csvCell = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.join(', ')
  if (value !== null && typeof value === 'object') {
    const upload = value as { readonly url?: string; readonly name?: string }
    return upload.url ?? upload.name ?? JSON.stringify(value)
  }
  return value ?? ''
}

/**
 * A group's rows as one cell: a line per row, « Label: value; Label: value »,
 * each value neutralised on its own, so a row answer starting like a formula
 * is read as text wherever it sits in the cell.
 */
const groupCell = (field: Extract<FormField, { readonly kind: 'repeat' }>, value: unknown) =>
  repeatRowLines(
    field.fields.map((question) => ({
      name: question.column,
      label: question.label ?? question.column,
    })),
    value,
    (_question, answer) => String(neutraliseCsvFormula(coerceCsvValue(csvCell(answer))))
  ).join('\n')

/** The columns of a form's submissions holding a rich-text answer. */
export const richTextAnswerNames = (app: Readonly<App>, form: Form): ReadonlySet<string> =>
  new Set(
    richTextQuestionsOf(
      form.fields,
      app.tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []
    ).map(({ name }) => name)
  )

/**
 * A rich-text answer as one cell: its text, a line per paragraph, list item or
 * line break, a link's words kept and its address not; never its markup.
 */
const richTextCell = (value: unknown): unknown =>
  typeof value === 'string' ? htmlToTextLines(value).join('\n') : csvCell(value)

/**
 * One CSV row; a field the caller may not read is blanked, never dropped. The
 * columns `richText` names hold a rich-text answer, written as its text.
 */
export const csvRow = (
  row: {
    readonly id: string
    readonly submittedAt: Date | string
    readonly status: string | null
    readonly classification?: string | null
    readonly data: unknown
  },
  form: Form,
  caller: PermissionCaller,
  richText: ReadonlySet<string> = new Set()
): Readonly<Record<string, unknown>> => {
  const data = (row.data ?? {}) as Readonly<Record<string, unknown>>
  const fields = form.fields
    .map((field) => [field, columnOf(field)] as const)
    .filter(([, column]) => column.length > 0)
    .map(([field, column]) => {
      if (!isFieldReadable(field, caller)) return [column, '']
      if (field.kind === 'repeat') return [column, groupCell(field, data[field.name])]
      return [column, richText.has(column) ? richTextCell(data[column]) : csvCell(data[column])]
    })
  return {
    id: row.id,
    submitted_at: row.submittedAt instanceof Date ? row.submittedAt.toISOString() : row.submittedAt,
    status: row.status ?? '',
    // The label the form carried when it accepted the submission; empty when none.
    classification: row.classification ?? '',
    ...Object.fromEntries(fields),
  }
}

/** The export's one query knob: the format, `csv` (the default) and nothing else. */
export const formSubmissionsExportQuerySchema = Schema.Struct({
  format: Schema.optional(
    Schema.Literal('csv').annotate({ description: 'The export format. Only `csv` (the default).' })
  ),
})
