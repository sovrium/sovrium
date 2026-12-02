/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a standalone question's `other` choice and `rating` marks may stand,
 * checked when the config is read, each refusal naming the form and the field:
 *
 * - `other` only on a `radio` or `multi-select` question with written
 *   `options`, none of them a picture, and no `optionsSource`: a list that
 *   opens and closes cannot hold a box, a ranking, a grid or a table's rows
 *   have no Other, and a card without a picture would break a picture grid;
 *   never on a question `submitTo.mapping` writes into a `single-select` or
 *   `multi-select` column, whose choices would refuse the typed text at the
 *   insert (a standalone answer reaches the table only through the mapping);
 * - `rating` only on a question whose `inputType` is `rating`.
 *
 * The shapes (`maxLength` 1 to 500, `max` 3 to 10, a known `style`) are the
 * schema's. An option's `image` is read as written, so a picture choice is
 * known before the options are decoded.
 */

interface ExtrasField {
  readonly kind: string
  readonly name?: string
  readonly inputType?: string
  readonly options?: readonly { readonly image?: unknown }[]
  readonly optionsSource?: unknown
  readonly other?: unknown
  readonly rating?: unknown
}

const OTHER_INPUTS: ReadonlySet<string> = new Set(['radio', 'multi-select'])

const otherRefusal = (form: string, field: ExtrasField): string | undefined => {
  if (field.other === undefined) return undefined
  const where = `Form "${form}": field "${field.name ?? ''}" sets other`
  if (!OTHER_INPUTS.has(field.inputType ?? '')) {
    return `${where}, which only a radio or multi-select question takes`
  }
  if (field.optionsSource !== undefined || field.options === undefined) {
    return `${where}, which needs options written in the config, not read from a table`
  }
  return field.options.some((option) => option.image !== undefined)
    ? `${where}, which a question whose options carry pictures cannot draw`
    : undefined
}

/** The column of the form's table a standalone answer is written into, and its type, if any. */
interface MappedColumn {
  readonly name: string
  readonly type: string
}

const CHOICE_COLUMNS: ReadonlySet<string> = new Set(['single-select', 'multi-select'])

const mappedChoiceRefusal = (
  form: string,
  field: ExtrasField,
  mapped: (name: string) => MappedColumn | undefined
): string | undefined => {
  if (field.other === undefined || field.name === undefined) return undefined
  const column = mapped(field.name)
  return column !== undefined && CHOICE_COLUMNS.has(column.type)
    ? `Form "${form}": field "${field.name}" sets other, and submitTo.mapping writes it into "${column.name}", a ${column.type} column whose choices would refuse the typed text`
    : undefined
}

/** How a form's `submitTo.mapping` places a standalone answer in its table's columns. */
const mappedColumnsOf = (
  config: unknown,
  form: unknown
): ((name: string) => MappedColumn | undefined) => {
  const submitTo = (form as { readonly submitTo?: unknown } | null)?.submitTo as
    { readonly table?: unknown; readonly mapping?: Readonly<Record<string, unknown>> } | undefined
  const tables = (config as { readonly tables?: unknown } | null)?.tables
  const table = (Array.isArray(tables) ? tables : []).find(
    (candidate: unknown) => (candidate as { readonly name?: unknown })?.name === submitTo?.table
  ) as { readonly fields?: unknown } | undefined
  const columns = (Array.isArray(table?.fields) ? table.fields : []) as readonly MappedColumn[]
  return (name) => {
    const target = submitTo?.mapping?.[name]
    return typeof target === 'string'
      ? columns.find((column) => column?.name === target)
      : undefined
  }
}

const ratingRefusal = (form: string, field: ExtrasField): string | undefined =>
  field.rating !== undefined && field.inputType !== 'rating'
    ? `Form "${form}": field "${field.name ?? ''}" sets rating, which only a rating question takes`
    : undefined

/**
 * Every refusal of a misplaced `other` or `rating`, in form and field order.
 * Reads the config as written, before it is decoded, so the refusal names the
 * misplaced key before any other rule about the same field speaks.
 */
export const validateFormChoiceExtras = (config: unknown): readonly string[] => {
  const forms = (config as { readonly forms?: unknown } | null)?.forms
  return (Array.isArray(forms) ? forms : []).flatMap((form: unknown) => {
    const { name, fields } = (form ?? {}) as { readonly name?: unknown; readonly fields?: unknown }
    const mapped = mappedColumnsOf(config, form)
    return (Array.isArray(fields) ? (fields as readonly ExtrasField[]) : [])
      .filter((field) => field?.kind === 'standalone')
      .flatMap((field) =>
        [
          otherRefusal(String(name), field) ?? mappedChoiceRefusal(String(name), field, mapped),
          ratingRefusal(String(name), field),
        ].filter((refusal): refusal is string => refusal !== undefined)
      )
  })
}
