/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { deflateSync } from 'node:zlib'
import { describe, expect, test } from 'bun:test'
import {
  PAGE_NUMBER_TOKEN,
  TOTAL_PAGES_TOKEN,
} from '@/application/ports/services/document-renderer'
import {
  bandTemplate,
  countPdfPages,
  imageAreaRefusal,
  lengthToInches,
  marginsInInches,
  readPdfPageCount,
  toPrintToPdfParams,
  withPageCounters,
} from './renderer-page-setup'

describe('lengthToInches', () => {
  test('converts every print unit', () => {
    expect(lengthToInches('25.4mm')).toBeCloseTo(1)
    expect(lengthToInches('2.54cm')).toBeCloseTo(1)
    expect(lengthToInches('0.5in')).toBe(0.5)
    expect(lengthToInches('72pt')).toBe(1)
    expect(lengthToInches('96px')).toBe(1)
    expect(lengthToInches('.5in')).toBe(0.5)
  })

  test('refuses a unitless or unknown length', () => {
    expect(lengthToInches('20')).toBeUndefined()
    expect(lengthToInches('2em')).toBeUndefined()
    expect(lengthToInches('-1mm')).toBeUndefined()
  })
})

describe('toPrintToPdfParams', () => {
  test('defaults to A4 portrait with backgrounds and no bands', () => {
    const params = toPrintToPdfParams({})
    expect(params.paperWidth).toBeCloseTo(210 / 25.4)
    expect(params.paperHeight).toBeCloseTo(297 / 25.4)
    expect(params.landscape).toBe(false)
    expect(params.printBackground).toBe(true)
    expect(params.preferCSSPageSize).toBe(false)
    expect(params.displayHeaderFooter).toBe(false)
    expect(params.headerTemplate).toBeUndefined()
  })

  test('gives the paper in portrait and lets landscape turn it', () => {
    const params = toPrintToPdfParams({ pageSize: 'A3', orientation: 'landscape' })
    expect(params.paperWidth).toBeCloseTo(297 / 25.4)
    expect(params.paperHeight).toBeCloseTo(420 / 25.4)
    expect(params.landscape).toBe(true)
  })

  test('reads Letter and Legal in inches', () => {
    expect(toPrintToPdfParams({ pageSize: 'Letter' }).paperHeight).toBeCloseTo(11)
    expect(toPrintToPdfParams({ pageSize: 'Legal' }).paperHeight).toBeCloseTo(14)
  })

  test('converts the declared margins and leaves the others to the engine', () => {
    const params = toPrintToPdfParams({ margins: { top: '25.4mm', left: '0.5in' } })
    expect(params.marginTop).toBeCloseTo(1)
    expect(params.marginLeft).toBe(0.5)
    expect('marginRight' in params).toBe(false)
    expect(marginsInInches({ margins: { bottom: 'oops' } })).toEqual({})
  })

  test('a footer alone turns bands on with an empty header, not Chrome’s default one', () => {
    const params = toPrintToPdfParams({ footerHtml: `<p>Page ${PAGE_NUMBER_TOKEN}</p>` })
    expect(params.displayHeaderFooter).toBe(true)
    expect(params.headerTemplate).toBe('<span></span>')
    expect(params.footerTemplate).toContain('<span class="pageNumber"></span>')
  })
})

describe('page counters', () => {
  test('swap the tokens for Chrome’s counter elements', () => {
    expect(withPageCounters(`Page ${PAGE_NUMBER_TOKEN} of ${TOTAL_PAGES_TOKEN}`)).toBe(
      'Page <span class="pageNumber"></span> of <span class="totalPages"></span>'
    )
  })

  test('a band carries a readable base style before the caller’s HTML', () => {
    const band = bandTemplate('<div>Header</div>')
    expect(band.startsWith('<style>')).toBe(true)
    expect(band).toContain('font-size:10px')
    expect(band.endsWith('<div>Header</div>')).toBe(true)
    expect(band).toContain('padding:0 0.4in 0 0.4in')
  })

  test('a band is inset by the page margins it is printed in', () => {
    const band = bandTemplate('<div>Header</div>', { margins: { left: '40mm', right: '15mm' } })
    expect(band).toContain('padding:0 15mm 0 40mm')
  })
})

const pdf = (body: string): Uint8Array => new TextEncoder().encode(`%PDF-1.4\n${body}\n%%EOF`)

describe('countPdfPages', () => {
  test('counts page objects, never the page tree', () => {
    expect(
      countPdfPages(
        pdf(
          '<< /Type /Pages /Count 3 >> << /Type /Page >> << /Type/Page >> << /Type /Page/Parent 2 0 R >>'
        )
      )
    ).toBe(3)
  })

  test('falls back to the largest /Count when page objects are not visible', () => {
    expect(countPdfPages(pdf('<< /Type /Pages /Count 7 >> << /Count 2 >>'))).toBe(7)
  })

  test('is 0 for bytes that are no PDF', () => {
    expect(countPdfPages(new TextEncoder().encode('<html></html>'))).toBe(0)
  })
})

/** One cross-reference stream row, `/W [1 4 2]`. */
const entry = (type: number, field2: number, field3: number): number[] => [
  type,
  (field2 >> 24) & 255,
  (field2 >> 16) & 255,
  (field2 >> 8) & 255,
  field2 & 255,
  (field3 >> 8) & 255,
  field3 & 255,
]

/**
 * A PDF 1.5 file whose catalog, page tree and pages all live in ONE
 * Flate-compressed object stream, indexed by a cross-reference stream: what
 * a writer with object streams produces, and what a byte scan cannot read.
 */
const pdfWithCompressedPages = (pages: number): Uint8Array => {
  const kids = Array.from({ length: pages }, (_, i) => `${String(i + 3)} 0 R`).join(' ')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${String(pages)} >>`,
    ...Array.from(
      { length: pages },
      () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>'
    ),
  ]
  const offsets = objects.reduce<number[]>(
    (acc, _, i) => [...acc, i === 0 ? 0 : (acc[i - 1] ?? 0) + (objects[i - 1]?.length ?? 0) + 1],
    []
  )
  const header = objects.map((_, i) => `${String(i + 1)} ${String(offsets[i])}`).join(' ') + ' '
  const body = objects.join('\n')
  const packed = deflateSync(new TextEncoder().encode(header + body))
  const streamNumber = objects.length + 1
  const xrefNumber = streamNumber + 1
  const head = '%PDF-1.5\n'
  const streamHead = `${String(streamNumber)} 0 obj\n<< /Type /ObjStm /N ${String(objects.length)} /First ${String(header.length)} /Filter /FlateDecode /Length ${String(packed.length)} >>\nstream\n`
  const streamTail = '\nendstream\nendobj\n'
  const streamOffset = head.length
  const xrefOffset = streamOffset + streamHead.length + packed.length + streamTail.length
  const xrefRows = [
    entry(0, 0, 65_535),
    ...objects.map((_, i) => entry(2, streamNumber, i)),
    entry(1, streamOffset, 0),
    entry(1, xrefOffset, 0),
  ].flat()
  const xrefHead = `${String(xrefNumber)} 0 obj\n<< /Type /XRef /Size ${String(xrefNumber + 1)} /Root 1 0 R /W [1 4 2] /Length ${String(xrefRows.length)} >>\nstream\n`
  const tail = `\nendstream\nendobj\nstartxref\n${String(xrefOffset)}\n%%EOF\n`
  const encoder = new TextEncoder()
  return new Uint8Array([
    ...encoder.encode(head + streamHead),
    ...packed,
    ...encoder.encode(streamTail + xrefHead),
    ...xrefRows,
    ...encoder.encode(tail),
  ])
}

describe('readPdfPageCount', () => {
  test('counts the pages of a PDF whose page objects sit in a compressed object stream', async () => {
    const bytes = pdfWithCompressedPages(3)
    // The byte scan sees no page object: this is the case the parse is for.
    expect(countPdfPages(bytes)).toBe(0)
    expect(await readPdfPageCount(bytes)).toBe(3)
  })

  test('is 0 for bytes that are not a PDF', async () => {
    expect(await readPdfPageCount(new TextEncoder().encode('not a pdf'))).toBe(0)
  })
})

describe('imageAreaRefusal', () => {
  test('a usual image fits', () => {
    expect(imageAreaRefusal({ width: 1200, height: 630, scale: 2 })).toBeUndefined()
  })

  test('a side above the browser limit is refused, scale included', () => {
    expect(imageAreaRefusal({ width: 1200, height: 30_000, scale: 1 })).toContain('side limit')
    expect(imageAreaRefusal({ width: 9000, height: 100, scale: 2 })).toContain('side limit')
  })

  test('an area above the pixel budget is refused', () => {
    expect(imageAreaRefusal({ width: 8000, height: 8000, scale: 1 })).toContain('area limit')
  })
})
