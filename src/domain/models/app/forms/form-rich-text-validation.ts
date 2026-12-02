/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a standalone rich-text question (`inputType: rich-text`) may write,
 * checked when the config is read: on a form writing a table, the column it
 * writes (`submitTo.mapping`'s target, else its own name) is a `rich-text`
 * column when the table has one of that name, so cleaned HTML is never stored
 * in a column that would draw it as plain text. A question whose table has no
 * column of its name keeps its answer on the submission ledger only.
 */

/** A form as this rule reads it. */
interface CheckedForm {
  readonly name: string
  readonly submitTo: {
    readonly table?: string | undefined
    readonly mapping?: Readonly<Record<string, string>> | undefined
  }
  readonly fields?:
    | readonly {
        readonly kind: string
        readonly name?: string | undefined
        readonly inputType?: string | undefined
      }[]
    | undefined
}

/** A table as this rule reads it. */
interface CheckedTable {
  readonly name: string
  readonly fields?: readonly { readonly name: string; readonly type?: string | undefined }[]
}

/** The refusal one form's standalone rich-text questions give, if any. */
const formRefusal = (form: CheckedForm, tables: readonly CheckedTable[]): string | undefined => {
  const table = tables.find((candidate) => candidate.name === form.submitTo.table)
  if (table === undefined) return undefined
  return (form.fields ?? [])
    .filter((field) => field.kind === 'standalone' && field.inputType === 'rich-text')
    .map((field) => {
      const name = field.name ?? ''
      const column = form.submitTo.mapping?.[name] ?? name
      const type = table.fields?.find((candidate) => candidate.name === column)?.type
      return type === undefined || type === 'rich-text'
        ? undefined
        : `Form '${form.name}': rich-text question '${name}' writes column '${column}', which must be a rich-text column`
    })
    .find((refusal) => refusal !== undefined)
}

/** The first refusal of the forms' standalone rich-text questions, in form order. */
export const validateFormRichTextColumns = (
  forms: readonly CheckedForm[],
  tables: readonly CheckedTable[]
): string | undefined =>
  forms.map((form) => formRefusal(form, tables)).find((refusal) => refusal !== undefined)
