/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  newRecordValuesOf,
  type Condition,
  type NewRecordValue,
} from '@/domain/models/app/tables/new-record-values-service'
import type { TypeSpecificResolvedInputs } from './resolve-type-specific-inputs'
import type { ComponentOfType } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'

/** The render-time-only key a grid carries what its configured view says of a new record under. */
export const VIEW_NEW_RECORD_KEY = '_viewNewRecord'

/** What the view a grid is configured with says of a record created in it, for its reader. */
export interface ViewNewRecord {
  /** The view's id. */
  readonly view: string
  /** The fields she may both read and write by her own permissions. */
  readonly fields: readonly string[]
  /** The conditions every row of the view meets, on those fields alone. */
  readonly conditions: readonly Condition[]
}

type NewRecordValues = Readonly<Record<string, NewRecordValue>>

/**
 * The value a record created in this grid takes, on each field the grid's
 * declared filter leaves one value for (`newRecordValuesOf`), carried beside the
 * field's other facts as `newValue`. The browser sends it as it is, on every
 * road into a new record: the last row, an empty grid's button, pasted rows.
 *
 * A grid reading through a view of its table takes what that view leaves one
 * value for too, as `viewValue`: it holds while she reads through that view,
 * where `newValue` holds in any she picks. A field the view does not show is
 * named only when she may read and write it herself.
 *
 * Nothing on a grid that creates no record, nor on a field its reader may not
 * read or write: the first is not among her inputs, the second is `readOnly`.
 * Read before anything she searches or narrows, which is the browser's alone.
 */
export function withNewRecordValues(
  inputs: TypeSpecificResolvedInputs,
  table: Tables[number],
  component: ComponentOfType<'table'>
): TypeSpecificResolvedInputs {
  const meta = inputs.dataTableFieldMeta
  const props = (component.props ?? {}) as {
    readonly _canCreate?: boolean
    readonly [VIEW_NEW_RECORD_KEY]?: ViewNewRecord
  }
  if (meta === undefined || component.readOnly === true || props._canCreate === false) return inputs
  const { filter } = (component.dataSource ?? {}) as { readonly filter?: readonly Condition[] }
  const view = props[VIEW_NEW_RECORD_KEY]
  const own = Object.fromEntries(
    Object.entries(newRecordValuesOf(filter, table.fields)).filter(
      ([name]) =>
        meta[name] !== undefined &&
        !isReadOnly(meta[name]) &&
        (view === undefined || view.fields.includes(name))
    )
  )
  const given =
    view === undefined ? ownEntries(own, meta) : viewEntries(own, view, { filter, table, meta })
  if (given.length === 0) return inputs
  return { ...inputs, dataTableFieldMeta: { ...meta, ...Object.fromEntries(given) } }
}

type MetaEntry = readonly [string, object]

/** Each field the grid's own filter gives a value, with it. */
const ownEntries = (
  own: NewRecordValues,
  meta: Readonly<Record<string, unknown>>
): readonly MetaEntry[] =>
  Object.entries(own).map(([name, newValue]) => [name, { ...(meta[name] as object), newValue }])

/**
 * Each field the filter or the view gives a value, with what holds in any view
 * and what holds through this one: `null` where the two leave no value.
 */
const viewEntries = (
  own: NewRecordValues,
  view: ViewNewRecord,
  grid: {
    readonly filter: readonly Condition[] | undefined
    readonly table: Tables[number]
    readonly meta: Readonly<Record<string, unknown>>
  }
): readonly MetaEntry[] => {
  const through = newRecordValuesOf([...(grid.filter ?? []), ...view.conditions], grid.table.fields)
  return grid.table.fields.flatMap(({ name, type }): readonly MetaEntry[] => {
    const [newValue, value] = [own[name], view.fields.includes(name) ? through[name] : undefined]
    if (newValue === undefined && value === undefined) return []
    const entry = (grid.meta[name] ?? { type }) as object
    return [
      [
        name,
        {
          ...entry,
          ...(newValue !== undefined && { newValue }),
          ...(value !== newValue && { viewValue: { view: view.view, value: value ?? null } }),
        },
      ],
    ]
  })
}

const isReadOnly = (entry: unknown): boolean =>
  (entry as { readonly readOnly?: unknown }).readOnly === true
