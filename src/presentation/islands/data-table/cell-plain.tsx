/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The cells a column draws when it declares no type and no format of its own:
 * the value as text, or as chips when it is a list — and the one rule that
 * says which columns hold a list even when a row does not carry one.
 */

import {
  countPlacesByKind,
  countReferencePlaces,
} from '@/domain/models/app/env-reference-place-service'
import { EMPTY_VALUE, isMissing } from './cell-empty'
import { ArrayChipsCell } from './cell-renderers'
import { PlacesCountCell } from './cells/places-count-cell'
import type { DataTableCellContext } from './island/table-features'
import type { DataTableColumn } from '@/domain/models/app/pages/components/component-types/data/table/schema'

/** An entry of a listed value that is an object, e.g. a system row's `{ type, name }`. */
const isObjectEntry = (entry: unknown): entry is Readonly<Record<string, unknown>> =>
  typeof entry === 'object' && entry !== null

/** An object entry reads by its `label`, else its `name`; any other entry as itself. */
const entryText = (entry: unknown): string => {
  if (!isObjectEntry(entry)) return String(entry ?? '')
  return String(entry['label'] ?? entry['name'] ?? '')
}

/**
 * A column with no type and no format of its own: the value as text, as TanStack
 * prints it — except a LIST, which reads as one chip per entry (an object entry
 * by its label or name), and as the empty-cell dash when it holds nothing.
 * Printed as text, a list of objects read `[object Object]` and a list of
 * strings ran together as `a,b`.
 *
 * A list whose every entry is a place in words, `{ kind, words }` (the
 * Environment read's `usedByPlaces`), reads as how many things it names, by
 * kind, with the words one press away (`PlacesCountCell`); so does a list
 * whose every entry is a configuration path (`usedBy`), its paths one press
 * away. A chip per place is a sentence nobody reads across a row.
 *
 * An absent value (`null`, `undefined`, `''`) is the muted dash every typed
 * cell already draws: a blank cell beside a dashed one reads as "not loaded"
 * rather than "none".
 */
export const renderPlainCell = ({ getValue }: DataTableCellContext): React.ReactNode => {
  const value = getValue()
  if (Array.isArray(value)) return renderListValue(value)
  return isMissing(value) ? EMPTY_VALUE : String(value)
}

/** An entry naming a place in words: `{ kind, words }`, with the noun its count prints when sent. */
const isWordedPlace = (
  entry: unknown
): entry is { readonly kind: string; readonly noun?: string; readonly words: string } =>
  isObjectEntry(entry) &&
  typeof entry['kind'] === 'string' &&
  typeof entry['words'] === 'string' &&
  (entry['noun'] === undefined || typeof entry['noun'] === 'string')

/** A list of places, counted by kind with what each one shows; `undefined` for any other list. */
const placesOf = (
  value: readonly unknown[]
): { readonly count: string; readonly places: readonly string[] } | undefined => {
  if (value.every(isWordedPlace)) {
    // Counted by the stable kind; each count prints the noun the read sent for it.
    const count = countPlacesByKind(
      value.map((place) => place.kind),
      (kind) => value.find((place) => place.kind === kind)?.noun
    )
    return count === undefined ? undefined : { count, places: value.map((place) => place.words) }
  }
  if (!value.every((entry) => typeof entry === 'string')) return undefined
  const count = countReferencePlaces(value)
  return count === undefined ? undefined : { count, places: value }
}

/** A plain list: counted places when every entry is one, else one chip per entry. */
const renderListValue = (value: readonly unknown[]): React.ReactNode => {
  const listed = placesOf(value)
  return listed === undefined ? (
    <ArrayChipsCell value={value.map(entryText)} />
  ) : (
    <PlacesCountCell
      count={listed.count}
      places={listed.places}
    />
  )
}

/**
 * A column the grid itself edits as a LIST (a `multiple` row editor writes its
 * field): chips, and the empty-cell dash both for an empty list and for a value
 * the row does not carry. An absent list is one the server could not read, and
 * it must not read as blank text beside rows that print a dash for "none".
 */
export const renderListCell = ({ getValue }: DataTableCellContext): React.ReactNode => {
  const value = getValue()
  return <ArrayChipsCell value={Array.isArray(value) ? value.map(entryText) : value} />
}

/** The fields a `multiple` row editor in this grid writes — columns that hold a list. */
export const listEditedFields = (columns: readonly DataTableColumn[]): ReadonlySet<string> =>
  new Set(
    columns.flatMap((col) =>
      'field' in col
        ? []
        : col.actions.flatMap((item) =>
            item.editSelect?.multiple === true ? [item.editSelect.field] : []
          )
    )
  )
