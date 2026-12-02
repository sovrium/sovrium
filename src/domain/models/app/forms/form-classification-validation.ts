/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a form's classification label may be written (`classification.column`),
 * checked when the config is read, each refusal naming the form and the column:
 * a column of the form's own table, a single-line text column, and one no
 * question of the form writes (the server alone writes the label there). A form
 * writing no table has no column to write it into. The label and its sentence
 * themselves are checked by the schema.
 */

/** A form as these rules read it. */
interface ClassifiedForm {
  readonly name: string
  readonly submitTo: {
    readonly table?: string | undefined
    readonly mapping?: Readonly<Record<string, string>> | undefined
  }
  readonly fields?: ReadonlyArray<{
    readonly kind: string
    readonly column?: string | undefined
    readonly name?: string | undefined
  }>
  readonly classification?: { readonly column?: string | undefined } | undefined
}

/** A table as these rules read it. */
interface ClassifiedTable {
  readonly name: string
  readonly fields?: ReadonlyArray<{ readonly name: string; readonly type?: string }>
}

/** The question of the form that writes `column`, bound to it or mapped into it, if any. */
const questionWriting = (form: ClassifiedForm, column: string): string | undefined => {
  const mapping = form.submitTo.mapping ?? {}
  const writer = (form.fields ?? []).find((field) => {
    const name = field.kind === 'table-field' ? field.column : field.name
    if (name === undefined) return false
    return Object.hasOwn(mapping, name)
      ? mapping[name] === column
      : field.kind === 'table-field' && name === column
  })
  return writer === undefined
    ? undefined
    : writer.kind === 'table-field'
      ? writer.column
      : writer.name
}

/** The refusal of one form's `classification.column`, if any. */
const formRefusal = (
  form: ClassifiedForm,
  tables: ReadonlyArray<ClassifiedTable>
): string | undefined => {
  const column = form.classification?.column
  if (column === undefined) return undefined
  const where = `Form '${form.name}': classification.column`
  const tableName = form.submitTo.table
  if (tableName === undefined) return `${where} needs submitTo.table; the form writes no table`
  const table = tables.find((candidate) => candidate.name === tableName)
  const found = table?.fields?.find((candidate) => candidate.name === column)
  if (found === undefined) return `${where} '${column}' is not a column of table '${tableName}'`
  if (found.type !== 'single-line-text') {
    return `${where} '${column}' must be a single-line text column; it is ${found.type ?? 'untyped'}`
  }
  const question = questionWriting(form, column)
  return question === undefined
    ? undefined
    : `${where} '${column}' is written by question '${question}'; the label is written by the server only`
}

/** The first refusal of the forms' classification columns, in form order. */
export const validateFormClassifications = (
  forms: ReadonlyArray<ClassifiedForm>,
  tables: ReadonlyArray<ClassifiedTable>
): string | undefined =>
  forms.map((form) => formRefusal(form, tables)).find((refusal) => refusal !== undefined)
