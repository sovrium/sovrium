/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer } from 'node:http'
import { inflateRawSync } from 'node:zlib'
import { buildZip, makeTestPdf } from './documents'
import type { AddressInfo } from 'node:net'

/**
 * Test helpers for the Office specs: a fake office engine, and a builder and a
 * reader for `.xlsx` workbooks.
 *
 * ## The fake office engine
 *
 * The end-to-end environment runs no Gotenberg. `startFakeOffice` answers
 * `POST /forms/libreoffice/convert` the way Gotenberg 8 does — multipart files
 * in, one PDF out — and RECORDS every file it receives, so a spec can assert
 * what the engine was sent (its name, the cleaned package) as well as what the
 * step stored. It answers with a real PDF whose page texts the spec chooses,
 * so the stored file's page count and text prove the engine's answer was kept.
 */

/** One file the fake office engine received. */
export interface ReceivedOfficeFile {
  readonly name: string
  readonly bytes: Buffer
}

/** One request the fake office engine received. */
export interface ReceivedOfficeRequest {
  readonly method: string
  readonly path: string
  readonly files: readonly ReceivedOfficeFile[]
}

/** A running fake office engine. */
export interface FakeOffice {
  /** Base URL to pass as `OFFICE_URL`. */
  readonly url: string
  /** Every request received, in order. */
  readonly requests: readonly ReceivedOfficeRequest[]
  /**
   * The most conversions the engine was holding at the same moment — from the
   * request's arrival to its answer — so a spec can assert a concurrency cap.
   */
  readonly maxInFlight: () => number
  readonly stop: () => Promise<void>
}

/** How the fake answers a conversion. */
export interface FakeOfficeOptions {
  /** Text of each page of the PDF it answers with (default: one page). */
  readonly pages?: readonly string[]
  /** Hold the answer this long before replying. */
  readonly delayMs?: number
  /** Answer with this status and a plain-text error instead of a PDF. */
  readonly failWith?: number
  /** Answer 200 with these bytes instead of a PDF (a misbehaving engine). */
  readonly body?: Buffer
}

/** Start a fake Gotenberg LibreOffice route on an ephemeral loopback port. */
export const startFakeOffice = async (options: FakeOfficeOptions = {}): Promise<FakeOffice> => {
  const requests: ReceivedOfficeRequest[] = []
  let inFlight = 0
  let maxInFlight = 0
  const server = createServer((req, res) => {
    inFlight += 1
    maxInFlight = Math.max(maxInFlight, inFlight)
    res.on('close', () => {
      inFlight -= 1
    })
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      void (async () => {
        const body = Buffer.concat(chunks)
        const contentType = String(req.headers['content-type'] ?? '')
        const files: ReceivedOfficeFile[] = []
        if (contentType.startsWith('multipart/form-data')) {
          const form = await new Response(body, {
            headers: { 'content-type': contentType },
          }).formData()
          for (const value of form.values() as Iterable<unknown>) {
            if (value instanceof File) {
              files.push({ name: value.name, bytes: Buffer.from(await value.arrayBuffer()) })
            }
          }
        }
        requests.push({ method: req.method ?? '', path: req.url ?? '', files })
        if (options.delayMs) await new Promise((r) => setTimeout(r, options.delayMs))
        if (options.failWith) {
          res.writeHead(options.failWith, { 'content-type': 'text/plain' })
          res.end('LibreOffice failed to process a document: possible causes include corruption')
          return
        }
        res.writeHead(200, { 'content-type': 'application/pdf' })
        res.end(options.body ?? makeTestPdf(options.pages ?? ['Converted by the office engine']))
      })()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    maxInFlight: () => maxInFlight,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/** The env that points the office engine at a fake. */
export const officeEnv = (office: FakeOffice): Record<string, string> => ({
  OFFICE_PROVIDER: 'gotenberg',
  OFFICE_URL: office.url,
})

// ─── ZIP, as bytes ─────────────────────────────────────────────────────────

/** Every entry of a ZIP as BYTES (a picture inside a Word file is binary). */
export const readZipBytes = (bytes: Uint8Array): Readonly<Record<string, Buffer>> => {
  const buffer = Buffer.from(bytes)
  const endAt = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (endAt < 0) throw new Error('not a ZIP container')
  const count = buffer.readUInt16LE(endAt + 10)
  let at = buffer.readUInt32LE(endAt + 16)
  const entries: Record<string, Buffer> = {}
  for (let i = 0; i < count; i++) {
    const method = buffer.readUInt16LE(at + 10)
    const compressed = buffer.readUInt32LE(at + 20)
    const nameLength = buffer.readUInt16LE(at + 28)
    const extraLength = buffer.readUInt16LE(at + 30)
    const commentLength = buffer.readUInt16LE(at + 32)
    const localAt = buffer.readUInt32LE(at + 42)
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength)
    const dataAt =
      localAt + 30 + buffer.readUInt16LE(localAt + 26) + buffer.readUInt16LE(localAt + 28)
    const raw = buffer.subarray(dataAt, dataAt + compressed)
    entries[name] = method === 8 ? inflateRawSync(raw) : Buffer.from(raw)
    at += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

// ─── Workbooks ─────────────────────────────────────────────────────────────

/** One cell of a workbook fixture. */
export interface XlsxCell {
  /** A string becomes a shared string; a number a number cell. */
  readonly value?: string | number
  /** A formula, without the leading `=`. */
  readonly formula?: string
  /** Index into the fixture's cell formats (see {@link XLSX_STYLES}). */
  readonly style?: number
}

/** One worksheet of a workbook fixture: rows of cells from column A. */
export interface XlsxSheet {
  readonly name: string
  readonly rows: readonly (readonly (XlsxCell | undefined)[])[]
  /** Merged ranges, e.g. `['A1:D1']`. */
  readonly merges?: readonly string[]
  /** Column widths, from column A. */
  readonly widths?: readonly number[]
}

/**
 * The cell formats every fixture workbook carries: `0` default, `1` bold,
 * `2` a euro amount (`#,##0.00 €`), `3` a date (`dd/mm/yyyy`).
 */
export const XLSX_STYLES = { default: 0, bold: 1, euro: 2, date: 3 } as const

const STYLES_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;"/>' +
  '<numFmt numFmtId="165" formatCode="dd/mm/yyyy"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>' +
  '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
  '</styleSheet>'

/** The fixture's styles part, byte for byte — a fill must leave it unchanged. */
export const XLSX_STYLES_XML = STYLES_XML

const columnName = (index: number): string => {
  let name = ''
  let n = index + 1
  while (n > 0) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name
    n = Math.floor((n - 1) / 26)
  }
  return name
}

const escapeXml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * Build a genuine `.xlsx` the way Excel saves one: strings in the shared-string
 * table, styles in `xl/styles.xml`, formulas with no cached value.
 */
export const buildXlsx = (sheets: readonly XlsxSheet[]): Buffer => {
  const strings: string[] = []
  const stringIndex = (text: string): number => {
    const found = strings.indexOf(text)
    if (found >= 0) return found
    strings.push(text)
    return strings.length - 1
  }
  const sheetXml = sheets.map((sheet) => {
    const rows = sheet.rows
      .map((cells, r) => {
        const xml = cells
          .map((cell, c) => {
            if (cell === undefined) return ''
            const ref = `${columnName(c)}${r + 1}`
            const s = cell.style ? ` s="${cell.style}"` : ''
            if (cell.formula !== undefined)
              return `<c r="${ref}"${s}><f>${escapeXml(cell.formula)}</f></c>`
            if (typeof cell.value === 'number') return `<c r="${ref}"${s}><v>${cell.value}</v></c>`
            if (typeof cell.value === 'string')
              return `<c r="${ref}"${s} t="s"><v>${stringIndex(cell.value)}</v></c>`
            return `<c r="${ref}"${s}/>`
          })
          .join('')
        return `<row r="${r + 1}">${xml}</row>`
      })
      .join('')
    const cols = sheet.widths
      ? `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      : ''
    const merges = sheet.merges?.length
      ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`
      : ''
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      `${cols}<sheetData>${rows}</sheetData>${merges}</worksheet>`
    )
  })
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const entries: Record<string, string> = {
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      sheets
        .map(
          (_, i) =>
            `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
        )
        .join('') +
      '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>',
    '_rels/.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      `<Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets>` +
      sheets
        .map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join('') +
      '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
        )
        .join('') +
      `<Relationship Id="rIdStrings" Type="${R}/sharedStrings" Target="sharedStrings.xml"/>` +
      `<Relationship Id="rIdStyles" Type="${R}/styles" Target="styles.xml"/>` +
      '</Relationships>',
    'xl/styles.xml': STYLES_XML,
  }
  sheetXml.forEach((xml, i) => {
    entries[`xl/worksheets/sheet${i + 1}.xml`] = xml
  })
  entries['xl/sharedStrings.xml'] =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">` +
    strings.map((t) => `<si><t xml:space="preserve">${escapeXml(t)}</t></si>`).join('') +
    '</sst>'
  return buildZip(entries)
}

/** One cell as read back from a workbook. */
export interface ReadCell {
  /** The displayed value: a string, a number, a boolean, or undefined for an empty cell. */
  readonly value: string | number | boolean | undefined
  /** `s` (shared string), `inlineStr`, `str`, `b`, `n` (a number, the default). */
  readonly type: string
  readonly style: number
  readonly formula?: string
}

/** One worksheet read back: its cells by A1 reference, its merges and column widths. */
export interface ReadSheet {
  readonly name: string
  readonly cells: Readonly<Record<string, ReadCell>>
  readonly merges: readonly string[]
  readonly widths: readonly number[]
  readonly rowCount: number
}

const unescapeXml = (text: string): string =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')

/** Read a workbook the engine wrote: every sheet, in workbook order. */
export const readXlsx = (bytes: Uint8Array): readonly ReadSheet[] => {
  const parts = Object.fromEntries(
    Object.entries(readZipBytes(bytes)).map(([k, v]) => [k, v.toString('utf8')])
  )
  const strings = [...(parts['xl/sharedStrings.xml'] ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(
    (si) =>
      unescapeXml(
        [...(si[1] ?? '').matchAll(/<t(?: [^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')
      )
  )
  const rels = Object.fromEntries(
    [...(parts['xl/_rels/workbook.xml.rels'] ?? '').matchAll(/<Relationship ([^>]*)\/>/g)].map(
      (m) => [/Id="([^"]+)"/.exec(m[1] ?? '')?.[1], /Target="([^"]+)"/.exec(m[1] ?? '')?.[1]]
    )
  )
  return [...(parts['xl/workbook.xml'] ?? '').matchAll(/<sheet ([^>]*)\/>/g)].map((m) => {
    const attrs = m[1] ?? ''
    const name = unescapeXml(/name="([^"]*)"/.exec(attrs)?.[1] ?? '')
    const target = rels[/r:id="([^"]+)"/.exec(attrs)?.[1] ?? ''] ?? ''
    const xml = parts[`xl/${target.replace(/^\/?xl\//, '')}`] ?? ''
    const cells: Record<string, ReadCell> = {}
    for (const c of xml.matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const cAttrs = c[1] ?? ''
      const inner = c[2] ?? ''
      const ref = /r="([A-Z]+\d+)"/.exec(cAttrs)?.[1] ?? ''
      const type = /t="([^"]+)"/.exec(cAttrs)?.[1] ?? 'n'
      const style = Number(/s="(\d+)"/.exec(cAttrs)?.[1] ?? 0)
      const formula = /<f(?: [^>]*)?>([\s\S]*?)<\/f>/.exec(inner)?.[1]
      const raw = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1]
      const inline = /<is>[\s\S]*?<t(?: [^>]*)?>([\s\S]*?)<\/t>/.exec(inner)?.[1]
      const value =
        type === 's'
          ? strings[Number(raw)]
          : type === 'inlineStr'
            ? unescapeXml(inline ?? '')
            : type === 'str'
              ? unescapeXml(raw ?? '')
              : type === 'b'
                ? raw === '1'
                : raw === undefined
                  ? undefined
                  : Number(raw)
      cells[ref] = {
        value,
        type,
        style,
        ...(formula !== undefined ? { formula: unescapeXml(formula) } : {}),
      }
    }
    return {
      name,
      cells,
      merges: [...xml.matchAll(/<mergeCell ref="([^"]+)"/g)].map((mm) => mm[1] ?? ''),
      widths: [...xml.matchAll(/<col [^>]*width="([\d.]+)"/g)].map((mm) => Number(mm[1])),
      rowCount: [...xml.matchAll(/<row /g)].length,
    }
  })
}

/** The raw text of one part of a workbook (e.g. `xl/workbook.xml`, `xl/styles.xml`). */
export const xlsxPart = (bytes: Uint8Array, name: string): string =>
  readZipBytes(bytes)[name]?.toString('utf8') ?? ''

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
export const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
