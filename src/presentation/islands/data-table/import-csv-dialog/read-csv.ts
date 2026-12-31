/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { CsvPreview, CsvSeparator } from './types'

/** The separators a spreadsheet export uses, in the order a tie is settled. */
const SEPARATORS: readonly CsvSeparator[] = [',', ';', '\t']

/** How many times `separator` occurs in `line`. */
const occurrences = (line: string, separator: string): number => line.split(separator).length - 1

/**
 * The separator a file's header line is written with: the one it holds most
 * of, outside quotation marks. A French spreadsheet exports with `;` — its
 * decimal comma would split a number in two — and a tab-separated paste holds
 * tabs; a comma wins a tie, and a single-column file, which holds none, reads
 * as comma-separated.
 */
export function detectSeparator(content: string): CsvSeparator {
  const [header = ''] = content
    .trimStart()
    .replaceAll(/"[^"]*"/g, '')
    .split(/[\r\n]/, 1)
  return SEPARATORS.reduce<CsvSeparator>(
    (best, candidate) =>
      occurrences(header, candidate) > occurrences(header, best) ? candidate : best,
    ','
  )
}

/**
 * One cell and what ends it. A cell in quotation marks is everything between
 * them, separators and line breaks included; a quotation mark that opens no
 * such cell (`27" screen`, or one never closed) is a character like another.
 */
const cellPattern = (separator: CsvSeparator): RegExp =>
  new RegExp(
    `(?: *"([^"]*(?:""[^"]*)*)" *|([^${separator}\\r\\n]*))(${separator}|\\r\\n|[\\r\\n]|$)`,
    'g'
  )

/**
 * A cell's value: trimmed, and without the `'` that marks a text starting like
 * a formula, which every CSV this app writes carries (`escapeCsvCell`) and a
 * spreadsheet hides. A `'` before anything else is the reader's own.
 */
const cellValue = (text: string): string => text.trim().replace(/^'(?=[=+\-@])/, '')

/** The rows of a CSV file, split into cells; a blank line is no row. */
function* readRows(content: string, separator: CsvSeparator): Generator<readonly string[]> {
  let row: readonly string[] = []
  for (const [, quoted, plain = '', end] of content.matchAll(cellPattern(separator))) {
    row = [...row, cellValue(quoted?.replaceAll('""', '"') ?? plain)]
    if (end === separator) continue
    if (row.join(separator).trim() !== '') yield row
    row = []
  }
}

/**
 * Parse a CSV string: its header, every data row and the separator it was
 * written with. The preview draws the first rows; the import reads them all.
 */
export function parseCsvPreview(content: string): CsvPreview {
  const separator = detectSeparator(content)
  const [headers = [], ...rows] = readRows(content, separator)
  return { headers, rows, separator }
}
