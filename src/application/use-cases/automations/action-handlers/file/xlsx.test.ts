/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit coverage for the pure `.xlsx` codec.
 *
 * These assertions exist because the E2E specs provably CANNOT reach them:
 *
 *  - the specs assert the emitted part set with `toContain` over the raw
 *    container, which matches a part name appearing anywhere in it — including
 *    inside the (uncompressed) `[Content_Types].xml` payload. Only reading the
 *    ZIP central directory back proves the parts are real ENTRIES;
 *  - no spec workbook exercises Excel's 1900 leap-year serial rule, the writer's
 *    out-of-subset refusal, A1-range clipping, or a column index past Z. Those
 *    props are declared in `parse-xlsx.ts`, so leaving them unverified would
 *    ship declared-but-inert config surface.
 */

import { deflateRawSync } from 'node:zlib'
import { describe, expect, test } from 'bun:test'
import { readXlsxForImport } from './xlsx-cell-formats'
import { applyCellRange, parseCellRange, readXlsx } from './xlsx-parse'
import { buildXlsx, columnRef } from './xlsx-write'
import { readZipEntries } from './zip-read'

/** Minimal DEFLATE (method 8) ZIP, mirroring what real writers emit. */
const deflatedZip = (parts: Readonly<Record<string, string>>): Uint8Array => {
  const encoder = new TextEncoder()
  const crcTable = Array.from({ length: 256 }, (_unused, n) =>
    Array.from({ length: 8 }).reduce<number>(
      (acc) => (acc & 1 ? 0xed_b8_83_20 ^ (acc >>> 1) : acc >>> 1),
      n
    )
  )
  const crc32 = (bytes: Uint8Array): number =>
    (bytes.reduce<number>(
      (acc, byte) => (acc >>> 8) ^ (crcTable[(acc ^ byte) & 0xff] as number),
      0xff_ff_ff_ff
    ) ^
      0xff_ff_ff_ff) >>>
    0

  const prepared = Object.entries(parts).reduce<{
    readonly items: readonly {
      readonly name: Uint8Array
      readonly raw: Uint8Array
      readonly deflated: Uint8Array
      readonly crc: number
      readonly offset: number
    }[]
    readonly offset: number
  }>(
    (state, [name, xml]) => {
      const raw = encoder.encode(xml)
      const deflated = new Uint8Array(deflateRawSync(raw))
      const nameBytes = encoder.encode(name)
      return {
        items: [
          ...state.items,
          { name: nameBytes, raw, deflated, crc: crc32(raw), offset: state.offset },
        ],
        offset: state.offset + 30 + nameBytes.length + deflated.length,
      }
    },
    { items: [], offset: 0 }
  )

  const chunks = prepared.items.flatMap((item) => {
    const header = new Uint8Array(30 + item.name.length)
    const view = new DataView(header.buffer)
    view.setUint32(0, 0x04_03_4b_50, true)
    view.setUint16(8, 8, true)
    view.setUint32(14, item.crc, true)
    view.setUint32(18, item.deflated.length, true)
    view.setUint32(22, item.raw.length, true)
    view.setUint16(26, item.name.length, true)
    header.set(item.name, 30)
    return [header, item.deflated]
  })

  const centrals = prepared.items.map((item) => {
    const header = new Uint8Array(46 + item.name.length)
    const view = new DataView(header.buffer)
    view.setUint32(0, 0x02_01_4b_50, true)
    view.setUint16(10, 8, true)
    view.setUint32(16, item.crc, true)
    view.setUint32(20, item.deflated.length, true)
    view.setUint32(24, item.raw.length, true)
    view.setUint16(28, item.name.length, true)
    view.setUint32(42, item.offset, true)
    header.set(item.name, 46)
    return header
  })

  const centralSize = centrals.reduce((sum, c) => sum + c.length, 0)
  const eocd = new Uint8Array(22)
  const eocdView = new DataView(eocd.buffer)
  eocdView.setUint32(0, 0x06_05_4b_50, true)
  eocdView.setUint16(8, prepared.items.length, true)
  eocdView.setUint16(10, prepared.items.length, true)
  eocdView.setUint32(12, centralSize, true)
  eocdView.setUint32(16, prepared.offset, true)

  const all = [...chunks, ...centrals, eocd]
  const out = new Uint8Array(all.reduce((sum, c) => sum + c.length, 0))
  all.reduce((offset, chunk) => {
    out.set(chunk, offset)
    return offset + chunk.length
  }, 0)
  return out
}

const workbookOf = (rows: string, styles?: string): Uint8Array =>
  deflatedZip({
    '[Content_Types].xml':
      '<Types><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
    '_rels/.rels': '<Relationships/>',
    'xl/workbook.xml':
      '<workbook><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/styles.xml':
      styles ??
      '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${rows}</sheetData></worksheet>`,
  })

describe('ZIP reader', () => {
  test('reads DEFLATE-compressed entries, which Sovrium’s own STORE writer never produces', () => {
    const zip = deflatedZip({ 'a.xml': '<a>hello</a>', 'b/c.xml': '<c/>' })
    const entries = readZipEntries(zip)
    expect(entries?.map((e) => e.name)).toEqual(['a.xml', 'b/c.xml'])
    expect(new TextDecoder().decode(entries?.[0]?.bytes)).toBe('<a>hello</a>')
  })

  test('refuses bytes that are not a ZIP container', () => {
    expect(
      readZipEntries(new TextEncoder().encode('this is plainly not a workbook'))
    ).toBeUndefined()
  })

  test('refuses a container whose central directory is truncated', () => {
    const zip = deflatedZip({ 'a.xml': '<a/>' })
    expect(readZipEntries(zip.subarray(0, zip.length - 30))).toBeUndefined()
  })
})

describe('xlsx writer part set', () => {
  test('emits exactly the minimal part set as real ZIP entries', () => {
    const built = buildXlsx([{ name: 'Contacts', header: ['name'], rows: [['Alice']] }])
    expect(built.ok).toBe(true)
    const entries = built.ok ? readZipEntries(built.bytes) : undefined
    expect(entries?.map((e) => e.name)).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/worksheets/sheet1.xml',
      'xl/sharedStrings.xml',
    ])
  })

  test('adds styles.xml only when a date cell needs a number format', () => {
    const dated = buildXlsx([{ name: 'S', rows: [[new Date(Date.UTC(2023, 2, 15))]] }])
    const entries = dated.ok ? readZipEntries(dated.bytes) : undefined
    expect(entries?.map((e) => e.name)).toContain('xl/styles.xml')
  })

  test('refuses a cell value with no representation in the subset, naming the cell', () => {
    const built = buildXlsx([{ name: 'S', rows: [['ok', { nested: true }]] }])
    expect(built.ok).toBe(false)
    expect(built.ok ? '' : built.message).toContain('B1')
    expect(built.ok ? '' : built.message).toContain('unsupported cell value')
  })

  test('column refs continue past Z', () => {
    expect(columnRef(0)).toBe('A')
    expect(columnRef(25)).toBe('Z')
    expect(columnRef(26)).toBe('AA')
    expect(columnRef(27)).toBe('AB')
  })
})

describe('xlsx reader', () => {
  test('round-trips a date through the writer without drifting a day', () => {
    const original = new Date(Date.UTC(2023, 2, 15))
    const built = buildXlsx([{ name: 'S', rows: [[original]] }])
    const read = built.ok ? readXlsx(built.bytes, undefined) : undefined
    expect(read?.ok === true ? read.parsed.rows[0]?.[0] : undefined).toBe(original.toISOString())
  })

  test('applies Excel’s 1900 leap-year rule to low serials', () => {
    // Serial 1 is 1900-01-01 in Excel, NOT 1899-12-31: the format counts a
    // 1900-02-29 that never existed, so everything below serial 60 is shifted.
    const low = readXlsx(workbookOf('<row r="1"><c r="A1" s="1"><v>1</v></c></row>'), undefined)
    expect(low.ok === true ? low.parsed.rows[0]?.[0] : undefined).toBe('1900-01-01T00:00:00.000Z')

    const high = readXlsx(workbookOf('<row r="1"><c r="A1" s="1"><v>61</v></c></row>'), undefined)
    expect(high.ok === true ? high.parsed.rows[0]?.[0] : undefined).toBe('1900-03-01T00:00:00.000Z')
  })

  test('treats a custom numFmt format code as a date', () => {
    const styles =
      '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>'
    const read = readXlsx(
      workbookOf('<row r="1"><c r="A1" s="1"><v>45000</v></c></row>', styles),
      undefined
    )
    expect(read.ok === true ? read.parsed.rows[0]?.[0] : undefined).toBe('2023-03-15T00:00:00.000Z')
  })

  test('keeps a gap in the middle of a sheet rather than closing it up', () => {
    const read = readXlsx(
      workbookOf('<row r="1"><c r="A1"><v>1</v></c></row><row r="3"><c r="C3"><v>3</v></c></row>'),
      undefined
    )
    expect(read.ok === true ? read.parsed.rows : undefined).toEqual([
      [1, undefined, undefined],
      [undefined, undefined, undefined],
      [undefined, undefined, 3],
    ])
  })

  test('clips a grid to an A1-style range, and refuses a malformed one', () => {
    const grid = [
      [1, 2, 3],
      [4, 5, 6],
      [7, 8, 9],
    ]
    const range = parseCellRange('A1:B2')
    expect(range).toEqual({ firstRow: 0, lastRow: 1, firstColumn: 0, lastColumn: 1 })
    expect(applyCellRange(grid, range!)).toEqual([
      [1, 2],
      [4, 5],
    ])
    // A malformed range must be REFUSED, not silently ignored — reading the
    // whole sheet when the author asked for a rectangle is a wrong answer.
    expect(parseCellRange('A1-B2')).toBeUndefined()
    expect(parseCellRange('{{trigger.data.range}}')).toBeUndefined()
  })

  test('reports the sheet it could not find rather than silently reading another', () => {
    const read = readXlsx(workbookOf('<row r="1"><c r="A1"><v>1</v></c></row>'), 'Missing')
    expect(read.ok).toBe(false)
    expect(read.ok ? '' : read.message).toContain('sheet not found')
  })

  test('refuses a workbook whose sheet inflates past the package limits, before reading it', () => {
    // 8 MiB of one byte deflates to a few KiB: a thousandfold, well past the ratio limit.
    const read = readXlsx(workbookOf(' '.repeat(8 * 1024 * 1024)), undefined)
    expect(read.ok).toBe(false)
    const message = read.ok ? '' : read.message
    expect(message).toContain('refused .xlsx package')
    expect(message).toContain('xl/worksheets/sheet1.xml')
  })
})

/** A workbook of one sheet per entry, `Expenses` first; the parts are the sheets' own unless `target` names one. */
const workbookOfSheets = (
  sheets: readonly { readonly name: string; readonly rows: string; readonly target?: string }[]
): Uint8Array =>
  deflatedZip({
    'xl/workbook.xml': `<workbook><sheets>${sheets.map(({ name }, n) => `<sheet name="${name}" sheetId="${String(n + 1)}" r:id="rId${String(n + 1)}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships>${sheets.map(({ target }, n) => `<Relationship Id="rId${String(n + 1)}" Target="${target ?? `worksheets/sheet${String(n + 1)}.xml`}"/>`).join('')}</Relationships>`,
    'xl/sharedStrings.xml': '<sst><si><t>Description</t></si><si><t/></si></sst>',
    ...Object.fromEntries(
      sheets.map(({ rows }, n) => [
        `xl/worksheets/sheet${String(n + 1)}.xml`,
        `<worksheet><cols><col min="1"/></cols><sheetData>${rows}</sheetData></worksheet>`,
      ])
    ),
  })

const FIRST = { name: 'Expenses', rows: '<row r="1"><c r="A1" t="s"><v>0</v></c></row>' }

const otherSheetsOf = (sheets: Parameters<typeof workbookOfSheets>[0]) => {
  const read = readXlsxForImport(workbookOfSheets([FIRST, ...sheets]))
  return read.ok ? read.layout.otherSheets : read.message
}

describe('the other sheets of a workbook read for an import', () => {
  test('a sheet is named when one of its cells holds a value, a text or a zero', () => {
    expect(otherSheetsOf([])).toEqual([])
    expect(
      otherSheetsOf([
        { name: 'Quotes &amp; orders', rows: '<row><c t="s"><v>0</v></c></row>' },
        { name: 'Zero', rows: '<row><c r="A1" s="1"/><c><f>1-1</f><v>0</v></c></row>' },
        {
          name: 'Rich',
          rows: '<row><c t="inlineStr"><is><r><rPr><color/></rPr><t>Hi</t></r></is></c></row>',
        },
      ])
    ).toEqual(['Quotes & orders', 'Zero', 'Rich'])
  })

  test('a sheet of formats, empty strings and blanks only is not named', () => {
    expect(
      otherSheetsOf([
        { name: 'Blank', rows: '' },
        { name: 'Styled', rows: '<row r="1"><c r="A1" s="1"/><c r="B1" s="1"></c></row>' },
        {
          name: 'Emptied',
          rows: '<row><c t="s"><v>1</v></c><c t="str"><f>""</f><v></v></c></row>',
        },
        { name: 'Spaces', rows: '<row><c t="inlineStr"><is><t>  </t></is></c></row>' },
        { name: 'Missing', rows: '', target: 'worksheets/nowhere.xml' },
      ])
    ).toEqual([])
  })

  test('cells nobody closed, and many sheets over one part, are read in linear time', () => {
    const unclosed = Array.from(
      { length: 200_000 },
      (_unused, n) => `<c r="A${String(n)}"><v>`
    ).join('')
    const one = { rows: '', target: 'worksheets/sheet2.xml' }
    const started = performance.now()
    expect(
      otherSheetsOf([
        { name: 'S2', rows: unclosed },
        ...Array.from({ length: 1500 }, (_unused, n) => ({ name: `Copy ${String(n)}`, ...one })),
      ])
    ).toEqual([])
    expect(performance.now() - started).toBeLessThan(2000)
  })
})
