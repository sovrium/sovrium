/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where an option's `limit` and `showRemaining` may stand, checked when the
 * config is read, each refusal naming the form, the field and the option:
 *
 * - `limit` only on an option of a question that counts a chosen value: a
 *   standalone `radio`, `select` or `multi-select` question, or a table
 *   field; never on a ranking (every option is chosen by every answer), a
 *   matrix, or a question whose choices come from a table (`optionsSource`);
 * - `showRemaining` only beside a `limit`;
 * - no `limit` on a question whose answer is written to a write-only column
 *   of the form's table: its answers are never kept, so its count would
 *   always be 0.
 *
 * The range (1 to 100,000) is the schema's. Reads the config as written,
 * before it is decoded, so the refusal names the option before any other rule
 * about the same field speaks.
 */

interface LimitedOptionField {
  readonly kind?: unknown
  readonly name?: unknown
  readonly column?: unknown
  readonly inputType?: unknown
  readonly ranking?: unknown
  readonly matrix?: unknown
  readonly optionsSource?: unknown
  readonly options?: unknown
}

interface LimitedOptionConfig {
  readonly value?: unknown
  readonly limit?: unknown
  readonly showRemaining?: unknown
}

/** The standalone questions an option's `limit` counts on. */
const COUNTING_INPUTS: ReadonlySet<string> = new Set(['radio', 'select', 'multi-select'])

/** Why a field cannot count its options' units, if it cannot. */
const whyNotCounted = (field: LimitedOptionField): string | undefined => {
  if (field.optionsSource !== undefined) return 'a question whose choices come from a table'
  if (field.kind === 'table-field') {
    if (field.ranking === true) return 'a ranking'
    return field.matrix === undefined ? undefined : 'a matrix'
  }
  if (field.kind !== 'standalone') return 'this kind of field'
  if (field.inputType === 'ranking') return 'a ranking'
  if (field.inputType === 'matrix') return 'a matrix'
  return COUNTING_INPUTS.has(String(field.inputType)) ? undefined : 'this kind of question'
}

const optionRefusal = (
  form: string,
  field: LimitedOptionField,
  option: LimitedOptionConfig
): string | undefined => {
  const name = String(field.kind === 'table-field' ? field.column : field.name)
  const where = `Form "${form}": option "${String(option.value)}" of field "${name}"`
  if (option.showRemaining !== undefined && option.limit === undefined) {
    return `${where} sets showRemaining without a limit`
  }
  if (option.limit === undefined) return undefined
  const why = whyNotCounted(field)
  return why === undefined ? undefined : `${where} sets limit, which ${why} cannot count`
}

/** Every refusal of a misplaced option `limit` or `showRemaining` among `fields`. */
export const optionLimitRefusals = (
  form: string,
  fields: readonly LimitedOptionField[]
): readonly string[] =>
  fields.flatMap((field) => {
    const options = field?.options
    if (!Array.isArray(options)) return []
    return (options as readonly LimitedOptionConfig[]).flatMap((option) => {
      const refusal = optionRefusal(form, field, option ?? {})
      return refusal === undefined ? [] : [refusal]
    })
  })

/** A form as the write-only rule reads it, before the config is decoded. */
interface LimitedOptionForm {
  readonly name?: unknown
  readonly fields?: unknown
  readonly submitTo?: { readonly table?: unknown; readonly mapping?: unknown } | undefined
}

/** The write-only columns of the form's table, as written in the config. */
const writeOnlyColumnsOf = (form: LimitedOptionForm, tables: unknown): ReadonlySet<string> => {
  const table = (Array.isArray(tables) ? tables : []).find(
    (candidate: unknown) =>
      (candidate as { readonly name?: unknown })?.name === form.submitTo?.table
  ) as { readonly fields?: unknown } | undefined
  const columns = Array.isArray(table?.fields) ? table.fields : []
  return new Set(
    columns.flatMap((column: unknown) => {
      const { name, writeOnly } = (column ?? {}) as {
        readonly name?: unknown
        readonly writeOnly?: unknown
      }
      return writeOnly === true && typeof name === 'string' ? [name] : []
    })
  )
}

/**
 * The column a field's answer is written into: its `submitTo.mapping` target,
 * else a table field's own column; none for a standalone question unmapped.
 */
const writtenColumnOf = (
  field: LimitedOptionField,
  mapping: Readonly<Record<string, unknown>>
): { readonly name: string; readonly column: string | undefined } => {
  const name = String(field.kind === 'table-field' ? field.column : field.name)
  const mapped = Object.hasOwn(mapping, name) ? mapping[name] : undefined
  if (typeof mapped === 'string') return { name, column: mapped }
  return { name, column: field.kind === 'table-field' ? name : undefined }
}

/** A limited option of a question whose answer goes to a write-only column. */
const writeOnlyRefusals = (form: LimitedOptionForm, tables: unknown): readonly string[] => {
  const writeOnly = writeOnlyColumnsOf(form, tables)
  if (writeOnly.size === 0 || !Array.isArray(form.fields)) return []
  const mapping = (form.submitTo?.mapping ?? {}) as Readonly<Record<string, unknown>>
  return (form.fields as readonly LimitedOptionField[]).flatMap((field) => {
    const { name, column } = writtenColumnOf(field ?? {}, mapping)
    const options = Array.isArray(field?.options) ? (field.options as LimitedOptionConfig[]) : []
    const limited = options.find((option) => option?.limit !== undefined)
    return limited === undefined || column === undefined || !writeOnly.has(column)
      ? []
      : [
          `Form "${String(form.name)}": option "${String(limited.value)}" of field "${name}" sets limit, but the answer is written to write-only column "${column}", whose answers are never kept, so its count would always be 0; remove the limit or write the question to another column`,
        ]
  })
}

/** Every refusal of a misplaced option `limit` or `showRemaining`, in form and field order. */
export const validateFormOptionLimits = (config: unknown): readonly string[] => {
  const { forms, tables } = (config ?? {}) as {
    readonly forms?: unknown
    readonly tables?: unknown
  }
  return (Array.isArray(forms) ? forms : []).flatMap((form: unknown) => {
    const shape = (form ?? {}) as LimitedOptionForm
    return Array.isArray(shape.fields)
      ? [
          ...optionLimitRefusals(String(shape.name), shape.fields as readonly LimitedOptionField[]),
          ...writeOnlyRefusals(shape, tables),
        ]
      : []
  })
}
