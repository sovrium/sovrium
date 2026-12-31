/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The part of a configuration the verdict and the data probe both read: each
 * table's id and name, each field's id, name, shown name and type.
 * Read loosely on purpose: the input is whatever the verb resolved or whatever
 * a model wrote, and a shape this module cannot read is simply empty.
 */

export interface FieldShape {
  readonly id: number | undefined
  readonly name: string
  /** What the person reads: the label when the field has one, its name otherwise. */
  readonly shownAs: string
  readonly type: string
}

export interface TableShape {
  readonly id: number | undefined
  readonly name: string
  readonly fields: ReadonlyArray<FieldShape>
  /** Whether the table declares an access rule: a `permissions` key that is not empty. */
  readonly accessRule: boolean
}

/** A `permissions` value that says something: anything but absent, `null` or an empty mapping. */
const declaresAccess = (permissions: unknown): boolean =>
  permissions !== undefined &&
  permissions !== null &&
  !(
    typeof permissions === 'object' &&
    !Array.isArray(permissions) &&
    Object.keys(permissions).length === 0
  )

export const asRecord = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

export const tablesOf = (
  config: Readonly<Record<string, unknown>> | undefined
): ReadonlyArray<TableShape> =>
  (Array.isArray(config?.['tables']) ? config['tables'] : []).map((raw: unknown) => {
    const table = asRecord(raw)
    return {
      id: typeof table['id'] === 'number' ? table['id'] : undefined,
      name: String(table['name'] ?? ''),
      fields: (Array.isArray(table['fields']) ? table['fields'] : []).map((rawField: unknown) => {
        const field = asRecord(rawField)
        const name = String(field['name'] ?? '')
        return {
          id: typeof field['id'] === 'number' ? field['id'] : undefined,
          name,
          shownAs: typeof field['label'] === 'string' ? field['label'] : name,
          type: String(field['type'] ?? ''),
        }
      }),
      accessRule: declaresAccess(table['permissions']),
    }
  })

/** Every table id and (table id, field id) pair before that is gone after. */
export const lostIds = (
  before: ReadonlyArray<TableShape>,
  after: ReadonlyArray<TableShape>
): ReadonlyArray<string> =>
  before.flatMap((table) => {
    const kept = after.find((candidate) => candidate.id === table.id)
    if (kept === undefined) return [`table ${String(table.id)} (${table.name})`]
    return table.fields
      .filter((field) => !kept.fields.some((candidate) => candidate.id === field.id))
      .map((field) => `field ${String(field.id)} (${field.name}) of table ${table.name}`)
  })
