/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where `forms[].prefetch` may stand, checked when the config is read, each
 * refusal naming the form:
 *
 * - only on a form whose `access.require` admits signed-in accounts alone,
 *   never on a form a page places with `formRef` (a page may be served from one
 *   copy to everyone);
 * - `record` reads a table the app declares, and columns it has, each of which
 *   everyone the form admits may read: no write-only column, no column a data
 *   protection rule masks, none whose read permission (or its table's) leaves
 *   anyone the form admits out, and no formula reading such a column, in any
 *   spelling, directly or through another formula; and it fills questions of
 *   the form;
 * - `earlierSubmission` names a `labelField` that is a question of the form and
 *   neither a file nor a signature, and the form writes none of its questions
 *   into such a column of its own table.
 *
 * Reads the config as written, before it is decoded.
 */

import {
  classifyPermissionRung,
  toPermissionValue,
} from '@/domain/models/app/auth/permission-evaluation'
import { formulaColumnReads } from '@/domain/models/app/table-option-source-reach-validation'

interface RawColumn {
  readonly name?: unknown
  readonly type?: unknown
  readonly writeOnly?: unknown
  readonly formula?: unknown
}

interface RawTable {
  readonly name?: unknown
  readonly fields?: unknown
  readonly permissions?: { readonly read?: unknown; readonly fields?: unknown }
  readonly dataProtection?: unknown
}

interface RawField {
  readonly kind?: unknown
  readonly name?: unknown
  readonly column?: unknown
  readonly inputType?: unknown
  readonly rangeEnd?: unknown
}

interface RawForm {
  readonly name?: unknown
  readonly access?: { readonly require?: unknown }
  readonly submitTo?: { readonly table?: unknown; readonly mapping?: unknown }
  readonly fields?: unknown
  readonly prefetch?: {
    readonly record?: {
      readonly table?: unknown
      readonly match?: unknown
      readonly fields?: unknown
    }
    readonly earlierSubmission?: { readonly labelField?: unknown }
  }
}

const arrayOf = <T>(value: unknown): readonly T[] => (Array.isArray(value) ? (value as T[]) : [])

const recordOf = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {}

/** The roles a form admits, or `signed-in` for every account; `undefined` when it admits visitors. */
const admittedOf = (form: RawForm): 'signed-in' | readonly string[] | undefined => {
  const require = toPermissionValue(form.access?.require)
  const rung = classifyPermissionRung(require)
  if (rung === 'any-session') return 'signed-in'
  return rung === 'roles' && Array.isArray(require) && require.length > 0 ? require : undefined
}

/** True when a read permission admits everyone the form admits; an undeclared one admits all. */
const readAdmits = (read: unknown, admitted: 'signed-in' | readonly string[]): boolean => {
  const permission = toPermissionValue(read)
  const rung = classifyPermissionRung(permission)
  if (rung !== 'roles') return true
  return admitted !== 'signed-in' && admitted.every((role) => permission?.includes(role) === true)
}

/** Why `column` of `table` cannot be read for everyone the form admits, if it cannot. */
const columnRefusal = (
  table: RawTable,
  column: string,
  admitted: 'signed-in' | readonly string[],
  /** Whether the table's own read permission counts: not for her own ledger answers. */
  tableRead = true
): string | undefined => {
  const declared = arrayOf<RawColumn>(table.fields).find((field) => field?.name === column)
  if (declared === undefined) return `"${column}", which "${String(table.name)}" does not have`
  if (declared.writeOnly === true) return `"${column}", a write-only column`
  if (isMasked(table, column)) return `"${column}", which data protection masks`
  return isReadableFor(table, column, admitted, tableRead) &&
    formulaInputsAdmit(table, column, admitted)
    ? undefined
    : `"${column}", whose read permission does not admit everyone the form admits`
}

/**
 * True when every column a formula `column` reads, in any spelling, directly
 * or through another formula ({@link formulaColumnReads}), may be read by
 * everyone the form admits: no write-only, masked or narrower column among
 * them. A column that is no formula reads nothing.
 */
const formulaInputsAdmit = (
  table: RawTable,
  column: string,
  admitted: 'signed-in' | readonly string[]
): boolean => {
  const fields = arrayOf<RawColumn>(table.fields).flatMap((field) =>
    typeof field?.name === 'string'
      ? [
          {
            name: field.name,
            type: String(field.type ?? ''),
            ...(typeof field.formula === 'string' && { formula: field.formula }),
          },
        ]
      : []
  )
  return [...formulaColumnReads(fields, column)].every((input) => {
    const declared = arrayOf<RawColumn>(table.fields).find((field) => field?.name === input)
    return (
      declared?.writeOnly !== true &&
      !isMasked(table, input) &&
      isReadableFor(table, input, admitted, false)
    )
  })
}

/** True when a data protection rule of `table` masks `column`. */
const isMasked = (table: RawTable, column: string): boolean =>
  arrayOf<{ readonly fields?: unknown; readonly action?: unknown }>(table.dataProtection).some(
    (rule) => rule?.action === 'mask' && arrayOf(rule.fields).includes(column)
  )

/** True when the table's read (when it counts) and the column's own grant admit everyone. */
const isReadableFor = (
  table: RawTable,
  column: string,
  admitted: 'signed-in' | readonly string[],
  tableRead: boolean
): boolean => {
  const grant = arrayOf<{ readonly field?: unknown; readonly read?: unknown }>(
    table.permissions?.fields
  ).find((entry) => entry?.field === column)
  return (
    (!tableRead || readAdmits(table.permissions?.read, admitted)) &&
    (grant === undefined || readAdmits(grant.read, admitted))
  )
}

/** The answer name of a field: a table field's column, else its name. */
const answerNameOf = (field: RawField): string =>
  String(field?.kind === 'table-field' ? field.column : field?.name)

/** The refusals of `prefetch.record`. */
const recordRefusals = (
  where: string,
  form: RawForm,
  tables: readonly RawTable[],
  admitted: 'signed-in' | readonly string[]
): readonly string[] => {
  const record = form.prefetch?.record
  if (record === undefined) return []
  const table = tables.find((candidate) => candidate?.name === record.table)
  if (table === undefined) {
    return [`${where}.record reads table "${String(record.table)}", which the app does not declare`]
  }
  // A table range is filled through its column and its `rangeEnd`, each named apart.
  const questions = new Set(
    arrayOf<RawField>(form.fields).flatMap((field) =>
      field?.kind === 'table-field' && typeof field.rangeEnd === 'string'
        ? [answerNameOf(field), field.rangeEnd]
        : [answerNameOf(field)]
    )
  )
  const fills = recordOf(record.fields)
  const columns = [...Object.keys(recordOf(record.match)), ...Object.values(fills).map(String)]
  return [
    ...[...new Set(columns)].flatMap((column) => {
      const refusal = columnRefusal(table, column, admitted)
      return refusal === undefined ? [] : [`${where}.record reads ${refusal}`]
    }),
    ...Object.keys(fills)
      .filter((question) => !questions.has(question))
      .map(
        (question) => `${where}.record fills "${question}", which is not a question of the form`
      ),
  ]
}

/** The refusals of `prefetch.earlierSubmission`. */
const earlierRefusals = (
  where: string,
  form: RawForm,
  tables: readonly RawTable[],
  admitted: 'signed-in' | readonly string[]
): readonly string[] => {
  const listing = form.prefetch?.earlierSubmission
  if (listing === undefined) return []
  const fields = arrayOf<RawField>(form.fields)
  const label = listing.labelField
  const labelled = fields.find((field) => answerNameOf(field) === label)
  const labelRefusals =
    label === undefined
      ? []
      : labelled === undefined
        ? [`${where}.earlierSubmission labelField "${String(label)}" is not a question of the form`]
        : labelled.kind === 'signature' || labelled.inputType === 'attachment'
          ? [`${where}.earlierSubmission labelField "${String(label)}" is a file or a signature`]
          : []
  const own = tables.find((candidate) => candidate?.name === form.submitTo?.table)
  const mapping = recordOf(form.submitTo?.mapping)
  const written =
    own === undefined
      ? []
      : fields.flatMap((field) => {
          const name = answerNameOf(field)
          const column = String(mapping[name] ?? name)
          const refusal = arrayOf<RawColumn>(own.fields).some((c) => c?.name === column)
            ? columnRefusal(own, column, admitted, false)
            : undefined
          return refusal === undefined ? [] : [`${where}.earlierSubmission would fill ${refusal}`]
        })
  return [...labelRefusals, ...written]
}

/** The pages that place `formName` with `formRef`, by name, walking every component. */
const placingPages = (config: unknown, formName: string): readonly string[] =>
  arrayOf<{ readonly name?: unknown }>((config as { readonly pages?: unknown } | null)?.pages)
    .filter((page) => JSON.stringify(page ?? {}).includes(`"formRef":${JSON.stringify(formName)}`))
    .map((page) => String(page.name))

/** Every refusal of a misplaced `forms[].prefetch`, in form order. */
export const validateFormPrefetch = (config: unknown): readonly string[] => {
  const tables = arrayOf<RawTable>((config as { readonly tables?: unknown } | null)?.tables)
  return arrayOf<RawForm>((config as { readonly forms?: unknown } | null)?.forms).flatMap(
    (form) => {
      if (form?.prefetch === undefined) return []
      const where = `Form "${String(form.name)}": prefetch`
      const admitted = admittedOf(form)
      const parts = [
        ...(form.prefetch.record === undefined ? [] : ['record']),
        ...(form.prefetch.earlierSubmission === undefined ? [] : ['earlierSubmission']),
      ]
      if (admitted === undefined) {
        return parts.map(
          (part) => `${where}.${part} needs a form that only signed-in accounts can open`
        )
      }
      return [
        ...placingPages(config, String(form.name)).map(
          (page) => `${where} cannot reach a form page "${page}" places with formRef`
        ),
        ...recordRefusals(where, form, tables, admitted),
        ...earlierRefusals(where, form, tables, admitted),
      ]
    }
  )
}
