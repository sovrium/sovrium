/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The number format each body cell of a `.xlsx` sheet shows, by column — the
 * fact `readXlsx` folds away (a date format becomes an ISO instant, a euro
 * format a bare number). `sovrium import` reads it to type a column of dates
 * as `date` and a column of euro amounts as a euro `currency`.
 *
 * Behind the same package gate as `readXlsx`: a workbook it refuses yields no
 * formats, and the import then reads the values alone.
 */

import { withXlsxFormats } from '@/domain/models/import/xlsx-format-service'
import { columnIndexOf, decodeText, locateSheet, openPackage, readXlsx } from './xlsx-parse'
import { allMatches, attrOf, readStyleFormatCodes } from './xlsx-xml'
import type { RawCell } from '@/domain/models/import/inferred-types-service'
import type { DeclaredColumn } from '@/domain/models/import/tabular-adapter-service'

const ROW_PATTERN = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g
const CELL_PATTERN = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g

/**
 * Every body cell's number format code (rows after the first), by column index;
 * a cell in the General format, or with no style, contributes nothing.
 */
export const readXlsxBodyFormats = (
  bytes: Uint8Array,
  sheet: string | number | undefined
): ReadonlyMap<number, readonly string[]> => {
  const opened = openPackage(bytes)
  if (!opened.ok) return new Map()
  const located = locateSheet(opened.parts, sheet)
  if (!located.ok) return new Map()
  const codes = readStyleFormatCodes(decodeText(opened.parts.get('xl/styles.xml')) ?? '')
  const pairs = allMatches(located.sheet.xml, ROW_PATTERN).flatMap((row, rowPosition) => {
    const rowNumber = Number(attrOf(row[1] ?? '', 'r') ?? rowPosition + 1)
    if (rowNumber <= 1) return []
    return allMatches(row[2] ?? '', CELL_PATTERN).flatMap((cell, cellPosition) => {
      const code = codes[Number(attrOf(cell[1] ?? '', 's') ?? Number.NaN)]
      return code === undefined
        ? []
        : [[columnIndexOf(attrOf(cell[1] ?? '', 'r'), cellPosition), code] as const]
    })
  })
  const grouped = Map.groupBy(pairs, ([column]) => column)
  return new Map([...grouped].map(([column, cells]) => [column, cells.map(([, code]) => code)]))
}

/**
 * A sheet read for `sovrium import`: its grid with each column read through its
 * number formats, and what those formats declare, as `adaptTabularGrid` takes
 * them (`withXlsxFormats`). The same named failure as `readXlsx` otherwise.
 */
export const readXlsxForImport = (
  bytes: Uint8Array
):
  | {
      readonly ok: true
      readonly grid: readonly (readonly RawCell[])[]
      readonly layout: { readonly declared: readonly (DeclaredColumn | undefined)[] }
    }
  | { readonly ok: false; readonly message: string } => {
  const read = readXlsx(bytes, undefined)
  if (!read.ok) return read
  const { grid, declared } = withXlsxFormats(
    read.parsed.rows,
    readXlsxBodyFormats(bytes, undefined)
  )
  return { ok: true, grid, layout: { declared } }
}
