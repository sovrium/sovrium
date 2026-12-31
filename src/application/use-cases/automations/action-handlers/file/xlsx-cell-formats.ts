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
import {
  columnIndexOf,
  decodeText,
  locateSheet,
  openPackage,
  readXlsx,
  worksheetParts,
  type PartMap,
} from './xlsx-parse'
import { allMatches, attrOf, readSharedStrings, readStyleFormatCodes } from './xlsx-xml'
import type { RawCell } from '@/domain/models/import/inferred-types-service'
import type { DeclaredColumn } from '@/domain/models/import/tabular-adapter-service'

const ROW_PATTERN = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g
const CELL_PATTERN = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g

/**
 * A cell with its content, up to its end, its row's end or the next cell, so
 * the scan stays linear on a cell nobody closed; an empty `<c … />` is skipped.
 */
const CELL_WITH_CONTENT = /<c(\s[^<>]*)?(?<!\/)>([^<]*(?:<(?!\/c>|\/row>|c[\s/>])[^<]*)*)/g

/** The first text of a cell that is not blank: its value, or its inline string. */
const FILLED_TEXT = /<[vt](?:\s[^<>]*)?(?<!\/)>([^<]*[^<\s])/

/** Whether a worksheet holds one cell that is not empty; read up to that cell. */
const holdsSomething = (xml: string, sharedStrings: readonly string[]): boolean =>
  xml.matchAll(CELL_WITH_CONTENT).some(([, attributes = '', content = '']) => {
    const text = FILLED_TEXT.exec(content)?.[1]
    if (text === undefined || attrOf(attributes, 't') !== 's') return text !== undefined
    return (sharedStrings[Number(text)] ?? '').trim() !== ''
  })

/** The names of the sheets after the first that hold something, in file order. */
const otherSheetsOf = (parts: PartMap): readonly string[] => {
  const others = worksheetParts(parts).slice(1)
  if (others.length === 0) return []
  const sharedStrings = readSharedStrings(decodeText(parts.get('xl/sharedStrings.xml')) ?? '')
  // Each part is read once, however many sheets of the workbook name it.
  const filled = new Set(
    [...new Set(others.map(({ part }) => part))].filter((part) =>
      holdsSomething(decodeText(parts.get(part ?? '')) ?? '', sharedStrings)
    )
  )
  return others.filter(({ part }) => filled.has(part)).map(({ name }) => name)
}

/**
 * Every body cell's number format code (rows after the first), by column index;
 * a cell in the General format, or with no style, contributes nothing.
 */
const bodyFormatsOf = (parts: PartMap): ReadonlyMap<number, readonly string[]> => {
  const located = locateSheet(parts, undefined)
  if (!located.ok) return new Map()
  const codes = readStyleFormatCodes(decodeText(parts.get('xl/styles.xml')) ?? '')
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
 * A workbook read for `sovrium import`: its first sheet's grid with each column
 * read through its number formats, what those formats declare, as
 * `adaptTabularGrid` takes them (`withXlsxFormats`), and the names of the other
 * sheets that hold something. The same named failure as `readXlsx` otherwise.
 */
export const readXlsxForImport = (
  bytes: Uint8Array
):
  | {
      readonly ok: true
      readonly grid: readonly (readonly RawCell[])[]
      readonly layout: {
        readonly declared: readonly (DeclaredColumn | undefined)[]
        readonly otherSheets: readonly string[]
      }
    }
  | { readonly ok: false; readonly message: string } => {
  const read = readXlsx(bytes, undefined)
  if (!read.ok) return read
  const opened = openPackage(bytes)
  if (!opened.ok) return opened
  const { grid, declared } = withXlsxFormats(read.parsed.rows, bodyFormatsOf(opened.parts))
  return { ok: true, grid, layout: { declared, otherSheets: otherSheetsOf(opened.parts) } }
}
