/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { CartesianSeries } from './cartesian-marks'
import type { CartesianRowInput } from './cartesian-rows'
import type { ReactElement } from 'react'

/**
 * A cartesian chart's figures for assistive technology: the chart itself is
 * one image named by its title, so its values are also given as a table,
 * hidden on screen and named as the chart is, one row per category and one
 * column per series, each value formatted as the tooltip formats it.
 *
 * The wrapper is the usual visually-hidden box; the table inside it is scaled
 * to nothing rather than restyled, so it keeps its table display and with it
 * its table semantics in every browser. A series heading is named rather
 * than written, so the legend stays the one place its word is printed.
 */
export function ChartValueTable({
  name,
  rows,
  series,
  categoryLabel,
  valueLabel,
}: {
  readonly name: string
  readonly rows: readonly CartesianRowInput[]
  readonly series: readonly CartesianSeries[]
  readonly categoryLabel: (key: string) => string
  readonly valueLabel: (value: number) => string
}): ReactElement {
  return (
    <div className="sr-only">
      <table
        aria-label={name}
        className="origin-top-left scale-0"
      >
        <thead>
          <tr>
            <td />
            {series.map((s) => (
              <th
                key={s.field}
                scope="col"
                aria-label={s.label}
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">{categoryLabel(row.label ?? row.key)}</th>
              {series.map((s) => {
                const value = row.raw[s.field]
                return <td key={s.field}>{value === undefined ? '' : valueLabel(value)}</td>
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
