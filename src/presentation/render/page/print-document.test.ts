/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodePrintQuery } from '@/domain/models/api/tables/print'
import {
  PRINT_WORD_KEYS,
  printableRichText,
  printDocument,
  type PrintRows,
  type PrintWords,
} from './print-document'

const setupOf = (query: Readonly<Record<string, string>>) => decodePrintQuery((key) => query[key])

/** Every word as its own key, so a test reads which word went where. */
const WORDS = Object.fromEntries(PRINT_WORD_KEYS.map((key) => [key, key])) as PrintWords
const ENGLISH: PrintWords = {
  ...WORDS,
  'print.printedOn': 'Printed on {date}',
  'print.truncated':
    'The first {shown} of {matched} rows are printed. Narrow the view to print the rest.',
  'print.pageOf': 'Page {page} of {pages}',
}

const ROWS: PrintRows = {
  lang: 'en',
  locale: 'en-US',
  title: 'Open orders',
  printedOn: 'November 16, 2026',
  columns: ['Customer', 'Total'],
  rows: [
    [{ text: 'Café Méridien' }, { text: '€89.90' }],
    [{ text: '<img src=x onerror=alert(1)>Moulin' }, { html: printableRichText('<p>Two</p>') }],
  ],
  matched: 2,
  truncated: false,
}

describe('printDocument', () => {
  test('is the same for the same rows, set-up, words and nonce', () => {
    const setup = setupOf({ paper: 'letter' })
    expect(printDocument(ROWS, setup, ENGLISH, 'n1')).toBe(
      printDocument(ROWS, setup, ENGLISH, 'n1')
    )
  })

  test('draws the title, the date, a header row and a row per record in the table layout', () => {
    const html = printDocument(ROWS, setupOf({}), ENGLISH, 'n1')
    expect(html).toContain('<html lang="en">')
    expect(html).toContain('<title>Open orders</title><style nonce="n1">')
    expect(html).toContain('<h1>Open orders</h1><p>Printed on November 16, 2026</p>')
    expect(html).toContain('<th scope="col">Customer</th><th scope="col">Total</th>')
    expect(html).toContain('<td>Café Méridien</td><td>€89.90</td>')
    expect(html).toContain('<script nonce="n1">')
  })

  test('escapes every value, and keeps a rich text as its sanitized markup', () => {
    const html = printDocument(ROWS, setupOf({}), ENGLISH, 'n1')
    expect(html).toContain('<td>&lt;img src=x onerror=alert(1)&gt;Moulin</td>')
    expect(html).toContain('<td><p>Two</p></td>')
    expect(html).not.toContain('<img')
  })

  test('draws a block per record, its labels and values, in the records layout', () => {
    const html = printDocument(ROWS, setupOf({ layout: 'records' }), ENGLISH, 'n1')
    expect(html).toContain('<article data-print-record><dl><dt>Customer</dt><dd>Café Méridien</dd>')
    expect(html).not.toContain('<table')
    expect(html).toContain('name="onePerPage"')
    expect(html).not.toContain('name="gridlines"')
  })

  test('writes the set-up form from the closed lists, the chosen values selected', () => {
    const planted = '"><script>alert(1)</script>'
    const html = printDocument(
      ROWS,
      setupOf({ paper: 'letter', orientation: planted, view: 'open_orders' }),
      ENGLISH,
      'n1'
    )
    expect(html).toContain('<option value="letter" selected>print.paper.letter</option>')
    expect(html).toContain('<option value="landscape" selected>')
    expect(html).toContain('<input type="hidden" name="view" value="open_orders">')
    expect(html).not.toContain(planted)
    expect(html.match(/<script/g)).toHaveLength(1)
  })

  test('sends an unticked box as false, a ticked one as true after it', () => {
    const html = printDocument(ROWS, setupOf({ gridlines: 'false' }), ENGLISH, 'n1')
    expect(html).toContain(
      '<input type="hidden" name="gridlines" value="false"><input type="checkbox" name="gridlines" value="true">'
    )
    expect(html).toContain('<input type="checkbox" name="pageNumbers" value="true" checked>')
  })

  test('says how many rows a cut print holds, in the page locale', () => {
    const cut = { ...ROWS, rows: ROWS.rows.slice(0, 1), matched: 3412, truncated: true }
    expect(printDocument(cut, setupOf({}), ENGLISH, 'n1')).toContain(
      'The first 1 of 3,412 rows are printed. Narrow the view to print the rest.'
    )
  })

  test('says there is nothing to print when no row is left', () => {
    const html = printDocument({ ...ROWS, rows: [], matched: 0 }, setupOf({}), ENGLISH, 'n1')
    expect(html).toContain('<p>print.empty</p>')
    expect(html).not.toContain('<table')
  })

  test('writes the nonce only as an attribute, escaped', () => {
    const html = printDocument(ROWS, setupOf({}), ENGLISH, '"><x')
    expect(html).not.toContain('"><x')
  })
})

describe('printableRichText', () => {
  test('keeps emphasis, drops scripts and images', () => {
    expect(
      String(
        printableRichText('<p>Two <strong>rye</strong><img src="a.png"></p><script>x()</script>')
      )
    ).toBe('<p>Two <strong>rye</strong></p>')
  })
})
