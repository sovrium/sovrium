/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DOCX_MEDIA_TYPE } from '@/domain/kernel/identity/attachment-content-type'
import { pdfLib } from '@/infrastructure/export/pdf-editor-library'
import { extractAttachmentText, readPdfTextLayer } from './document-parser'

/** A two-page PDF with a line of text on its first page. */
const twoPagePdf = async (): Promise<Uint8Array> => {
  const lib = await pdfLib()
  const document = await lib.PDFDocument.create()
  document.addPage([612, 792]).drawText('Quarterly report', { x: 50, y: 700 })
  document.addPage([612, 792])
  return document.save()
}

/** Every process warning emitted while `run` is awaited. */
const warningsDuring = async (run: () => Promise<unknown>): Promise<readonly string[]> => {
  const seen: string[] = []
  const listen = (warning: Error): void => {
    seen.push(warning.name)
  }
  process.on('warning', listen)
  try {
    await run()
    // A warning is emitted on the next tick of the event loop.
    await new Promise((resolve) => setTimeout(resolve, 10))
  } finally {
    process.off('warning', listen)
  }
  return seen
}

describe('readPdfTextLayer', () => {
  test('without a deadline, reads the text and arms no timer the runtime must clamp', async () => {
    const pdf = await twoPagePdf()
    const read = { result: undefined as Awaited<ReturnType<typeof readPdfTextLayer>> | undefined }
    const warnings = await warningsDuring(async () => {
      read.result = await readPdfTextLayer(pdf, 10)
    })
    expect(read.result?.pages).toBe(2)
    expect(read.result?.text).toContain('Quarterly report')
    expect(read.result?.timedOut).toBeUndefined()
    expect(warnings).not.toContain('TimeoutOverflowWarning')
  })

  test('a deadline further off than a timer holds neither warns nor ends the read early', async () => {
    const pdf = await twoPagePdf()
    const farOff = Date.now() + 2 ** 32
    const read = { result: undefined as Awaited<ReturnType<typeof readPdfTextLayer>> | undefined }
    const warnings = await warningsDuring(async () => {
      read.result = await readPdfTextLayer(pdf, 10, farOff)
    })
    expect(read.result?.timedOut).toBeUndefined()
    expect(read.result?.text).toContain('Quarterly report')
    expect(warnings).not.toContain('TimeoutOverflowWarning')
  })

  test('a deadline already past answers timedOut', async () => {
    const result = await readPdfTextLayer(await twoPagePdf(), 10, Date.now() - 1)
    expect(result).toEqual({ pages: 2, timedOut: true })
  })

  test('more pages than allowed answers the count alone', async () => {
    expect(await readPdfTextLayer(await twoPagePdf(), 1)).toEqual({ pages: 2 })
  })
})

const text = (value: string): Uint8Array => new TextEncoder().encode(value)

describe('extractAttachmentText', () => {
  test('gives CSV and Markdown verbatim', async () => {
    const csv = 'service,day_rate_eur\ndevelopment,140\n'
    expect(await extractAttachmentText({ mediaType: 'text/csv', bytes: text(csv) })).toBe(csv)
    expect(await extractAttachmentText({ mediaType: 'text/markdown', bytes: text('# T') })).toBe(
      '# T'
    )
  })

  test('an image has no text, and a damaged Word document none either', async () => {
    expect(
      await extractAttachmentText({ mediaType: 'image/png', bytes: new Uint8Array(8) })
    ).toBeUndefined()
    expect(
      await extractAttachmentText({ mediaType: DOCX_MEDIA_TYPE, bytes: text('PK broken') })
    ).toBeUndefined()
  })

  test('a PDF the parser cannot read falls back to its bytes as text', async () => {
    expect(
      await extractAttachmentText({ mediaType: 'application/pdf', bytes: text('%PDF-1.4 hello') })
    ).toContain('hello')
  })
})
