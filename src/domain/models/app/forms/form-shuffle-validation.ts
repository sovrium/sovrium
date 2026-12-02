/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Refuse a `display.shuffle` that names what the form does not hold:
 *
 *  - a `keepInPlace` or `options` entry that is not a field of the form;
 *  - an `options` entry naming a field that offers no choices (only a select,
 *    multi-select, radio or ranking question, or a table field bound to a
 *    select column, lists options to shuffle).
 *
 * Each refusal names the form and the field at fault.
 */

interface ShuffleFieldShape {
  readonly kind: string
  readonly column?: string
  readonly name?: string
  readonly inputType?: string
}

interface ShuffleFormShape {
  readonly name: string
  readonly submitTo?: { readonly table?: string }
  readonly fields?: ReadonlyArray<ShuffleFieldShape>
  readonly display?: {
    readonly shuffle?: {
      readonly keepInPlace?: ReadonlyArray<string>
      readonly options?: ReadonlyArray<string>
    }
  }
}

interface ShuffleTableShape {
  readonly name: string
  readonly fields?: ReadonlyArray<{ readonly name: string; readonly type?: string }>
}

/** The standalone input types that list choices. */
const CHOICE_INPUT_TYPES: ReadonlySet<string> = new Set([
  'select',
  'multi-select',
  'radio',
  'ranking',
])

/** The column types a table field draws as a list of choices. */
const CHOICE_COLUMN_TYPES: ReadonlySet<string> = new Set(['single-select', 'multi-select'])

/** The name a field is stored under: its column, or its own name. */
const fieldNameOf = (field: ShuffleFieldShape): string | undefined =>
  field.kind === 'table-field' ? field.column : field.name

const offersChoices = (field: ShuffleFieldShape, table: ShuffleTableShape | undefined): boolean => {
  if (field.kind === 'standalone') return CHOICE_INPUT_TYPES.has(field.inputType ?? '')
  if (field.kind !== 'table-field') return false
  const type = table?.fields?.find((column) => column.name === field.column)?.type
  return type !== undefined && CHOICE_COLUMN_TYPES.has(type)
}

const refuseShuffle = (
  form: ShuffleFormShape,
  tables: ReadonlyArray<ShuffleTableShape>
): string | undefined => {
  const shuffle = form.display?.shuffle
  if (shuffle === undefined) return undefined
  const fields = form.fields ?? []
  const byName = new Map(
    fields.flatMap((field) => {
      const name = fieldNameOf(field)
      return name === undefined ? [] : [[name, field] as const]
    })
  )
  const stray = (key: 'keepInPlace' | 'options'): string | undefined => {
    const name = (shuffle[key] ?? []).find((entry) => !byName.has(entry))
    return name === undefined
      ? undefined
      : `forms '${form.name}' display.shuffle.${key} names '${name}', which is not a field of the form`
  }
  const table = tables.find((candidate) => candidate.name === form.submitTo?.table)
  const choiceless = (shuffle.options ?? []).find((name) => {
    const field = byName.get(name)
    return field !== undefined && !offersChoices(field, table)
  })
  return (
    stray('keepInPlace') ??
    stray('options') ??
    (choiceless === undefined
      ? undefined
      : `forms '${form.name}' display.shuffle.options names '${choiceless}', a field that offers no choices to shuffle`)
  )
}

/** The first `display.shuffle` refusal across the forms, if any. */
export const validateFormShuffles = (
  forms: ReadonlyArray<ShuffleFormShape>,
  tables: ReadonlyArray<ShuffleTableShape>
): string | undefined =>
  forms.reduce<string | undefined>((acc, form) => acc ?? refuseShuffle(form, tables), undefined)
