/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The address and location questions of a form, checked when the config is
 * read: `address` only on an address question, `address.countries` only with
 * `address.autocomplete`, and an address or a location written by
 * `submitTo.mapping` only into a column that holds it (a `json` column for an
 * address, a `geolocation` column for a location).
 */

interface PlaceFieldShape {
  readonly kind: string
  readonly name?: string
  readonly inputType?: string
  readonly address?: { readonly autocomplete?: boolean; readonly countries?: readonly string[] }
}

interface PlaceFormShape {
  readonly name: string
  readonly submitTo: {
    readonly table?: string
    readonly mapping?: Readonly<Record<string, string>>
  }
  readonly fields?: ReadonlyArray<PlaceFieldShape>
}

interface PlaceTableShape {
  readonly name: string
  readonly fields?: ReadonlyArray<{ readonly name: string; readonly type?: string }>
}

/** The column type a question's answer is written into, by its kind. */
const COLUMN_FOR: Readonly<Record<string, { readonly kind: string; readonly type: string }>> = {
  address: { kind: 'an address', type: 'json' },
  location: { kind: 'a location', type: 'geolocation' },
}

/** Why one standalone question's address settings are refused, if they are. */
const settingsFault = (form: PlaceFormShape, field: PlaceFieldShape): string | undefined => {
  if (field.address === undefined) return undefined
  const question = `Form '${form.name}': question '${field.name ?? ''}'`
  if (field.inputType !== 'address') {
    return `${question} sets address, which only an address question takes`
  }
  return field.address.countries !== undefined && field.address.autocomplete !== true
    ? `${question} sets address.countries without address.autocomplete`
    : undefined
}

/** The type of `column` in `table`, when both are declared. */
const columnTypeOf = (
  tables: ReadonlyArray<PlaceTableShape>,
  table: string | undefined,
  column: string
): string | undefined =>
  tables
    .find((candidate) => candidate.name === table)
    ?.fields?.find((field) => field.name === column)?.type

/** Why a mapped address or location is refused, if it is: its column holds another type. */
const mappingFault = (
  form: PlaceFormShape,
  field: PlaceFieldShape,
  tables: ReadonlyArray<PlaceTableShape>
): string | undefined => {
  const expected = COLUMN_FOR[field.inputType ?? '']
  const target = field.name === undefined ? undefined : form.submitTo.mapping?.[field.name]
  if (expected === undefined || target === undefined) return undefined
  const type = columnTypeOf(tables, form.submitTo.table, target)
  return type === undefined || type === expected.type
    ? undefined
    : `Form '${form.name}': question '${field.name ?? ''}' is ${expected.kind}, which submitTo.mapping can write only into a ${expected.type} column; '${target}' is ${type}`
}

/** The first address or location question of the forms refused, with its sentence. */
export const validateFormPlaces = (
  forms: ReadonlyArray<PlaceFormShape>,
  tables: ReadonlyArray<PlaceTableShape>
): string | undefined =>
  forms
    .flatMap((form) =>
      (form.fields ?? [])
        .filter((field) => field.kind === 'standalone')
        .map((field) => settingsFault(form, field) ?? mappingFault(form, field, tables))
    )
    .find((fault) => fault !== undefined)
