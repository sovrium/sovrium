/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodePrintQuery } from '@/domain/models/api/tables/print'
import { cssStringLiteral, pagePrintRule, printStylesheet } from './print-stylesheet'

const setupOf = (query: Readonly<Record<string, string>>) => decodePrintQuery((key) => query[key])
const PAGE_OF = 'Page {page} of {pages}'

describe('printStylesheet', () => {
  test('is the same for the same set-up', () => {
    const setup = setupOf({ paper: 'letter' })
    expect(printStylesheet(setup, PAGE_OF)).toBe(printStylesheet(setup, PAGE_OF))
  })

  test('opens on A4 landscape, normal margins, at full size, ruled, numbered', () => {
    const css = printStylesheet(setupOf({}), PAGE_OF)
    expect(css).toContain('@page{size:A4 landscape;margin:0.75in;')
    expect(css).toContain('@bottom-center{content:"Page " counter(page) " of " counter(pages);')
    expect(css).toContain('main{font-size:10pt}')
    expect(css).toContain('[data-print-table] th,[data-print-table] td{border:1px solid #555}')
    expect(css).toContain('[data-print-table] thead{display:table-header-group}')
    expect(css).toContain('[data-print-table] tr{break-inside:avoid}')
    expect(css).toContain('@media print{body{padding:0}[data-print-screen]{display:none}')
    expect(css).not.toContain('break-before:page')
  })

  test('opens the records layout in portrait', () => {
    expect(printStylesheet(setupOf({ layout: 'records' }), PAGE_OF)).toContain(
      '@page{size:A4 portrait;'
    )
  })

  test('writes each chosen paper, margin, scale and switch', () => {
    const css = printStylesheet(
      setupOf({
        layout: 'records',
        paper: 'legal',
        orientation: 'landscape',
        margins: 'narrow',
        scale: '70',
        gridlines: 'false',
        pageNumbers: 'false',
        onePerPage: 'true',
      }),
      PAGE_OF
    )
    expect(css).toContain('@page{size:legal landscape;margin:0.25in;}')
    expect(css).not.toContain('@bottom-center')
    expect(css).toContain('main{font-size:7pt}')
    expect(css).toContain('[data-print-table] thead th{border-bottom:1px solid #555}')
    expect(css).toContain('[data-print-record]+[data-print-record]{break-before:page}')
  })

  test('writes nothing an address asked for outside the closed lists', () => {
    const planted = '</style><script>alert(1)</script>'
    const css = printStylesheet(
      setupOf({ paper: planted, margins: planted, scale: planted }),
      PAGE_OF
    )
    expect(css).not.toContain('<')
    expect(css).toContain('@page{size:A4 landscape;margin:0.75in;')
  })

  test('escapes the page words so they can close neither the string nor the element', () => {
    const css = printStylesheet(setupOf({}), 'P "{page}"</style><b>{pages}\\')
    expect(css).not.toContain('</style')
    expect(css).not.toContain('<b>')
    expect(css).toContain('counter(page)')
    expect(css).toContain('counter(pages)')
  })
})

describe('cssStringLiteral', () => {
  test('keeps letters, digits and spaces, hex-escapes the rest', () => {
    expect(cssStringLiteral('Page 2 sur')).toBe('"Page 2 sur"')
    expect(cssStringLiteral('a"b')).toBe('"a\\22 b"')
    expect(cssStringLiteral('<')).toBe('"\\3c "')
    expect(cssStringLiteral('\\')).toBe('"\\5c "')
  })
})

describe('pagePrintRule', () => {
  test('a button declaring no paper adds no rule', () => {
    expect(pagePrintRule({})).toBeUndefined()
  })

  test('paper, orientation and margins become one rule from the closed lists', () => {
    expect(pagePrintRule({ paper: 'a5', orientation: 'landscape', margins: 'narrow' })).toBe(
      '@page{size:A5 landscape;margin:0.25in}'
    )
  })

  test('each key alone declares only itself, leaving the rest to the print dialog', () => {
    expect(pagePrintRule({ paper: 'a3' })).toBe('@page{size:A3}')
    expect(pagePrintRule({ orientation: 'portrait' })).toBe('@page{size:portrait}')
    expect(pagePrintRule({ margins: 'wide' })).toBe('@page{margin:1in}')
  })

  test("the paper names are the print document's", () => {
    expect(pagePrintRule({ paper: 'letter', orientation: 'landscape' })).toBe(
      '@page{size:letter landscape}'
    )
  })
})
