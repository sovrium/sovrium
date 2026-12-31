/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A Markdown table for a FILE: what the template scaffold writes and the figures block
 * `coverage:figures` prints to paste into a record. `CLI Voice Drift` lists this file as
 * content-only, because its separator row is the formatter's shape, not a terminal rule.
 */

/** A Markdown table laid out as the formatter writes it (padded cells, dashed separator). */
export const markdownTable = (
  header: readonly string[],
  rows: readonly (readonly string[])[]
): string => {
  const widths = header.map((title, column) =>
    Math.max(3, title.length, ...rows.map((row) => (row[column] ?? '').length))
  )
  const line = (cells: readonly string[]): string =>
    `| ${cells.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join(' | ')} |`
  return [
    line(header),
    line(widths.map((width) => '-'.repeat(width))),
    ...rows.map((row) => line(header.map((_, column) => row[column] ?? ''))),
  ].join('\n')
}
