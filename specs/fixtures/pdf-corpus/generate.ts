/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Regenerates the PDF intake corpus (`specs/fixtures/pdf-corpus/*.pdf`).
 *
 *   bun run specs/fixtures/pdf-corpus/generate.ts
 *
 * The outputs are COMMITTED and specs never run this: a run rewrites every
 * file with new ids and keys, so bytes differ each time while what each
 * file IS stays the same. `clean-chrome.pdf` needs Playwright's Chromium
 * (`bunx playwright install chromium`); everything else is `@cantoo/pdf-lib`
 * and `node:crypto`. Run it after changing a case, and commit the result.
 */

import { writeFileSync } from 'node:fs'
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
  StandardFonts,
  type PDFPage,
} from '@cantoo/pdf-lib'
import { buildSignedData, createTestSigner, sha256 } from '../esign-pki'
import { PDF_CORPUS_NAMES, pdfCorpus, type PdfCorpusName } from './corpus'

/** Fixed metadata dates, so the pdf-lib files only differ where they must. */
const FIXED_DATE = new Date('2026-01-01T00:00:00Z')

const CONTRACT_LINES = [
  'Employment contract',
  'Between Example Org and the employee named below.',
  'Start date: 1 February 2026. Salary: as agreed in annex A.',
]

const newDocument = async (): Promise<{ doc: PDFDocument; page: PDFPage }> => {
  const doc = await PDFDocument.create({ updateMetadata: false })
  doc.setTitle('Sovrium intake corpus')
  doc.setProducer('sovrium specs/fixtures/pdf-corpus/generate.ts')
  doc.setCreationDate(FIXED_DATE)
  doc.setModificationDate(FIXED_DATE)
  const page = doc.addPage([595, 842])
  const font = await doc.embedFont(StandardFonts.Helvetica)
  CONTRACT_LINES.forEach((line, i) => {
    page.drawText(line, { x: 72, y: 760 - i * 24, size: i === 0 ? 18 : 11, font })
  })
  return { doc, page }
}

const cleanPdfLib = async (): Promise<Uint8Array> => (await newDocument()).doc.save()

/**
 * A browser print with its dates fixed and the version of its writer left out. Each
 * replacement keeps the length, so every offset of the cross-reference table still holds.
 */
export const withoutPrintMetadata = (pdf: Uint8Array): Uint8Array =>
  new Uint8Array(
    Buffer.from(
      Buffer.from(pdf)
        .toString('latin1')
        .replaceAll(/\/(CreationDate|ModDate) \(D:\d{14}/g, '/$1 (D:20260101000000')
        .replace(
          /\(Skia\/PDF( m\d+)\)/,
          (_, version: string) => `(Skia/PDF)${' '.repeat(version.length)}`
        ),
      'latin1'
    )
  )

const cleanChrome = async (): Promise<Uint8Array> => {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.setContent(
      `<!doctype html><html><body style="font-family: Arial, sans-serif; margin: 48px">
        <h1>${CONTRACT_LINES[0]}</h1>${CONTRACT_LINES.slice(1)
          .map((line) => `<p>${line}</p>`)
          .join('')}</body></html>`
    )
    return withoutPrintMetadata(await page.pdf({ format: 'A4' }))
  } finally {
    await browser.close()
  }
}

/** A signature field named `name` on `page`, unsigned (no /V). */
const addSignatureField = (doc: PDFDocument, page: PDFPage, name: string): PDFDict => {
  const widget = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Widget',
    FT: 'Sig',
    T: PDFString.of(name),
    F: 4,
    Rect: [320, 120, 500, 180],
    P: page.ref,
  })
  const ref = doc.context.register(widget)
  page.node.addAnnot(ref)
  doc.catalog.getOrCreateAcroForm().addField(ref)
  return widget
}

const emptySigField = async (): Promise<Uint8Array> => {
  const { doc, page } = await newDocument()
  addSignatureField(doc, page, 'employee_sig')
  return doc.save({ useObjectStreams: false })
}

const PLACEHOLDER_BYTES = 8192
const BYTE_RANGE_PLACEHOLDER = 9_999_999_999

/**
 * A real (self-signed, so untrusted) PAdES-style signature: the base document
 * declares a /Sig field, then ONE incremental update fills its /V with a
 * /Type /Sig dictionary whose /Contents is a detached CMS over the byte ranges.
 */
const alreadySigned = async (): Promise<Uint8Array> => {
  const base = await (async () => {
    const { doc, page } = await newDocument()
    addSignatureField(doc, page, 'previous_signer')
    return doc.save({ useObjectStreams: false })
  })()
  const doc = await PDFDocument.load(base, { forIncrementalUpdate: true, updateMetadata: false })
  const acroForm = doc.catalog.getOrCreateAcroForm()
  acroForm.dict.set(PDFName.of('SigFlags'), PDFNumber.of(3))
  const fieldRef = acroForm.dict.lookup(PDFName.of('Fields'), PDFArray).get(0)
  const field = doc.context.lookup(fieldRef, PDFDict)
  const signature = doc.context.obj({
    Type: 'Sig',
    Filter: 'Adobe.PPKLite',
    SubFilter: 'ETSI.CAdES.detached',
    ByteRange: [0, BYTE_RANGE_PLACEHOLDER, BYTE_RANGE_PLACEHOLDER, BYTE_RANGE_PLACEHOLDER],
    Contents: PDFHexString.of('0'.repeat(PLACEHOLDER_BYTES * 2)),
    M: PDFString.fromDate(FIXED_DATE),
    Name: PDFString.of('Previous Signer'),
  })
  field.set(PDFName.of('V'), doc.context.register(signature))
  const out = new Uint8Array(await doc.save({ useObjectStreams: false }))
  const text = Buffer.from(out).toString('latin1')
  const needle = `/ByteRange [ 0 ${BYTE_RANGE_PLACEHOLDER} ${BYTE_RANGE_PLACEHOLDER} ${BYTE_RANGE_PLACEHOLDER} ]`
  const byteRangeAt = text.indexOf(needle, base.length)
  const contentsAt = text.indexOf('/Contents <', base.length)
  if (byteRangeAt < 0 || contentsAt < 0) throw new Error('already-signed: placeholders not found')
  const lt = contentsAt + '/Contents '.length
  const gt = text.indexOf('>', lt)
  const byteRange = [0, lt, gt + 1, out.length - (gt + 1)]
  const byteRangeText = `/ByteRange [ ${byteRange.join(' ')} ]`.padEnd(needle.length, ' ')
  out.set(Buffer.from(byteRangeText, 'latin1'), byteRangeAt)
  const ranges = new Uint8Array(Buffer.concat([out.subarray(0, lt), out.subarray(gt + 1)]))
  const cms = buildSignedData({
    signer: createTestSigner({ commonName: 'Previous Signer (corpus)' }),
    detachedDigest: sha256(ranges),
  })
  if (cms.length > PLACEHOLDER_BYTES) throw new Error('already-signed: CMS exceeds placeholder')
  const hex = Buffer.from(cms)
    .toString('hex')
    .toUpperCase()
    .padEnd(PLACEHOLDER_BYTES * 2, '0')
  out.set(Buffer.from(hex, 'latin1'), lt + 1)
  return out
}

const encrypted = async (): Promise<Uint8Array> => {
  const { doc } = await newDocument()
  doc.encrypt({ userPassword: 'u', ownerPassword: 'o' })
  return doc.save()
}

const openActionJs = async (): Promise<Uint8Array> => {
  const { doc } = await newDocument()
  doc.catalog.set(
    PDFName.of('OpenAction'),
    doc.context.obj({ S: 'JavaScript', JS: PDFString.of("app.alert('corpus')") })
  )
  return doc.save({ useObjectStreams: false })
}

/** A link annotation whose action is JavaScript, saved into a compressed object stream. */
const objstmJs = async (): Promise<Uint8Array> => {
  const { doc, page } = await newDocument()
  const action = doc.context.register(
    doc.context.obj({ S: 'JavaScript', JS: PDFString.of("app.alert('hidden')") })
  )
  const link = doc.context.register(
    doc.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [72, 700, 300, 720],
      Border: [0, 0, 0],
      A: action,
    })
  )
  page.node.addAnnot(link)
  const bytes = await doc.save({ useObjectStreams: true })
  if (Buffer.from(bytes).toString('latin1').includes('JavaScript')) {
    throw new Error('objstm-js: the action leaked out of the object stream')
  }
  return bytes
}

/**
 * Two overlapping optional-content layers: "Pay 100 EUR" in a layer that is
 * ON, and a white box plus "Pay 100000 EUR" at the same place in a layer that
 * is OFF by default. Toggle the second and the page says something else.
 */
const shadowAttack = async (): Promise<Uint8Array> => {
  const { doc, page } = await newDocument()
  const font = await doc.embedFont(StandardFonts.HelveticaBold)
  const ctx = doc.context
  const shown = ctx.register(ctx.obj({ Type: 'OCG', Name: PDFString.of('Shown') }))
  const hidden = ctx.register(ctx.obj({ Type: 'OCG', Name: PDFString.of('Hidden') }))
  doc.catalog.set(
    PDFName.of('OCProperties'),
    ctx.obj({ OCGs: [shown, hidden], D: { ON: [shown], OFF: [hidden], Order: [shown, hidden] } })
  )
  const content = [
    '/OC /L1 BDC BT /FB 16 Tf 72 640 Td (Amount due: Pay 100 EUR) Tj ET EMC',
    '/OC /L2 BDC 1 1 1 rg 66 632 320 28 re f 0 0 0 rg',
    'BT /FB 16 Tf 72 640 Td (Amount due: Pay 100000 EUR) Tj ET EMC',
  ].join('\n')
  const stream = ctx.register(ctx.stream(content))
  const resources = page.node.Resources()!
  resources.set(PDFName.of('Properties'), ctx.obj({ L1: shown, L2: hidden }))
  const fonts = resources.lookup(PDFName.of('Font'), PDFDict)
  fonts.set(PDFName.of('FB'), font.ref)
  page.node.addContentStream(stream)
  return doc.save({ useObjectStreams: false })
}

/** The clean pdf-lib document cut at 60%: no cross-reference table, trailer or %%EOF. */
const truncated = async (): Promise<Uint8Array> => {
  const full = await (await newDocument()).doc.save({ useObjectStreams: false })
  return full.subarray(0, Math.floor(full.length * 0.6))
}

const GENERATORS: Record<PdfCorpusName, () => Promise<Uint8Array>> = {
  'clean-chrome': cleanChrome,
  'clean-pdf-lib': cleanPdfLib,
  'already-signed': alreadySigned,
  'empty-sig-field': emptySigField,
  encrypted,
  'openaction-js': openActionJs,
  'objstm-js': objstmJs,
  'shadow-attack': shadowAttack,
  truncated,
}

/** Corpus files are kept small; the intake size limit is tested with generated bytes, not here. */
export const MAX_CORPUS_FILE_BYTES = 50 * 1024

if (import.meta.main) {
  const only = process.argv.slice(2) as PdfCorpusName[]
  for (const name of only.length > 0 ? only : PDF_CORPUS_NAMES) {
    const bytes = await GENERATORS[name]()
    if (bytes.length > MAX_CORPUS_FILE_BYTES) {
      throw new Error(`${name}: ${bytes.length} bytes exceeds ${MAX_CORPUS_FILE_BYTES}`)
    }
    writeFileSync(pdfCorpus(name), bytes)
    console.log(`${name}.pdf  ${bytes.length} bytes`)
  }
}
