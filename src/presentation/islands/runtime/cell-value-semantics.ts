/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a STORED cell value reads — the single decoding every surface that shows
 * or edits a record value shares.
 *
 * The same logical value reaches the browser in several shapes: a native type
 * on PostgreSQL, a narrower one on SQLite (no boolean, no array), and a string
 * form after a JSON round-trip, a CSV import or an HTML form encoding. Deciding
 * what those shapes MEAN is one decision, and a second copy of it lets a value
 * read one way where it is DISPLAYED and another way where it is EDITED.
 *
 * Three readings every surface must share:
 *
 * - boolean, read vs editable grid cell: `'on'` — the form encoding of a ticked
 *   checkbox — is a tick in both, and so is `' true'`;
 * - boolean, grid vs CRUD form: SQLite has no boolean type and stores a ticked
 *   checkbox as `1`, so a strict `value === 'true'` would render it UNCHECKED;
 * - list, read cell vs multi-select editor: empty comma segments are dropped,
 *   because `'a,,b'` read as `['a', '', 'b']` would write the `''` back, which
 *   PostgreSQL rejects against the per-entry membership CHECK.
 *
 * This module lives under `islands/runtime/` rather than under `data-table/`
 * because the CRUD form reads it too. A shared decision filed under one of its
 * consumers is a decision the next consumer will not find.
 */

/**
 * Read a stored value as a boolean.
 *
 * The same logical `true` arrives in several shapes: a real `BOOLEAN` on
 * PostgreSQL, `INTEGER` 0/1 on SQLite (which has no boolean type), and the
 * string forms that reach a surface through a JSON round-trip, a CSV import or
 * an HTML form encoding (`'on'`). Anything else — `null`, an object, a word that
 * is not an affirmative — reads as `false`.
 */
export function readsAsTrue(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value !== 'string') return false
  const text = value.trim().toLowerCase()
  return text === 'true' || text === '1' || text === 'yes' || text === 'on'
}

/**
 * Empty entries are dropped from every branch below, not just from the
 * comma-separated one.
 *
 * An empty entry is never a value a list field can hold: a `multi-select`
 * carries a per-entry membership CHECK that `''` fails outright, and an `array`
 * field renders one for a chip with nothing in it. Dropping it in ONE branch
 * was the whole `'a,,b'` defect — the editor kept what the cell had already
 * discarded, then wrote it back.
 */
const withoutEmptyEntries = (entries: readonly string[]): readonly string[] =>
  entries.filter((entry) => entry !== '')

/**
 * Read a stored list-valued cell as a string array — the `array` field type,
 * and `multi-select`, which is an array of declared options.
 *
 * The same list arrives in three shapes: a real array on PostgreSQL, the JSON
 * text of one on SQLite, and a comma-joined string from rows written before the
 * inline editor existed. Reading only the first would make an editor open EMPTY
 * over a populated cell — and then write that emptiness back.
 *
 * A scalar that is neither array nor string (a lone number, say) reads as a
 * one-entry list rather than as nothing. That is the wider of the two readings
 * this function replaced, chosen deliberately: a stored value that renders as a
 * chip can be seen and corrected, whereas one that renders as the em-dash
 * placeholder is indistinguishable from an empty cell.
 */
export function readsAsList(value: unknown): readonly string[] {
  if (Array.isArray(value)) return withoutEmptyEntries(value.map((entry) => String(entry)))
  if (typeof value !== 'string') {
    return value === null || value === undefined ? [] : withoutEmptyEntries([String(value)])
  }

  const trimmed = value.trim()
  if (trimmed === '') return []
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (Array.isArray(parsed)) return withoutEmptyEntries(parsed.map((entry) => String(entry)))
    } catch {
      // Not JSON after all — fall through to the comma-joined reading.
    }
  }
  return withoutEmptyEntries(trimmed.split(',').map((entry) => entry.trim()))
}

/**
 * The names of the sheets a `sheet` field holds, in tab order: what a grid
 * cell, a kanban card and a record detail show of it, one badge each, never a
 * cell value. Reads a list's summary and a record's document alike; anything
 * else holds no sheet.
 */
export const sheetNamesOf = (value: unknown): readonly string[] => {
  const sheets: unknown =
    typeof value === 'object' && value !== null ? (value as { sheets?: unknown }).sheets : undefined
  return Array.isArray(sheets)
    ? sheets.flatMap((sheet: unknown) => {
        const name: unknown =
          typeof sheet === 'object' && sheet !== null
            ? (sheet as { name?: unknown }).name
            : undefined
        return typeof name === 'string' ? [name] : []
      })
    : []
}
