/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from '@cantoo/pdf-lib'
import { describe, expect, test } from 'bun:test'
import { EditRefusal, pdfLib } from './pdf-editor-library'
import {
  assertRewritable,
  carriesSignature,
  SIGNED_PDF_REFUSAL,
  SignedPdfRefusal,
} from './pdf-rewrite-guard'

/** A one-page PDF with a signature field, signed (`/V` set) or empty. */
const withSignatureField = async (signed: boolean, objectStreams = false) => {
  const doc = await PDFDocument.create()
  const page = doc.addPage([200, 200])
  const ctx = doc.context
  const widget = ctx.obj({
    ...{ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', F: 4, P: page.ref },
    T: PDFString.of('seal'),
    Rect: [0, 0, 0, 0],
  })
  if (signed) {
    const value = ctx.obj({
      ...{ Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'ETSI.CAdES.detached' },
      ByteRange: [0, 10, 20, 30],
      Contents: PDFHexString.of('00'.repeat(16)),
    })
    widget.set(PDFName.of('V'), ctx.register(value))
  }
  const ref = ctx.register(widget)
  page.node.addAnnot(ref)
  doc.catalog.getOrCreateAcroForm().addField(ref)
  doc.catalog.getOrCreateAcroForm().dict.set(PDFName.of('SigFlags'), PDFNumber.of(signed ? 3 : 0))
  return PDFDocument.load(await doc.save({ useObjectStreams: objectStreams }))
}

const plain = async () => {
  const doc = await PDFDocument.create()
  doc.addPage([200, 200])
  return PDFDocument.load(await doc.save())
}

describe('carriesSignature', () => {
  test('a signed signature field is a signature', async () => {
    expect(carriesSignature(await pdfLib(), await withSignatureField(true))).toBe(true)
  })

  test('a signature kept in an object stream is found', async () => {
    expect(carriesSignature(await pdfLib(), await withSignatureField(true, true))).toBe(true)
  })

  test('an empty signature field, as a frozen copy declares for the seal, is not', async () => {
    expect(carriesSignature(await pdfLib(), await withSignatureField(false))).toBe(false)
  })

  test('a plain PDF is not', async () => {
    expect(carriesSignature(await pdfLib(), await plain())).toBe(false)
  })
})

describe('assertRewritable', () => {
  test('refuses a signed PDF with an edit refusal the step reports', async () => {
    const lib = await pdfLib()
    const document = await withSignatureField(true)
    const run = () => assertRewritable(lib, document)
    expect(run).toThrow(SignedPdfRefusal)
    expect(run).toThrow(EditRefusal)
    expect(run).toThrow(SIGNED_PDF_REFUSAL)
  })

  test('lets an unsigned PDF through', async () => {
    const lib = await pdfLib()
    const document = await withSignatureField(false)
    expect(() => assertRewritable(lib, document)).not.toThrow()
  })
})
