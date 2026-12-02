/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The BANDS of a `matrix` drawing: which `groupBy` value each node carries, the
 * word a band is headed by, and the rows and columns each band holds.
 *
 * Split from `matrix-projection.ts`, which places the cells; a band only reads
 * the node fields an axis names, so it needs nothing of the cell ladder.
 */

import type { MatrixAxis } from '@/domain/models/app/pages/components/component-types/data/matrix'
import type {
  MatrixAxisEntry,
  MatrixColumnGroupView,
  MatrixRowGroupView,
  MatrixRowView,
} from '@/presentation/render/resolve/matrix-projection'

/** One record of the bound envelope — a node or an edge, read loosely. */
type GraphRecord = Readonly<Record<string, unknown>>

/** A non-empty string field, or nothing. Absence has one spelling here. */
const text = (record: GraphRecord, key: string): string | undefined => {
  const value = record[key]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * The per-id `groupBy` value for one axis's nodes.
 *
 * An axis declaring no `groupBy` maps every id to `undefined`, which is what
 * collapses the banding below into a single unnamed band — so "ungrouped" is
 * one end of the grouped case rather than a branch of its own.
 */
export const groupValuesOf = (
  nodes: readonly GraphRecord[],
  axis: MatrixAxis | undefined
): ReadonlyMap<string, string | undefined> =>
  new Map(
    nodes.map((node) => [
      text(node, 'id') ?? '',
      axis?.groupBy === undefined ? undefined : text(node, axis.groupBy),
    ])
  )

/**
 * The word each `groupBy` value is read as: the first `<groupBy>Label` a node
 * carrying that value publishes. A read that publishes none leaves the map
 * empty and every band headed by its raw value.
 */
export const groupLabelsOf = (
  nodes: readonly GraphRecord[],
  axis: MatrixAxis | undefined
): ReadonlyMap<string, string> => {
  const field = axis?.groupBy
  if (field === undefined) return new Map()
  return new Map(
    nodes
      .flatMap((node) => {
        const value = text(node, field)
        const label = text(node, `${field}Label`)
        return value === undefined || label === undefined ? [] : [[value, label] as const]
      })
      .toReversed()
  )
}

/** A band's value and, when its nodes name it, its word. */
const bandOf = (value: string | undefined, labels: ReadonlyMap<string, string>) => {
  if (value === undefined) return {}
  const label = labels.get(value)
  return label === undefined ? { value } : { value, label }
}

/** Band the rows by a node field. One band per distinct value, in row order. */
export const groupRows = (
  rows: readonly MatrixRowView[],
  values: ReadonlyMap<string, string | undefined>,
  labels: ReadonlyMap<string, string>
): readonly MatrixRowGroupView[] => {
  const distinct = [...new Set(rows.map((row) => values.get(row.id)))]
  return distinct.map((value) => ({
    ...bandOf(value, labels),
    rows: rows.filter((row) => values.get(row.id) === value),
  }))
}

/**
 * Band the columns by a node field — {@link groupRows} for the other axis, and
 * deliberately its mirror rather than a generalisation of it: the two bands hold
 * different things (`rows` / `columns`) and the shared part is one `Set`.
 *
 * Column order WITHIN a band is axis order, so `sortBy` keeps working inside
 * each band; the bands themselves come in first-appearance order along the axis.
 * A node not carrying the field lands in the unnamed band, exactly as a row does.
 */
export const groupColumns = (
  columns: readonly MatrixAxisEntry[],
  values: ReadonlyMap<string, string | undefined>,
  labels: ReadonlyMap<string, string>
): readonly MatrixColumnGroupView[] => {
  const distinct = [...new Set(columns.map((column) => values.get(column.id)))]
  return distinct.map((value) => ({
    ...bandOf(value, labels),
    columns: columns.filter((column) => values.get(column.id) === value),
  }))
}
