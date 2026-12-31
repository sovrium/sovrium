/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import {
  DOCX_MIME,
  RENDERER_OFF,
  buildDocx,
  isWellFormedXml,
  wParagraph,
} from '@/specs/fixtures/documents'
import {
  XLSX_MIME,
  XLSX_STYLES,
  XLSX_STYLES_XML,
  buildXlsx,
  readXlsx,
  xlsxPart,
} from '@/specs/fixtures/office'
import { expectFailedStep } from '@/specs/fixtures/pdf-tools'
import type { AppEncoded } from '@/domain/models/app'
import type { XlsxCell } from '@/specs/fixtures/office'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the template-fill mode of document/generateXlsx
 *
 * User Story: US-AUTOMATIONS-ACTIONS-DOCUMENT-XLSX-TEMPLATE
 *
 * Templates are genuine workbooks built by `buildXlsx` the way Excel saves one
 * (strings in the shared-string table, styles in `xl/styles.xml`, formulas
 * with no cached value) and uploaded into a bucket. The output is read back
 * cell by cell with `readXlsx`, so a spec sees what Excel would open: the
 * value, its type, its style index and its formula. The fill runs inside the
 * binary, so every spec runs with the renderer OFF.
 */

const fillApp: AppEncoded = {
  name: 'quotes-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'templates' }],
  automations: [
    {
      name: 'fill-quote',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'fill',
          type: 'document',
          operator: 'generateXlsx',
          props: {
            template: { key: '{{trigger.data.templateKey}}', bucket: 'templates' },
            data: { quote: '{{trigger.data.quote}}', lines: '{{trigger.data.lines}}' },
            output: { filename: 'quote.xlsx' },
          },
        },
        respondWithStepOutput('{{steps.fill}}'),
      ],
    },
  ],
} as AppEncoded

const uploadTemplate = async (
  request: APIRequestContext,
  bytes: Buffer,
  name = 'quote-template.xlsx',
  mimeType = XLSX_MIME
): Promise<string> => {
  const response = await request.post('/api/buckets/templates/files', {
    multipart: { file: { name, mimeType, buffer: bytes } },
  })
  expect(response.status()).toBe(201)
  return (await response.json()).key
}

const QUOTE = {
  number: 'Q-2026-118',
  customer: 'Atelier Dupont',
  date: '2026-10-08',
  total: 1234.5,
}

const LINES = [
  { label: 'Website redesign', quantity: 1, unitPrice: 4500, total: 4500 },
  { label: 'Hosting (12 months)', quantity: 12, unitPrice: 25, total: 300 },
  { label: 'Training session', quantity: 2, unitPrice: 600, total: 1200 },
]

const b = XLSX_STYLES.bold
const euro = XLSX_STYLES.euro
const date = XLSX_STYLES.date

/**
 * The quote a finance team designed: a merged title, a header block, a line
 * loop on row 5, a total formula on row 6 and a footer on row 7.
 */
const QUOTE_TEMPLATE = buildXlsx([
  {
    name: 'Quote',
    widths: [30, 10, 14, 14],
    merges: ['A1:D1'],
    rows: [
      [{ value: 'Quote {{quote.number}}', style: b }],
      [{ value: 'Customer' }, { value: '{{quote.customer}}' }],
      [{ value: 'Date' }, { value: '{{quote.date}}', style: date }],
      [
        { value: 'Item', style: b },
        { value: 'Qty', style: b },
        { value: 'Unit price', style: b },
        { value: 'Total', style: b },
      ],
      [
        { value: '{{#each lines}}{{this.label}}' },
        { value: '{{this.quantity}}' },
        { value: '{{this.unitPrice}}', style: euro },
        { value: '{{this.total}}{{/each}}', style: euro },
      ],
      [undefined, undefined, { value: 'Total', style: b }, { formula: 'SUM(D5:D5)', style: euro }],
      [{ value: 'Thank you for your business' }],
    ],
  },
])

/** Excel's serial number of a calendar date (days since 1899-12-30). */
const excelSerial = (isoDate: string): number =>
  (Date.parse(`${isoDate}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000

const fillQuote = async (
  request: APIRequestContext,
  storage: { getFile: (key: string) => Promise<{ content: Uint8Array }> },
  template: Buffer,
  data: { readonly quote?: unknown; readonly lines?: unknown } = { quote: QUOTE, lines: LINES }
) => {
  const templateKey = await uploadTemplate(request, template)
  const response = await request.post('/api/automations/fill-quote/webhook', {
    data: { templateKey, ...data },
  })
  expect(response.status()).toBe(200)
  const { output } = await response.json()
  return { output, bytes: (await storage.getFile(output.key)).content }
}

/** A one-step YAML config with the given generateXlsx prop lines, for the validate specs. */
const xlsxConfig = (propsLines: readonly string[]): string =>
  [
    'name: quotes-app',
    'automations:',
    '  - name: fill-quote',
    '    trigger: { type: webhook, method: POST }',
    '    actions:',
    '      - name: fill',
    '        type: document',
    '        operator: generateXlsx',
    '        props:',
    "          template: { key: 'forms/quote.xlsx' }",
    "          output: { filename: 'quote.xlsx' }",
    ...propsLines,
  ].join('\n')

const cell = (value: string, style?: number): XlsxCell => ({ value, ...(style ? { style } : {}) })

test.describe('US-AUTOMATIONS-ACTIONS-DOCUMENT-XLSX-TEMPLATE: XLSX template fill', () => {
  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-001: An XLSX template stored in a bucket is filled from data, and the cells without tags are left as they were',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A quote header the finance team designed, uploaded into a bucket
      await startServerWithSchema(fillApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const template = buildXlsx([
        {
          name: 'Quote',
          rows: [
            [cell('Quote {{quote.number}}', b)],
            [cell('Prepared for'), cell('{{quote.customer}}')],
            [cell('Valid for 30 days')],
          ],
        },
      ])

      // WHEN: It is filled for a quote
      const { output, bytes } = await fillQuote(request, storage, template)

      // THEN: The tagged cells carry the values…
      expect(output.contentType).toBe(XLSX_MIME)
      const [sheet] = readXlsx(bytes)
      expect(sheet?.cells['A1']?.value).toBe('Quote Q-2026-118')
      expect(sheet?.cells['B2']?.value).toBe('Atelier Dupont')

      // AND: …and the cells without tags are exactly as designed
      expect(sheet?.cells['A2']?.value).toBe('Prepared for')
      expect(sheet?.cells['A3']?.value).toBe('Valid for 30 days')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-002: A cell holding a single tag takes the type of its value, so a number stays a number and a date a date',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A template whose amount and date cells each hold one tag, and a
      // label cell mixing text and a tag
      await startServerWithSchema(fillApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const template = buildXlsx([
        {
          name: 'Quote',
          rows: [
            [cell('Amount'), cell('{{quote.total}}', euro)],
            [cell('Issued'), cell('{{quote.date}}', date)],
            [cell('Reference {{quote.number}}')],
          ],
        },
      ])

      // WHEN: It is filled
      const { bytes } = await fillQuote(request, storage, template)

      // THEN: The amount is a NUMBER cell — a SUM over it adds it — not text
      const [sheet] = readXlsx(bytes)
      expect(sheet?.cells['B1']?.type).toBe('n')
      expect(sheet?.cells['B1']?.value).toBe(1234.5)

      // AND: The ISO date is an Excel date: a serial number in the date-styled cell
      expect(sheet?.cells['B2']?.type).toBe('n')
      expect(sheet?.cells['B2']?.value).toBe(excelSerial('2026-10-08'))
      expect(sheet?.cells['B2']?.style).toBe(date)

      // AND: A cell mixing text and a tag stays text
      expect(sheet?.cells['A3']?.value).toBe('Reference Q-2026-118')
      expect(['s', 'str', 'inlineStr']).toContain(sheet?.cells['A3']?.type)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-003: A row opening each in its first cell and closing it in its last repeats once per item, in order, and the rows below move down',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: The quote template, its line loop on row 5
      await startServerWithSchema(fillApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()

      // WHEN: It is filled with three lines
      const { bytes } = await fillQuote(request, storage, QUOTE_TEMPLATE)

      // THEN: Rows 5 to 7 hold the three lines, in order
      const [sheet] = readXlsx(bytes)
      expect([5, 6, 7].map((r) => sheet?.cells[`A${r}`]?.value)).toEqual([
        'Website redesign',
        'Hosting (12 months)',
        'Training session',
      ])
      expect([5, 6, 7].map((r) => sheet?.cells[`B${r}`]?.value)).toEqual([1, 12, 2])

      // AND: The total row and the footer moved down by two rows
      expect(sheet?.cells['C8']?.value).toBe('Total')
      expect(sheet?.cells['A9']?.value).toBe('Thank you for your business')
      expect(sheet?.rowCount).toBe(9)

      // AND: No tag survived the fill
      expect(JSON.stringify(sheet?.cells)).not.toContain('{{')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-004: A formula below a repeated row is widened to cover every repeated row, and the workbook recalculates when it opens',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: The quote template, whose total sums the single line row D5:D5
      await startServerWithSchema(fillApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()

      // WHEN: It is filled with three lines
      const { bytes } = await fillQuote(request, storage, QUOTE_TEMPLATE)

      // THEN: The moved total sums all three lines
      const [sheet] = readXlsx(bytes)
      expect(sheet?.cells['D8']?.formula).toBe('SUM(D5:D7)')

      // AND: Excel is told to recalculate on open, since no cached value is written
      expect(xlsxPart(bytes, 'xl/workbook.xml')).toMatch(/<calcPr[^>]*fullCalcOnLoad="1"/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-005: Filled and repeated cells keep the style of their template cell, and the workbook styles are unchanged',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: The quote template — bold title, date-formatted date, euro amounts
      await startServerWithSchema(fillApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()

      // WHEN: It is filled with three lines
      const { bytes } = await fillQuote(request, storage, QUOTE_TEMPLATE)

      // THEN: Every repeated amount cell carries the euro format of its template cell
      const [sheet] = readXlsx(bytes)
      expect([5, 6, 7].map((r) => sheet?.cells[`C${r}`]?.style)).toEqual([euro, euro, euro])
      expect([5, 6, 7].map((r) => sheet?.cells[`D${r}`]?.style)).toEqual([euro, euro, euro])

      // AND: Filled single cells keep theirs
      expect(sheet?.cells['A1']?.style).toBe(b)
      expect(sheet?.cells['B3']?.style).toBe(date)

      // AND: The styles part is byte-for-byte the designer's
      expect(xlsxPart(bytes, 'xl/styles.xml')).toBe(XLSX_STYLES_XML)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-006: Merged cells, column widths and the formulas of the template are kept as they were',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A template with a merged title, set column widths and a formula
      // that no loop touches
      await startServerWithSchema(fillApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const template = buildXlsx([
        {
          name: 'Quote',
          widths: [30, 10, 14, 14],
          merges: ['A1:D1'],
          rows: [
            [cell('Quote {{quote.number}}', b)],
            [
              cell('Deposit (30 %)'),
              undefined,
              undefined,
              { formula: 'ROUND(D3*0.3,2)', style: euro },
            ],
            [cell('Amount'), undefined, undefined, { value: '{{quote.total}}', style: euro }],
          ],
        },
      ])

      // WHEN: It is filled
      const { bytes } = await fillQuote(request, storage, template)

      // THEN: The layout and the formula are the designer's
      const [sheet] = readXlsx(bytes)
      expect(sheet?.merges).toEqual(['A1:D1'])
      expect(sheet?.widths).toEqual([30, 10, 14, 14])
      expect(sheet?.cells['D2']?.formula).toBe('ROUND(D3*0.3,2)')
      expect(sheet?.cells['D3']?.value).toBe(1234.5)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-007: Tags on every worksheet are filled, and each sheet keeps its name and order',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A two-sheet template: the quote, then its terms
      await startServerWithSchema(fillApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const template = buildXlsx([
        { name: 'Quote', rows: [[cell('Quote {{quote.number}}')]] },
        {
          name: 'Terms',
          rows: [[cell('These terms apply to quote {{quote.number}} for {{quote.customer}}')]],
        },
      ])

      // WHEN: It is filled
      const { bytes } = await fillQuote(request, storage, template)

      // THEN: Both sheets are filled, under their names, in their order
      const sheets = readXlsx(bytes)
      expect(sheets.map((s) => s.name)).toEqual(['Quote', 'Terms'])
      expect(sheets[0]?.cells['A1']?.value).toBe('Quote Q-2026-118')
      expect(sheets[1]?.cells['A1']?.value).toBe(
        'These terms apply to quote Q-2026-118 for Atelier Dupont'
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-008: A value containing ampersands or angle brackets is escaped, so the workbook stays well-formed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: The quote template, and a customer whose name XML would choke on
      await startServerWithSchema(fillApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()

      // WHEN: It is filled
      const { bytes } = await fillQuote(request, storage, QUOTE_TEMPLATE, {
        quote: { ...QUOTE, customer: 'Dupont & Fils <Paris>' },
        lines: LINES,
      })

      // THEN: Every part still parses, and the name reads back exactly
      for (const part of ['xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml']) {
        expect(isWellFormedXml(xlsxPart(bytes, part))).toBe(true)
      }
      expect(readXlsx(bytes)[0]?.cells['B2']?.value).toBe('Dupont & Fils <Paris>')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-009: A template together with sheets, columns or a row list as data is refused by validate, naming the props to remove',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: Three configs mixing the template mode with the from-data props,
      // and the template mode on its own (the control)
      const withSheets = await createTempConfigFile(
        xlsxConfig(["          sheets: [{ name: Lines, data: '{{steps.fetch.result}}' }]"]),
        'yaml'
      )
      const withRows = await createTempConfigFile(
        xlsxConfig(["          data: '{{steps.fetch.result}}'"]),
        'yaml'
      )
      const alone = await createTempConfigFile(
        xlsxConfig(["          data: { quote: '{{trigger.data}}' }"]),
        'yaml'
      )

      try {
        // WHEN: They are validated
        const refusedSheets = await captureCliCommand('validate', [withSheets])
        const refusedRows = await captureCliCommand('validate', [withRows])
        const accepted = await captureCliCommand('validate', [alone])

        // THEN: Each refusal names what to remove
        expect(refusedSheets.exitCode).not.toBe(0)
        expect(`${refusedSheets.stdout}\n${refusedSheets.stderr}`).toContain(
          'belong to writing a workbook from rows'
        )
        expect(refusedRows.exitCode).not.toBe(0)
        expect(`${refusedRows.stdout}\n${refusedRows.stderr}`).toContain('not a list of rows')

        // AND: The template mode alone validates
        expect(accepted.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(withSheets)
        await cleanupTempConfigFile(withRows)
        await cleanupTempConfigFile(alone)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-010: A template that is not a workbook fails the step naming the template, and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A Word document uploaded where the workbook template should be
      await startServerWithSchema(fillApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const templateKey = await uploadTemplate(
        request,
        buildDocx({ body: wParagraph('Quote {{quote.number}}') }),
        'quote-template.docx',
        DOCX_MIME
      )
      const filesBefore = (await storage.listFiles()).length

      // WHEN: The quote is filled
      const response = await request.post('/api/automations/fill-quote/webhook', {
        data: { templateKey, quote: QUOTE, lines: LINES },
      })

      // THEN: The step fails naming the template, and nothing is written
      const error = await expectFailedStep(request, response, 'fill')
      expect(error).toContain('is not an .xlsx workbook')
      expect(error).toContain(templateKey)
      expect(await storage.listFiles()).toHaveLength(filesBefore)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-011: A tag reads the fields a value itself holds, and leaves its cell empty for a name the value does not hold',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A site sheet with the builder alone in one cell, inside a
      // sentence in another, and once per lot in a repeated row
      await startServerWithSchema(fillApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const template = buildXlsx([
        {
          name: 'Site',
          rows: [
            [cell('Customer'), cell('{{quote.customer}}')],
            [cell('Builder'), cell('{{quote.constructor}}')],
            [cell('Built by [{{quote.constructor}}]')],
            [cell('{{#each lines}}{{this.label}}'), cell('[{{this.constructor}}]{{/each}}')],
          ],
        },
      ])

      // WHEN: It is filled for a site that names its builders, then for one that does not
      const lot = { label: 'Foundations' }
      const named = await fillQuote(request, storage, template, {
        quote: { ...QUOTE, constructor: 'Atelier Bois' },
        lines: [{ ...lot, constructor: 'Sogea' }],
      })
      const unnamed = await fillQuote(request, storage, template, { quote: QUOTE, lines: [lot] })

      // THEN: The fields the site holds are read, whatever their name (the control)
      const [filled] = readXlsx(named.bytes)
      expect(filled?.cells['B1']?.value).toBe('Atelier Dupont')
      expect(filled?.cells['B2']?.value).toBe('Atelier Bois')
      expect(filled?.cells['A3']?.value).toBe('Built by [Atelier Bois]')
      expect(filled?.cells['A4']?.value).toBe('Foundations')
      expect(filled?.cells['B4']?.value).toBe('[Sogea]')

      // AND: The builder the second site does not name leaves its place empty
      const [blank] = readXlsx(unnamed.bytes)
      expect(blank?.cells['B1']?.value).toBe('Atelier Dupont')
      expect(blank?.cells['B2']?.value ?? '').toBe('')
      expect(blank?.cells['A3']?.value).toBe('Built by []')
      expect(blank?.cells['A4']?.value).toBe('Foundations')
      expect(blank?.cells['B4']?.value).toBe('[]')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-REGRESSION: A developer fills a quote workbook with its line items and keeps its layout and its total formula',
    { tag: '@regression' },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: The quote automation on an install with no engine
      await startServerWithSchema(fillApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const { bytes } = await fillQuote(request, storage, QUOTE_TEMPLATE, {
        quote: { ...QUOTE, customer: 'Dupont & Fils <Paris>' },
        lines: LINES,
      })
      const [sheet] = readXlsx(bytes)

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-001: An XLSX template stored in a bucket is filled from data, and the cells without tags are left as they were', async () => {
        expect(sheet?.cells['A1']?.value).toBe('Quote Q-2026-118')
        expect(sheet?.cells['A2']?.value).toBe('Customer')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-002: A cell holding a single tag takes the type of its value, so a number stays a number and a date a date', async () => {
        expect(sheet?.cells['B3']?.value).toBe(excelSerial('2026-10-08'))
        expect(sheet?.cells['C5']?.type).toBe('n')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-003: A row opening each in its first cell and closing it in its last repeats once per item, in order, and the rows below move down', async () => {
        expect(sheet?.cells['A7']?.value).toBe('Training session')
        expect(sheet?.cells['A9']?.value).toBe('Thank you for your business')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-004: A formula below a repeated row is widened to cover every repeated row, and the workbook recalculates when it opens', async () => {
        expect(sheet?.cells['D8']?.formula).toBe('SUM(D5:D7)')
        expect(xlsxPart(bytes, 'xl/workbook.xml')).toContain('fullCalcOnLoad="1"')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-005: Filled and repeated cells keep the style of their template cell, and the workbook styles are unchanged', async () => {
        expect(sheet?.cells['D7']?.style).toBe(euro)
        expect(xlsxPart(bytes, 'xl/styles.xml')).toBe(XLSX_STYLES_XML)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-006: Merged cells, column widths and the formulas of the template are kept as they were', async () => {
        expect(sheet?.merges).toEqual(['A1:D1'])
        expect(sheet?.widths).toEqual([30, 10, 14, 14])
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-007: Tags on every worksheet are filled, and each sheet keeps its name and order', async () => {
        const twoSheets = buildXlsx([
          { name: 'Quote', rows: [[cell('Quote {{quote.number}}')]] },
          { name: 'Terms', rows: [[cell('Terms of {{quote.number}}')]] },
        ])
        const filled = readXlsx((await fillQuote(request, storage, twoSheets)).bytes)
        expect(filled.map((s) => s.name)).toEqual(['Quote', 'Terms'])
        expect(filled[1]?.cells['A1']?.value).toBe('Terms of Q-2026-118')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-008: A value containing ampersands or angle brackets is escaped, so the workbook stays well-formed', async () => {
        expect(isWellFormedXml(xlsxPart(bytes, 'xl/sharedStrings.xml'))).toBe(true)
        expect(sheet?.cells['B2']?.value).toBe('Dupont & Fils <Paris>')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-009: A template together with sheets, columns or a row list as data is refused by validate, naming the props to remove', async () => {
        const withSheets = await createTempConfigFile(
          xlsxConfig(["          sheets: [{ name: Lines, data: '{{steps.fetch.result}}' }]"]),
          'yaml'
        )
        try {
          const refused = await captureCliCommand('validate', [withSheets])
          expect(refused.exitCode).not.toBe(0)
          expect(`${refused.stdout}\n${refused.stderr}`).toContain(
            'belong to writing a workbook from rows'
          )
        } finally {
          await cleanupTempConfigFile(withSheets)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-010: A template that is not a workbook fails the step naming the template, and no file is written', async () => {
        const templateKey = await uploadTemplate(
          request,
          buildDocx({ body: wParagraph('Quote') }),
          'wrong.docx',
          DOCX_MIME
        )
        const response = await request.post('/api/automations/fill-quote/webhook', {
          data: { templateKey, quote: QUOTE, lines: LINES },
        })
        expect(await expectFailedStep(request, response, 'fill')).toContain(
          'is not an .xlsx workbook'
        )
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-XLSX-TEMPLATE-011: A tag reads the fields a value itself holds, and leaves its cell empty for a name the value does not hold', async () => {
        const template = buildXlsx([
          {
            name: 'Site',
            rows: [
              [cell('{{quote.customer}}'), cell('{{quote.constructor}}')],
              [cell('{{#each lines}}{{this.label}}'), cell('[{{this.constructor}}]{{/each}}')],
            ],
          },
        ])
        const lot = { label: 'Foundations' }
        const [named] = readXlsx(
          (
            await fillQuote(request, storage, template, {
              quote: { ...QUOTE, constructor: 'Atelier Bois' },
              lines: [{ ...lot, constructor: 'Sogea' }],
            })
          ).bytes
        )
        expect(named?.cells['B1']?.value).toBe('Atelier Bois')
        expect(named?.cells['B2']?.value).toBe('[Sogea]')
        const [unnamed] = readXlsx(
          (await fillQuote(request, storage, template, { quote: QUOTE, lines: [lot] })).bytes
        )
        expect(unnamed?.cells['A1']?.value).toBe('Atelier Dupont')
        expect(unnamed?.cells['B1']?.value ?? '').toBe('')
        expect(unnamed?.cells['B2']?.value).toBe('[]')
      })
    }
  )
})
