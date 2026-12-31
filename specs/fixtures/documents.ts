/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { chromium } from '@playwright/test'
import { extractImages, extractText, extractTextItems, getDocumentProxy } from 'unpdf'
import { startCliWithConfigFile } from './cli'
import type { CliServerResult } from './types'

/**
 * Test helpers for the `document/*`, `pdf/*` and templated `email/send` specs.
 *
 * Specs assert OUTPUTS — page count, page size, text, pixel dimensions, the
 * parts of a Word file — never which engine adapter produced them, so the
 * adapter can change without re-speccing.
 */

// ─── Engines ───────────────────────────────────────────────────────────────

/**
 * The renderer environment for a spec that renders HTML: Playwright's own
 * installed Chromium, driven by the `webview` adapter. The suite already
 * downloads that browser, so no extra install is needed.
 *
 * `RENDERER_NO_SANDBOX` is NOT set here: `buildServerEnv`
 * (`specs/fixtures/server.ts`) forwards it, with `BROWSER_NO_SANDBOX`, from the
 * harness's own environment to every spawned server. CI sets both
 * (`.github/workflows/ci.yml`, E2E step) because Ubuntu 24.04 refuses
 * Chrome's sandbox the user namespaces it needs; unset, the product default — sandbox on — is what
 * the spec runs under.
 */
export const rendererEnv = (): Record<string, string> => ({
  RENDERER_PROVIDER: 'webview',
  RENDERER_CHROME_PATH: chromium.executablePath(),
})

/** The renderer switched off, for the "no engine needed" and `renderer_unavailable` specs. */
export const RENDERER_OFF: Readonly<Record<string, string>> = { RENDERER_PROVIDER: 'off' }

/** Lets the guarded egress reach the loopback mock server (a positive control). */
export const ALLOW_PRIVATE_OUTBOUND: Readonly<Record<string, string>> = {
  SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
}

/** PDF points per millimetre. */
export const PT_PER_MM = 72 / 25.4

// ─── PDF ───────────────────────────────────────────────────────────────────

/**
 * Build a small, valid PDF with one line of Helvetica text per page, so a merge
 * spec can tell its inputs' pages apart by their text.
 */
const escapePdfText = (text: string): string => text.replace(/[\\()]/g, (c) => `\\${c}`)

export const makeTestPdf = (pageTexts: readonly string[]): Buffer => {
  const pageCount = pageTexts.length
  const firstPageObject = 4
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageTexts.map((_, i) => `${firstPageObject + i * 2} 0 R`).join(' ')}] /Count ${pageCount} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  pageTexts.forEach((text, i) => {
    const stream = `BT /F1 24 Tf 72 720 Td (${escapePdfText(text)}) Tj ET`
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /F1 3 0 R >> >> /Contents ${firstPageObject + i * 2 + 1} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`
    )
  })
  const chunks: string[] = ['%PDF-1.4\n']
  const offsets: number[] = []
  const length = (): number => Buffer.byteLength(chunks.join(''), 'latin1')
  objects.forEach((body, i) => {
    offsets.push(length())
    chunks.push(`${i + 1} 0 obj\n${body}\nendobj\n`)
  })
  const xref = length()
  chunks.push(
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`,
    ...offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  )
  return Buffer.from(chunks.join(''), 'latin1')
}

/** A PDF as a `data:` URI, for `file/upload` steps that seed merge inputs. */
export const pdfDataUri = (pageTexts: readonly string[]): string =>
  `data:application/pdf;base64,${makeTestPdf(pageTexts).toString('base64')}`

export interface ReadPdf {
  readonly pageCount: number
  /** The text of each page, in order, whitespace collapsed. */
  readonly pageTexts: readonly string[]
  /** Each page's size in points. */
  readonly pageSizes: readonly { readonly width: number; readonly height: number }[]
  /** The smallest x (points from the left edge) of any text on each page. */
  readonly leftmostTextX: readonly number[]
  /** The number of raster images drawn on each page. */
  readonly imageCounts: readonly number[]
}

/** Read what a stored PDF really contains — the oracle every PDF spec asserts against. */
export const readPdf = async (bytes: Uint8Array): Promise<ReadPdf> => {
  const document = await getDocumentProxy(new Uint8Array(bytes))
  const { totalPages, text } = await extractText(document, { mergePages: false })
  const { items } = await extractTextItems(document)
  const pages = Array.from({ length: totalPages }, (_, i) => i + 1)
  const pageSizes = await Promise.all(
    pages.map(async (n) => {
      const [x0, y0, x1, y1] = (await document.getPage(n)).view
      return { width: (x1 ?? 0) - (x0 ?? 0), height: (y1 ?? 0) - (y0 ?? 0) }
    })
  )
  const imageCounts = await Promise.all(
    pages.map(async (n) => (await extractImages(document, n)).length)
  )
  return {
    pageCount: totalPages,
    pageTexts: text.map((page) => page.replace(/\s+/g, ' ').trim()),
    pageSizes,
    leftmostTextX: items.map((page) =>
      page
        .filter((item) => item.str.trim() !== '')
        .reduce((min, item) => Math.min(min, item.x), Infinity)
    ),
    imageCounts,
  }
}

// ─── ZIP (DOCX) ────────────────────────────────────────────────────────────

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

const crc32 = (bytes: Uint8Array): number => {
  let crc = 0xff_ff_ff_ff
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8)
  return (crc ^ 0xff_ff_ff_ff) >>> 0
}

/** A ZIP of STORED (uncompressed) entries — enough for a Word template fixture. */
export const buildZip = (entries: Readonly<Record<string, string | Uint8Array>>): Buffer => {
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const data = typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content)
    const nameBytes = Buffer.from(name, 'utf8')
    const crc = crc32(data)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04_03_4b_50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt32LE(crc, 14)
    header.writeUInt32LE(data.length, 18)
    header.writeUInt32LE(data.length, 22)
    header.writeUInt16LE(nameBytes.length, 26)
    local.push(header, nameBytes, data)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02_01_4b_50, 0)
    record.writeUInt16LE(20, 4)
    record.writeUInt16LE(20, 6)
    record.writeUInt32LE(crc, 16)
    record.writeUInt32LE(data.length, 20)
    record.writeUInt32LE(data.length, 24)
    record.writeUInt16LE(nameBytes.length, 28)
    record.writeUInt32LE(offset, 42)
    central.push(record, nameBytes)
    offset += header.length + nameBytes.length + data.length
  }
  const centralBytes = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06_05_4b_50, 0)
  end.writeUInt16LE(Object.keys(entries).length, 8)
  end.writeUInt16LE(Object.keys(entries).length, 10)
  end.writeUInt32LE(centralBytes.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, centralBytes, end])
}

/**
 * Read every entry of a ZIP, stored or deflated, through its central directory
 * (the engine may compress what it writes).
 */
export const readZip = (bytes: Uint8Array): Readonly<Record<string, string>> => {
  const buffer = Buffer.from(bytes)
  const endAt = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (endAt < 0) throw new Error('not a ZIP container')
  const count = buffer.readUInt16LE(endAt + 10)
  let at = buffer.readUInt32LE(endAt + 16)
  const entries: Record<string, string> = {}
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
    entries[name] = (method === 8 ? inflateRawSync(raw) : raw).toString('utf8')
    at += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

/** One paragraph of plain text, as Word writes it. */
export const wParagraph = (text: string): string =>
  `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`

/**
 * Build a minimal but genuine `.docx`: the parts Word needs to open it, a body,
 * and optionally a page header and footer carrying their own text.
 */
export const buildDocx = (parts: {
  readonly body: string
  readonly header?: string
  readonly footer?: string
}): Buffer => {
  const headerRef = parts.header ? `<w:headerReference w:type="default" r:id="rIdHeader"/>` : ''
  const footerRef = parts.footer ? `<w:footerReference w:type="default" r:id="rIdFooter"/>` : ''
  const relationships = [
    parts.header ? `<Relationship Id="rIdHeader" Type="${R_NS}/header" Target="header1.xml"/>` : '',
    parts.footer ? `<Relationship Id="rIdFooter" Type="${R_NS}/footer" Target="footer1.xml"/>` : '',
  ].join('')
  const entries: Record<string, string> = {
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      (parts.header
        ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>'
        : '') +
      (parts.footer
        ? '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
        : '') +
      '</Types>',
    '_rels/.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      `<Relationship Id="rId1" Type="${R_NS}/officeDocument" Target="word/document.xml"/>` +
      '</Relationships>',
    'word/_rels/document.xml.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relationships}</Relationships>`,
    'word/document.xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"><w:body>${parts.body}` +
      `<w:sectPr>${headerRef}${footerRef}</w:sectPr></w:body></w:document>`,
  }
  if (parts.header) {
    entries['word/header1.xml'] =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="${W_NS}">${parts.header}</w:hdr>`
  }
  if (parts.footer) {
    entries['word/footer1.xml'] =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="${W_NS}">${parts.footer}</w:ftr>`
  }
  return buildZip(entries)
}

/** The visible text of one Word XML part: every `<w:t>`, joined, paragraph by paragraph. */
export const wordText = (xml: string): readonly string[] =>
  [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map((paragraph) =>
    [...paragraph[0].matchAll(/<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>/g)].map((t) => t[1]).join('')
  )

/** Whether a string parses as XML (an unescaped `&` or `<` in a value breaks it). */
export const isWellFormedXml = (xml: string): boolean => {
  try {
    // Bun ships an XML parser; a malformed part throws.
    ;(Bun as unknown as { XML: { parse: (s: string) => unknown } }).XML.parse(xml)
    return true
  } catch {
    return false
  }
}

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

// ─── A project directory with assets beside the config ─────────────────────

/** A project laid out on disk: the config, and the files beside it. */
export interface AssetProject {
  /** Absolute path of the project directory. */
  readonly dir: string
  /** Absolute path of the config file inside it. */
  readonly configPath: string
  readonly cleanup: () => Promise<void>
}

/**
 * Write a project the way an operator ships one — `app.json` plus private
 * files beside it (`templates/invoice.html`, `images/logo.png`) — so `assets`
 * resolve against a real project directory. `symlinks` maps a path inside the
 * project to an absolute target, for the containment specs.
 */
export const writeAssetProject = async (
  config: object,
  files: Readonly<Record<string, string | Uint8Array>>,
  symlinks: Readonly<Record<string, string>> = {}
): Promise<AssetProject> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-assets-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, JSON.stringify(config, null, 2), 'utf8')
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true })
    await writeFile(join(dir, path), content)
  }
  for (const [path, target] of Object.entries(symlinks)) {
    await mkdir(dirname(join(dir, path)), { recursive: true })
    await symlink(target, join(dir, path))
  }
  return { dir, configPath, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

/** Start `sovrium start` on an asset project, with extra env (SMTP, storage, renderer). */
export const startAssetProject = (
  project: AssetProject,
  env: Readonly<Record<string, string>>,
  options?: { readonly publicDir?: string }
): Promise<CliServerResult> =>
  startCliWithConfigFile(project.configPath, {
    port: 0,
    env: { ...env },
    ...(options?.publicDir ? { publicDir: options.publicDir } : {}),
  })
