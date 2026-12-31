/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who may create the related record from a link's picker, carried from the page
 * pass that knows the reader to the surfaces that draw one: the grid
 * ({@link withRelatedCreateGates}), a record sheet and an edit form
 * ({@link relatedCreateOverlay}).
 */

/**
 * Merge the per-field related-create gates the data-source resolver stamped
 * into each field's `edit` bag.
 *
 * `canCreateRelated` cannot ride `EDIT_META_KEYS`: that allowlist reads
 * DECLARED FIELD PROPERTIES off `app.tables`, and this is a per-session
 * permission answer that only exists once a session is known. Merging it into
 * the same bag — rather than adding a parallel island prop — means the picker
 * keeps reading one source (`editMetaOf(props.fieldMeta)`) instead of
 * reconciling two for one decision.
 *
 * It lives in its own module rather than beside `EDIT_META_KEYS`
 * (`resolve-field-cell-meta.ts`) because this is the one entry in that bag
 * whose value does NOT come from the table schema — a distinction worth a file
 * boundary.
 */

/** A field's metadata bag as the data-table island receives it. */
interface FieldMetaEntry {
  readonly edit?: Record<string, unknown>
}

export function withRelatedCreateGates(
  fieldMeta: Record<string, unknown> | undefined,
  gates: Readonly<Record<string, boolean>> | undefined
): Record<string, unknown> | undefined {
  if (!fieldMeta || !gates) return fieldMeta
  return Object.fromEntries(
    Object.entries(fieldMeta).map(([name, meta]) => {
      const gate = gates[name]
      const entry = meta as FieldMetaEntry | undefined
      // A field with no `edit` bag declares no `relatedTable`, so there is no
      // related table to gate and nothing to merge.
      if (gate === undefined || !entry?.edit) return [name, meta]
      return [name, { ...entry, edit: { ...entry.edit, canCreateRelated: gate } }]
    })
  )
}

/**
 * The render-time-only key a sheet, an edit form or an expandable grid is
 * stamped under with the tables this reader may create a record in from a link
 * (`resolve/related-create-stamp.ts`). It stays on the server.
 */
export const CREATABLE_TABLES_KEY = '_creatableTables'

/** The tables the page pass stamped on a component's props; none without a stamp. */
export const creatableTablesOf = (props: unknown): readonly string[] => {
  const stamped = (props as Readonly<Record<string, unknown>> | undefined)?.[CREATABLE_TABLES_KEY]
  return Array.isArray(stamped) ? (stamped as readonly string[]) : []
}

/**
 * `createsRelated: true` for a link that says `allowCreate`, names its records
 * by a field, and points at a table this reader may create in; nothing for any
 * other column. One positive answer, so the browser is never told of a creation
 * she is refused.
 */
export const relatedCreateOverlay = (
  column: Readonly<Record<string, unknown>> | undefined,
  creatable: readonly string[] | undefined
): { readonly createsRelated?: true } =>
  column?.['type'] === 'relationship' &&
  column['allowCreate'] === true &&
  typeof column['displayField'] === 'string' &&
  creatable?.includes(String(column['relatedTable'])) === true
    ? { createsRelated: true }
    : {}

/** An edit form's fields, each link carrying {@link relatedCreateOverlay}. */
export const withRelatedCreates = <D extends { readonly name: string }>(
  defs: readonly D[],
  table: { readonly fields: readonly { readonly name: string }[] } | undefined,
  props: unknown
): readonly (D & { readonly createsRelated?: true })[] => {
  const creatable = creatableTablesOf(props)
  if (creatable.length === 0) return defs
  return defs.map((def) => ({
    ...def,
    ...relatedCreateOverlay(
      table?.fields.find((field) => field.name === def.name),
      creatable
    ),
  }))
}
