/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isEmptyCell, type RawCell } from './inferred-types-service'
import { sheetSizeOfRuns, sheetSizeRefusal } from './sheet-size-service'
import type { DeclaredColumn } from './tabular-adapter-service'

/**
 * The first sheet of an OpenDocument spreadsheet's `content.xml`, as a grid
 * `adaptTabularGrid` reads, with no office engine.
 *
 * - Each cell's `office:value-type` is read: a `float`, `percentage` or
 *   `currency` cell is its `office:value`, a `date` its `office:date-value`,
 *   a `boolean` its `office:boolean-value`, anything else its text.
 * - A column whose every filled body cell is a `date` with no time of day is
 *   declared a `date`; one whose every filled body cell is a `currency` in
 *   one currency is declared a `currency` in it.
 * - Repeats (`table:number-columns-repeated`, `table:number-rows-repeated`)
 *   are expanded only up to the last filled cell of a row and the last filled
 *   row of the sheet: the padding LibreOffice writes to the sheet's edge costs
 *   nothing. What remains is counted BEFORE anything is expanded or padded:
 *   its rows times its widest row (`sheet-size-service.ts`).
 *
 * Scanned with fixed patterns, never a general XML parser: a DOCTYPE or an
 * entity declaration refuses the file, and only the five predefined entities
 * and character references are decoded. The scan is linear in the file's
 * length: the opening and closing tags of an element are found in ONE pass
 * each, and an element's content runs to the next of its tags, so an element
 * with no closing tag ends where the next one starts rather than sending a
 * pattern through the rest of the file.
 */

/** A repeat count read from the file, capped so a sum of them stays a safe integer. */
const MAX_REPEAT = 2 ** 31

/** The sheet's opening tag: `<table:table` and not `<table:table-row`. */
const TABLE_OPEN = /<table:table(?=[\s/>])[^<>]*>/
const TABLE_CLOSE = '</table:table>'

/** An element's tags, opening (its attributes, `/` when it closes itself) or closing. */
const tagsOf = (name: string): Readonly<RegExp> =>
  new RegExp(`<${name}(?=[\\s/>])([^<>]*?)(\\/?)>|<\\/${name}>`, 'g')

const TABLE_TAGS = tagsOf('table:table')
const ROW_TAGS = tagsOf('table:table-row')
const CELL_TAGS = tagsOf('table:(?:covered-)?table-cell')
const PARAGRAPH_TAGS = tagsOf('text:p')

/** One element as written: its attributes and its content (none when it closes itself). */
interface Element {
  readonly attributes: string
  readonly inner: string | undefined
}

/**
 * Every element `tags` finds in `text`, in order, in one pass: an element's
 * content runs from its opening tag to the next tag of the same name, its
 * closing tag or, when it has none, the next element's opening tag.
 */
const elementsOf = (text: string, tags: Readonly<RegExp>): readonly Element[] => {
  const found = [...text.matchAll(tags)]
  return found.flatMap((tag, index) => {
    const [whole, attributes, selfClosing] = tag
    if (attributes === undefined) return []
    const start = tag.index + whole.length
    const end = found[index + 1]?.index ?? text.length
    return [{ attributes, inner: selfClosing === '/' ? undefined : text.slice(start, end) }]
  })
}

/** The first sheet's content, or `undefined` when there is none. */
const firstSheetOf = (contentXml: string): string | undefined => {
  const open = TABLE_OPEN.exec(contentXml)
  if (open === null) return undefined
  const start = open.index + open[0].length
  const end = contentXml.indexOf(TABLE_CLOSE, start)
  return end < 0 ? undefined : contentXml.slice(start, end)
}

const PREDEFINED: Readonly<Record<string, string>> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
}

const decode = (text: string): string =>
  text.replace(
    /&(?:#x([0-9a-fA-F]{1,6})|#([0-9]{1,7})|(lt|gt|amp|quot|apos));/g,
    (whole, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
      if (name !== undefined) return PREDEFINED[name] ?? whole
      const code = hex !== undefined ? parseInt(hex, 16) : parseInt(dec ?? '', 10)
      return code > 0 && code <= 0x10_ff_ff ? String.fromCodePoint(code) : whole
    }
  )

const attribute = (attributes: string, name: string): string | undefined => {
  const found = new RegExp(`\\b${name}="([^"]*)"`).exec(attributes)?.[1]
  return found === undefined ? undefined : decode(found)
}

const repeatOf = (attributes: string, name: string): number => {
  const value = Number(attribute(attributes, name) ?? '1')
  return Number.isInteger(value) && value >= 1 ? Math.min(value, MAX_REPEAT) : 1
}

/** One cell as read: its value, its type and its currency. */
interface OdsCell {
  readonly value: RawCell
  readonly type: string | undefined
  readonly currency: string | undefined
}

/**
 * The text nodes of one paragraph, in order, joined: each line break element
 * is a line feed and every other element contributes only the text it holds.
 * The tags are split on, never removed from a string that is scanned again,
 * and the result is a plain-text cell value, escaped wherever it is drawn.
 */
const textOfParagraph = (content: string): string =>
  content
    .split(/<text:line-break\s*\/>/)
    .map((line) => line.split(/<[^>]+>/).join(''))
    .join('\n')

const textOfCell = (inner: string | undefined): string =>
  elementsOf(inner ?? '', PARAGRAPH_TAGS)
    .map(({ inner: content }) => decode(textOfParagraph(content ?? '')))
    .join('\n')

const cellOf = (attributes: string, inner: string | undefined): OdsCell => {
  const type = attribute(attributes, 'office:value-type')
  const currency = attribute(attributes, 'office:currency')
  const number = Number(attribute(attributes, 'office:value'))
  const value: RawCell =
    (type === 'float' || type === 'percentage' || type === 'currency') && Number.isFinite(number)
      ? number
      : type === 'date'
        ? (attribute(attributes, 'office:date-value') ?? textOfCell(inner))
        : type === 'boolean'
          ? attribute(attributes, 'office:boolean-value') === 'true'
          : textOfCell(inner)
  return { value: value === '' ? undefined : value, type, currency }
}

const isFilled = (cell: OdsCell): boolean => cell.value !== undefined

/** A row as runs of one cell repeated, its trailing empty runs dropped. */
interface Run<T> {
  readonly item: T
  readonly repeat: number
}

const trimRuns = <T>(runs: readonly Run<T>[], filled: (item: T) => boolean): readonly Run<T>[] => {
  const last = runs.findLastIndex((run) => filled(run.item))
  return runs.slice(0, last + 1)
}

const widthOf = (runs: readonly Run<OdsCell>[]): number =>
  runs.reduce((sum, run) => sum + run.repeat, 0)

const expand = <T>(runs: readonly Run<T>[]): readonly T[] =>
  runs.flatMap((run) => Array.from({ length: run.repeat }, () => run.item))

const rowRunsOf = (table: string): readonly Run<readonly Run<OdsCell>[]>[] =>
  elementsOf(table, ROW_TAGS).map(({ attributes, inner }) => ({
    item: trimRuns(
      elementsOf(inner ?? '', CELL_TAGS).map((cell) => ({
        item: cellOf(cell.attributes, cell.inner),
        repeat: repeatOf(cell.attributes, 'table:number-columns-repeated'),
      })),
      isFilled
    ),
    repeat: repeatOf(attributes, 'table:number-rows-repeated'),
  }))

/**
 * The copy LibreOffice keeps of a sheet of ANOTHER file a formula reads, written
 * as a sheet named after that file (`'file:///home/me/prices.ods'#$Sheet1`).
 */
const OF_ANOTHER_FILE = /'#\$/

/** The names of the sheets after the first that hold a cell which is not empty, in file order. */
const otherSheetsOf = (contentXml: string): readonly string[] =>
  elementsOf(contentXml, TABLE_TAGS)
    .slice(1)
    .flatMap(({ attributes, inner }) => {
      const name = attribute(attributes, 'table:name')
      if (name === undefined || OF_ANOTHER_FILE.test(name)) return []
      const filled = elementsOf(inner ?? '', CELL_TAGS).some(
        (cell) => !isEmptyCell(cellOf(cell.attributes, cell.inner).value)
      )
      return filled ? [name] : []
    })

/** ISO codes written as the symbol the importer's currency reading knows. */
const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = { EUR: '€', USD: '$', GBP: '£' }

const declaredOf = (column: readonly OdsCell[]): DeclaredColumn | undefined => {
  const filled = column.filter(isFilled)
  if (filled.length === 0) return undefined
  if (
    filled.every((cell) => cell.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(String(cell.value)))
  ) {
    return { kind: 'date' }
  }
  const codes = new Set(
    filled.map((cell) => (cell.type === 'currency' ? cell.currency : undefined))
  )
  const [code] = codes
  const symbol = code === undefined ? undefined : CURRENCY_SYMBOLS[code]
  return codes.size === 1 && symbol !== undefined
    ? { kind: 'currency', options: { symbol } }
    : undefined
}

const valueFor = (declared: DeclaredColumn | undefined, cell: OdsCell | undefined): RawCell => {
  const symbol = declared?.options?.['symbol']
  return declared?.kind === 'currency' &&
    typeof cell?.value === 'number' &&
    typeof symbol === 'string'
    ? `${symbol}${String(cell.value)}`
    : cell?.value
}

export type OdsSheet =
  | {
      readonly ok: true
      readonly grid: readonly (readonly RawCell[])[]
      readonly declared: readonly (DeclaredColumn | undefined)[]
      /** The other sheets that hold something, by name. */
      readonly otherSheets: readonly string[]
    }
  | { readonly ok: false; readonly refusal: string }

/** The first sheet of `content.xml` and the names of the others, or why it is refused. */
export const readOdsSheet = (contentXml: string): OdsSheet => {
  if (/<!\s*(DOCTYPE|ENTITY)/i.test(contentXml)) {
    return { ok: false, refusal: 'its content holds a DOCTYPE or an ENTITY declaration' }
  }
  const table = firstSheetOf(contentXml)
  if (table === undefined) return { ok: false, refusal: 'it holds no sheet' }
  const rows = trimRuns(rowRunsOf(table), (cells) => cells.length > 0)
  // Counted from the runs as written: before a repeat is expanded or a row padded to the header.
  const refusal = sheetSizeRefusal(
    sheetSizeOfRuns(rows.map((row) => ({ width: widthOf(row.item), repeat: row.repeat })))
  )
  if (refusal !== undefined) return { ok: false, refusal }
  const expanded = expand(rows).map((row) => expand(row))
  const [header = [], ...body] = expanded
  const width = header.length
  const declared = Array.from({ length: width }, (_unused, index) =>
    declaredOf(
      body.map((row) => row[index] ?? { value: undefined, type: undefined, currency: undefined })
    )
  )
  return {
    ok: true,
    grid: [
      header.map((cell) => cell.value),
      ...body.map((row) =>
        Array.from({ length: width }, (_unused, index) => valueFor(declared[index], row[index]))
      ),
    ],
    declared,
    otherSheets: otherSheetsOf(contentXml),
  }
}
