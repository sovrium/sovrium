/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** A span a table cell may keep: a whole number from 1 to 100, written plainly. */
const isBoundedSpan = (value: string | undefined): boolean =>
  value !== undefined && /^[1-9]\d?$|^100$/.test(value)

/**
 * The `<td>` and `<th>` transform of the rich-text sanitizer: `colspan` and
 * `rowspan` are kept only as whole numbers from 1 to 100, so a cell written by
 * a stranger cannot stretch a table across thousands of columns or rows. A
 * value outside is dropped, and the cell takes its default span of one.
 */
export const cellSpanBounded = (
  tagName: string,
  attribs: Readonly<Record<string, string>>
): { readonly tagName: string; readonly attribs: Record<string, string> } => ({
  tagName,
  attribs: Object.fromEntries(
    Object.entries(attribs).filter(
      ([name, value]) => (name !== 'colspan' && name !== 'rowspan') || isBoundedSpan(value)
    )
  ),
})
