/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Workbook fixtures for the `file/parseXlsx` specs.
 *
 * ## Provenance — read this before trusting a green result
 *
 * These workbooks are **SYNTHETIC**. They are assembled here, byte by byte, from OOXML this file
 * writes itself. NONE of them was authored by Excel, LibreOffice, Numbers or any other third-party
 * writer.
 *
 * That is a real limit on what the `parseXlsx` specs can prove. They pin the
 * reader against the OOXML shapes Sovrium has DECLARED it supports — the closed
 * subset in `parse-xlsx.ts` — and they will catch a reader that gets those
 * shapes wrong. They do NOT prove the reader survives the variation real
 * writers emit: attribute ordering, namespace prefixes, `dimension` accuracy,
 * omitted `r` attributes on cells and rows, styles indirection, or the dozen
 * other places two conforming writers legitimately differ.
 *
 * Proving that would take files authored by those writers, committed as binary fixtures. These
 * specs do not cover it.
 *
 * ## What IS realistic here
 *
 * The CONTAINER is encoded the way real writers encode it: entries are stored
 * with DEFLATE (method 8), not STORE (method 0). Sovrium's only existing ZIP
 * code (`file-zip.ts`) writes STORE exclusively, so a reader built and tested
 * only against Sovrium's own output would never exercise inflate — and would
 * fail on the first workbook a user actually supplies. These fixtures force
 * that path.
 */

import { deflateRawSync } from 'node:zlib'

// ---------------------------------------------------------------------------
// Minimal ZIP writer (DEFLATE / method 8)
// ---------------------------------------------------------------------------

const CRC32_TABLE = Array.from({ length: 256 }, (_unused, n) =>
  Array.from({ length: 8 }).reduce<number>(
    (acc) => (acc & 1 ? 0xed_b8_83_20 ^ (acc >>> 1) : acc >>> 1),
    n
  )
)

const crc32 = (bytes: Uint8Array): number =>
  (bytes.reduce<number>(
    (acc, byte) => (acc >>> 8) ^ (CRC32_TABLE[(acc ^ byte) & 0xff] as number),
    0xff_ff_ff_ff
  ) ^
    0xff_ff_ff_ff) >>>
  0

interface ZipPart {
  readonly name: string
  readonly raw: Uint8Array
  readonly deflated: Uint8Array
  readonly crc: number
  readonly offset: number
}

const LOCAL_HEADER_SIZE = 30
const CENTRAL_HEADER_SIZE = 46

const localHeader = (part: ZipPart, nameBytes: Uint8Array): Uint8Array => {
  const header = new Uint8Array(LOCAL_HEADER_SIZE + nameBytes.length)
  const view = new DataView(header.buffer)
  view.setUint32(0, 0x04_03_4b_50, true)
  view.setUint16(4, 20, true)
  view.setUint16(8, 8, true) // compression method: DEFLATE
  view.setUint32(14, part.crc, true)
  view.setUint32(18, part.deflated.length, true)
  view.setUint32(22, part.raw.length, true)
  view.setUint16(26, nameBytes.length, true)
  header.set(nameBytes, LOCAL_HEADER_SIZE)
  return header
}

const centralHeader = (part: ZipPart, nameBytes: Uint8Array): Uint8Array => {
  const header = new Uint8Array(CENTRAL_HEADER_SIZE + nameBytes.length)
  const view = new DataView(header.buffer)
  view.setUint32(0, 0x02_01_4b_50, true)
  view.setUint16(4, 20, true)
  view.setUint16(6, 20, true)
  view.setUint16(10, 8, true) // compression method: DEFLATE
  view.setUint32(16, part.crc, true)
  view.setUint32(20, part.deflated.length, true)
  view.setUint32(24, part.raw.length, true)
  view.setUint16(28, nameBytes.length, true)
  view.setUint32(42, part.offset, true)
  header.set(nameBytes, CENTRAL_HEADER_SIZE)
  return header
}

const concat = (chunks: readonly Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0))
  chunks.reduce((offset, chunk) => {
    out.set(chunk, offset)
    return offset + chunk.length
  }, 0)
  return out
}

/**
 * Assemble a DEFLATE-compressed ZIP from `path -> XML text` entries and return
 * it as a `data:` URI, which `resolveSource` accepts directly.
 */
export const buildXlsxDataUri = (parts: Readonly<Record<string, string>>): string => {
  const encoder = new TextEncoder()
  const prepared = Object.entries(parts).reduce<{ items: ZipPart[]; offset: number }>(
    (state, [name, xml]) => {
      const raw = encoder.encode(xml)
      const deflated = new Uint8Array(deflateRawSync(raw))
      const item: ZipPart = { name, raw, deflated, crc: crc32(raw), offset: state.offset }
      const nameLength = encoder.encode(name).length
      return {
        items: [...state.items, item],
        offset: state.offset + LOCAL_HEADER_SIZE + nameLength + deflated.length,
      }
    },
    { items: [], offset: 0 }
  )

  const locals = prepared.items.flatMap((part) => [
    localHeader(part, encoder.encode(part.name)),
    part.deflated,
  ])
  const centrals = prepared.items.map((part) => centralHeader(part, encoder.encode(part.name)))
  const centralSize = centrals.reduce((sum, c) => sum + c.length, 0)

  const eocd = new Uint8Array(22)
  const eocdView = new DataView(eocd.buffer)
  eocdView.setUint32(0, 0x06_05_4b_50, true)
  eocdView.setUint16(8, prepared.items.length, true)
  eocdView.setUint16(10, prepared.items.length, true)
  eocdView.setUint32(12, centralSize, true)
  eocdView.setUint32(16, prepared.offset, true)

  const bytes = concat([...locals, ...centrals, eocd])
  const base64 = Buffer.from(bytes).toString('base64')
  return `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${base64}`
}

// ---------------------------------------------------------------------------
// OOXML part templates
// ---------------------------------------------------------------------------

const contentTypes = (sheetCount: number, extra: string = ''): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  ${Array.from({ length: sheetCount }, (_unused, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n  ')}
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${extra}
</Types>`

const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`

const workbookXml = (names: readonly string[]): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${names.map((name, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('\n    ')}
  </sheets>
</workbook>`

const workbookRels = (sheetCount: number): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${Array.from({ length: sheetCount }, (_unused, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n  ')}
  <Relationship Id="rIdStrings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
  <Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`

const sharedStringsXml = (strings: readonly string[]): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">
  ${strings.map((s) => `<si><t>${s}</t></si>`).join('\n  ')}
</sst>`

/**
 * `cellXfs` index 1 carries `numFmtId="14"` — the built-in `m/d/yyyy` date
 * format. A cell referencing it via `s="1"` is a DATE; the identical `<v>`
 * without that style is a plain number. That indirection is the only thing
 * separating the two in OOXML, and it is where hand-rolled readers classically
 * go wrong.
 */
const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="0"/>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
</styleSheet>`

const sheetXml = (rows: string): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
${rows}
  </sheetData>
</worksheet>`

// ---------------------------------------------------------------------------
// Named fixtures
// ---------------------------------------------------------------------------

/**
 * Two sheets. Sheet 1 ("Contacts") exercises SHARED strings, a number and a
 * boolean; sheet 2 ("Totals") exists so sheet selection has something to
 * select and `sheetNames` has something to report.
 *
 * Shared-string indices: 0 Name, 1 Score, 2 Active, 3 Alice, 4 Bob, 5 Region,
 * 6 North.
 */
export const SHARED_STRING_WORKBOOK = buildXlsxDataUri({
  '[Content_Types].xml': contentTypes(2),
  '_rels/.rels': rootRels,
  'xl/workbook.xml': workbookXml(['Contacts', 'Totals']),
  'xl/_rels/workbook.xml.rels': workbookRels(2),
  'xl/sharedStrings.xml': sharedStringsXml([
    'Name',
    'Score',
    'Active',
    'Alice',
    'Bob',
    'Region',
    'North',
  ]),
  'xl/styles.xml': stylesXml,
  'xl/worksheets/sheet1.xml': sheetXml(
    `    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
    <row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><v>91.5</v></c><c r="C2" t="b"><v>1</v></c></row>
    <row r="3"><c r="A3" t="s"><v>4</v></c><c r="B3"><v>78</v></c><c r="C3" t="b"><v>0</v></c></row>`
  ),
  'xl/worksheets/sheet2.xml': sheetXml(
    `    <row r="1"><c r="A1" t="s"><v>5</v></c></row>
    <row r="2"><c r="A2" t="s"><v>6</v></c></row>`
  ),
})

/**
 * The same logical first row, written with INLINE strings (`t="inlineStr"` +
 * `<is><t>`) instead of the shared-string table. Both spellings are legal and
 * writers disagree on which to use, so the reader must resolve both.
 */
export const INLINE_STRING_WORKBOOK = buildXlsxDataUri({
  '[Content_Types].xml': contentTypes(1),
  '_rels/.rels': rootRels,
  'xl/workbook.xml': workbookXml(['Inline']),
  'xl/_rels/workbook.xml.rels': workbookRels(1),
  'xl/sharedStrings.xml': sharedStringsXml([]),
  'xl/styles.xml': stylesXml,
  'xl/worksheets/sheet1.xml': sheetXml(
    `    <row r="1"><c r="A1" t="inlineStr"><is><t>Product</t></is></c><c r="B1" t="inlineStr"><is><t>Widget</t></is></c></row>`
  ),
})

/**
 * A date cell (`s="1"` -> `numFmtId="14"`, serial 45000 = 2023-03-15) sitting
 * next to a plain number carrying the SAME serial with no date style. A reader
 * that ignores styles renders both as 45000; a correct reader renders exactly
 * one of them as a date. That pairing is what makes the spec discriminate.
 */
export const DATE_SERIAL_WORKBOOK = buildXlsxDataUri({
  '[Content_Types].xml': contentTypes(1),
  '_rels/.rels': rootRels,
  'xl/workbook.xml': workbookXml(['Dates']),
  'xl/_rels/workbook.xml.rels': workbookRels(1),
  'xl/sharedStrings.xml': sharedStringsXml(['DueDate', 'PlainNumber']),
  'xl/styles.xml': stylesXml,
  'xl/worksheets/sheet1.xml': sheetXml(
    `    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
    <row r="2"><c r="A2" s="1"><v>45000</v></c><c r="B2"><v>45000</v></c></row>`
  ),
})

/**
 * A formula cell: `<f>` carries the expression, `<v>` the value Excel cached
 * at last save. Sovrium reads the CACHED VALUE and never evaluates `<f>` —
 * the expression here (`SUM(A2:B2)`) would produce 30 if evaluated, and the
 * cached value is deliberately 99 so the spec can tell the two apart.
 */
export const FORMULA_WORKBOOK = buildXlsxDataUri({
  '[Content_Types].xml': contentTypes(1),
  '_rels/.rels': rootRels,
  'xl/workbook.xml': workbookXml(['Calc']),
  'xl/_rels/workbook.xml.rels': workbookRels(1),
  'xl/sharedStrings.xml': sharedStringsXml(['Left', 'Right', 'Total']),
  'xl/styles.xml': stylesXml,
  'xl/worksheets/sheet1.xml': sheetXml(
    `    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
    <row r="2"><c r="A2"><v>10</v></c><c r="B2"><v>20</v></c><c r="C2"><f>SUM(A2:B2)</f><v>99</v></c></row>`
  ),
})

/**
 * OUT OF SUBSET: the workbook declares a chart part. `parseXlsx` must refuse
 * this with a named error rather than quietly returning the cell values and
 * dropping the chart on the floor.
 */
export const CHART_WORKBOOK = buildXlsxDataUri({
  '[Content_Types].xml': contentTypes(
    1,
    '<Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>'
  ),
  '_rels/.rels': rootRels,
  'xl/workbook.xml': workbookXml(['WithChart']),
  'xl/_rels/workbook.xml.rels': workbookRels(1),
  'xl/sharedStrings.xml': sharedStringsXml(['Month']),
  'xl/styles.xml': stylesXml,
  'xl/worksheets/sheet1.xml': sheetXml(
    `    <row r="1"><c r="A1" t="s"><v>0</v></c></row>
    <row r="2"><c r="A2"><v>7</v></c></row>`
  ),
  'xl/charts/chart1.xml':
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart/></c:chartSpace>',
})

/** A file that is not a ZIP container at all. */
export const NOT_A_ZIP =
  'data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,' +
  Buffer.from('this is plainly not a workbook').toString('base64')

/**
 * A small upload that inflates far past what it weighs: a valid one-row
 * workbook whose worksheet carries 4 MiB of blank padding between its rows.
 * Whitespace between elements is legal XML, so a reader that inflates first
 * and asks questions later parses it happily. Deflated, the padding costs a few
 * kilobytes, so the worksheet entry claims to expand roughly a thousandfold —
 * the shape of a decompression bomb, at a size a test can afford. Built on call
 * rather than at import, so the other specs of the file never pay for it.
 */
export const inflatingWorkbook = (): string =>
  buildXlsxDataUri({
    '[Content_Types].xml': contentTypes(1),
    '_rels/.rels': rootRels,
    'xl/workbook.xml': workbookXml(['Padded']),
    'xl/_rels/workbook.xml.rels': workbookRels(1),
    'xl/sharedStrings.xml': sharedStringsXml(['Invoice']),
    'xl/styles.xml': stylesXml,
    'xl/worksheets/sheet1.xml': sheetXml(
      `    <row r="1"><c r="A1" t="s"><v>0</v></c></row>${' '.repeat(4 * 1024 * 1024)}
    <row r="2"><c r="A2"><v>42</v></c></row>`
    ),
  })
