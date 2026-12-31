/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { PDFDict, PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { getDocumentProxy } from 'unpdf'
import { SignaturePdf } from '@/application/ports/services/signature-pdf'
import { markContents, markLines } from '@/domain/models/app/signatures/signature-proof-service'
import { SignaturePdfLive } from './signature-pdf-live'

const AT = '2026-11-03T10:15:30.123Z'

/** A two-page frozen copy: a plain box `employee_sig` on page 2, and one seal field. */
const frozenCopy = async (): Promise<Uint8Array> => {
  const doc = await PDFDocument.create()
  doc.addPage([595, 842])
  const last = doc.addPage([595, 842])
  const box = doc.context.register(
    doc.context.obj({
      ...{ Type: 'Annot', Subtype: 'Widget', T: PDFString.of('employee_sig') },
      ...{ Rect: [320, 120, 500, 180], P: last.ref },
    })
  )
  const seal = doc.context.register(
    doc.context.obj({
      ...{ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of('organisation_seal') },
      ...{ F: 132, Rect: [0, 0, 0, 0], P: last.ref },
    })
  )
  last.node.addAnnot(box)
  last.node.addAnnot(seal)
  doc.catalog.getOrCreateAcroForm().addField(seal)
  return doc.save({ useObjectStreams: false })
}

/** A 1 × 1 PNG. */
const PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64'
  )
)

const run = <A, E>(effect: Effect.Effect<A, E, SignaturePdf>) =>
  Effect.runPromise(effect.pipe(Effect.provide(SignaturePdfLive)))

const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1')

const stampsOf = async (bytes: Uint8Array) => {
  const document = await getDocumentProxy(new Uint8Array(bytes))
  const pages = await Promise.all(
    Array.from({ length: document.numPages }, (_, i) => document.getPage(i + 1))
  )
  const annotations = await Promise.all(pages.map((page) => page.getAnnotations()))
  return annotations.flatMap((list, index) =>
    list
      .filter((annotation) => annotation.subtype === 'Stamp')
      .map((annotation) => ({
        page: index + 1,
        rect: annotation.rect as number[],
        contents: String(annotation.contentsObj?.str ?? ''),
      }))
  )
}

describe('SignaturePdfLive', () => {
  test('layout reads each page and the named boxes the copy holds', async () => {
    const layout = await run(
      Effect.flatMap(SignaturePdf, (pdf) =>
        Effect.promise(frozenCopy).pipe(Effect.flatMap(pdf.layout))
      )
    )
    expect(layout.pages).toHaveLength(2)
    expect(layout.fields).toContainEqual({
      name: 'employee_sig',
      page: 1,
      rect: [320, 120, 500, 180],
    })
  })

  test('completes the copy with one revision of stamps, and no new signature field', async () => {
    const frozen = await frozenCopy()
    const signed = await run(
      Effect.flatMap(SignaturePdf, (pdf) =>
        pdf.completeRevision({
          frozen,
          marks: [
            {
              box: { page: 1, x: 320, y: 120, width: 180, height: 60 },
              contents: markContents('Ada Lovelace 李', AT),
              lines: markLines('Ada Lovelace 李', AT),
            },
            {
              box: { page: 0, x: 72, y: 82, width: 180, height: 60 },
              contents: markContents('Offer) Tj /S /JavaScript /JS (x', AT),
              lines: markLines('Offer) Tj /S /JavaScript /JS (x', AT),
              image: PNG,
            },
          ],
        })
      )
    )
    expect(Buffer.from(signed.subarray(0, frozen.length)).equals(Buffer.from(frozen))).toBe(true)
    expect(latin1(signed.subarray(frozen.length)).match(/%%EOF/g)).toHaveLength(1)
    expect(latin1(signed).match(/\/FT\s*\/Sig\b/g)).toHaveLength(1)
    const stamps = await stampsOf(signed)
    expect(stamps).toContainEqual({
      page: 2,
      rect: [320, 120, 500, 180],
      contents: `Signed by Ada Lovelace 李 on ${AT}`,
    })
    expect(stamps.find((stamp) => stamp.page === 1)?.contents).toContain('Offer) Tj /S /JavaScript')
    const parsed = await PDFDocument.load(signed)
    const scripts = parsed.context
      .enumerateIndirectObjects()
      .filter(([, object]) => object instanceof PDFDict && object.has(PDFName.of('JS')))
    expect(scripts).toHaveLength(0)
  })

  test('completes a copy with no mark with one empty revision', async () => {
    const frozen = await frozenCopy()
    const signed = await run(
      Effect.flatMap(SignaturePdf, (pdf) => pdf.completeRevision({ frozen, marks: [] }))
    )
    expect(signed.length).toBeGreaterThan(frozen.length)
    expect(Buffer.from(signed.subarray(0, frozen.length)).equals(Buffer.from(frozen))).toBe(true)
    expect(latin1(signed.subarray(frozen.length)).match(/%%EOF/g)).toHaveLength(1)
  })

  test('prints the proof lines, wraps them, and attaches the evidence file', async () => {
    const statement = `I accept ${'every clause of this long contract '.repeat(6)}as written.`
    const proof = await run(
      Effect.flatMap(SignaturePdf, (pdf) =>
        pdf.proofFile({
          title: 'Signature proof',
          evidenceJson: new TextEncoder().encode('{"version":1}'),
          lines: [
            { style: 'title', text: 'Signature proof' },
            { style: 'text', text: 'Ada Lovelace 李' },
            { style: 'text', text: statement },
            { style: 'fingerprint', text: 'f'.repeat(64) },
          ],
        })
      )
    )
    const document = await getDocumentProxy(new Uint8Array(proof))
    const items = (await (await document.getPage(1)).getTextContent()).items
    const text = items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
    expect(text).toContain('Ada Lovelace U+674E')
    expect(text).not.toContain('李')
    expect(text).toContain(statement.trim())
    expect(text).toContain('f'.repeat(64))
    const attachments = (await PDFDocument.load(proof)).getAttachments()
    expect(attachments.map((attachment) => attachment.name)).toEqual(['evidence.json'])
  })
})
