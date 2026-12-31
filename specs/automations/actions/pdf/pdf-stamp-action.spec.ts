/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { RENDERER_OFF, makeTestPdf } from '@/specs/fixtures/documents'
import { makeTestPng } from '@/specs/fixtures/image'
import {
  A4,
  expectFailedStep,
  pdfApp,
  readPdfDetails,
  runPdfStep,
  uploadToLibrary,
  type PdfDetails,
} from '@/specs/fixtures/pdf-tools'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the PDF stamp action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-PDF-STAMP
 *
 * Positions are asserted where pdf.js reads them back — a text run's baseline
 * origin and length, an image's drawn box — in PDF space (from the bottom-left
 * corner), against what the author wrote in points from the TOP-left corner.
 * Runs inside the binary, with the renderer off.
 */

/** A three-page contract. */
const CONTRACT = ['Contract p1', 'Contract p2', 'Contract p3']

const stamp = (props: Readonly<Record<string, unknown>>) => ({
  name: 'stamp',
  operator: 'stamp',
  props: {
    file: { key: '{{trigger.data.contract}}', bucket: 'library' },
    output: { filename: 'contract-stamped.pdf' },
    ...props,
  },
})

/** The text runs on each page other than the contract's own line. */
const marksOf = (details: PdfDetails) =>
  details.texts.map((page) => page.filter((item) => !item.str.startsWith('Contract')))

test.describe('US-AUTOMATIONS-ACTIONS-PDF-STAMP: PDF Stamp Action', () => {
  test(
    'APP-AUTOMATION-ACTION-PDF-STAMP-001: A text stamp carrying a value from the run is drawn solid and upright at the bottom-right corner margin points from the edges',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A stamp printing the date the contract was received
      await startServerWithSchema(
        pdfApp({ 'date-stamp': stamp({ text: 'Received {{trigger.data.receivedOn}}' }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const contract = await uploadToLibrary(request, 'contract.pdf', makeTestPdf(CONTRACT))

      // WHEN: The contract received on 7 October is stamped
      const output = await runPdfStep(request, 'date-stamp', {
        contract,
        receivedOn: '2026-10-07',
      })

      // THEN: Every page carries the dated text, 12-point and upright, its right
      // end and its foot 36 points from the bottom-right corner, drawn solid
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      for (const [mark] of marksOf(details)) {
        expect(mark?.str).toBe('Received 2026-10-07')
        expect(mark?.angle).toBe(0)
        expect(mark?.fontSize).toBe(12)
        expect(Math.abs((mark?.x ?? 0) + (mark?.width ?? 0) - (A4.width - 36))).toBeLessThan(2)
        expect(mark?.y).toBeGreaterThanOrEqual(36)
        expect(mark?.y).toBeLessThanOrEqual(36 + 12)
      }
      expect(details.opacities.flat().every((ca) => ca === 1)).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-STAMP-002: at places the stamp top-left corner at the given points from the page top-left corner',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A 'PAID' stamp placed 360 points from the left and 100 from the top
      await startServerWithSchema(
        pdfApp({ 'paid-stamp': stamp({ text: 'PAID', at: { x: 360, y: 100 }, fontSize: 24 }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const contract = await uploadToLibrary(request, 'invoice.pdf', makeTestPdf(CONTRACT))

      // WHEN: It runs
      const output = await runPdfStep(request, 'paid-stamp', { contract })

      // THEN: The text starts at x 360 and hangs below the line 100 points from
      // the top, its baseline within one font size of it
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      for (const [mark] of marksOf(details)) {
        expect(mark?.str).toBe('PAID')
        expect(Math.abs((mark?.x ?? 0) - 360)).toBeLessThan(1)
        expect(mark?.y).toBeLessThan(A4.height - 100)
        expect(mark?.y).toBeGreaterThan(A4.height - 100 - 24)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-STAMP-003: An image stamp places a signature picture on the listed page only at the given width',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A signature picture in the library, stamped 160 points wide on
      // the signature page, its top-left corner at (360, 640) from the top-left
      await startServerWithSchema(
        pdfApp({
          'sign-contract': stamp({
            image: { key: '{{trigger.data.signature}}', bucket: 'library' },
            at: { x: 360, y: 640 },
            width: 160,
            pages: '3',
          }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const contract = await uploadToLibrary(request, 'contract.pdf', makeTestPdf(CONTRACT))
      const signature = await uploadToLibrary(
        request,
        'signature.png',
        makeTestPng(400, 200),
        'image/png'
      )

      // WHEN: The contract is signed
      const output = await runPdfStep(request, 'sign-contract', { contract, signature })

      // THEN: Only page 3 draws the picture, 160 by 80 points, at the given spot
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      expect(details.images.map((images) => images.length)).toEqual([0, 0, 1])
      const [placed] = details.images[2] ?? []
      expect(placed?.width).toBeCloseTo(160, 0)
      expect(placed?.height).toBeCloseTo(80, 0)
      expect(placed?.x).toBeCloseTo(360, 0)
      expect((placed?.y ?? 0) + (placed?.height ?? 0)).toBeCloseTo(A4.height - 640, 0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-STAMP-004: pageNumbers with the format n/total prints each page number at the bottom centre by default',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A stamp numbering every page as '{n}/{total}'
      await startServerWithSchema(
        pdfApp({ 'number-pages': stamp({ pageNumbers: { format: '{n}/{total}' } }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const contract = await uploadToLibrary(request, 'contract.pdf', makeTestPdf(CONTRACT))

      // WHEN: The pages are numbered
      const output = await runPdfStep(request, 'number-pages', { contract })

      // THEN: Pages read 1/3, 2/3, 3/3, each centred near the bottom edge
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      const numbers = marksOf(details).map(([mark]) => mark)
      expect(numbers.map((mark) => mark?.str)).toEqual(['1/3', '2/3', '3/3'])
      for (const mark of numbers) {
        expect(Math.abs((mark?.x ?? 0) + (mark?.width ?? 0) / 2 - A4.width / 2)).toBeLessThan(2)
        expect(mark?.y).toBeLessThanOrEqual(36 + 12)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-STAMP-005: pageNumbers with pages and startAt leaves the cover blank and numbers the following pages from startAt',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A contract with a cover, numbered from the second page on, from 1
      await startServerWithSchema(
        pdfApp({
          'number-body': stamp({
            pageNumbers: { format: 'Page {n} of {total}', startAt: 1 },
            pages: '2-',
          }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const contract = await uploadToLibrary(request, 'contract.pdf', makeTestPdf(CONTRACT))

      // WHEN: The pages are numbered
      const output = await runPdfStep(request, 'number-body', { contract })

      // THEN: The cover carries no number; the body reads Page 1 of 2, Page 2 of 2
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      expect(marksOf(details).map((page) => page.map((mark) => mark.str).join(' '))).toEqual([
        '',
        'Page 1 of 2',
        'Page 2 of 2',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-STAMP-006: An n placeholder written in a text stamp prints as written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A text stamp whose words happen to contain '{n}'
      await startServerWithSchema(
        pdfApp({ 'ref-stamp': stamp({ text: 'Form {n} — keep a copy' }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const contract = await uploadToLibrary(request, 'contract.pdf', makeTestPdf(CONTRACT))

      // WHEN: It runs
      const output = await runPdfStep(request, 'ref-stamp', { contract })

      // THEN: Every page prints the text as written, not a page number
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      expect(marksOf(details).map(([mark]) => mark?.str)).toEqual([
        'Form {n} — keep a copy',
        'Form {n} — keep a copy',
        'Form {n} — keep a copy',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-STAMP-007: A range beyond the end of the file fails the step naming the range and the page count',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A stamp on page 5 of a three-page contract
      await startServerWithSchema(pdfApp({ 'paid-stamp': stamp({ text: 'PAID', pages: '5' }) }), {
        env: RENDERER_OFF,
      })
      await createAuthenticatedAdmin()
      const contract = await uploadToLibrary(request, 'contract.pdf', makeTestPdf(CONTRACT))

      // WHEN: It runs
      const response = await request.post('/api/automations/paid-stamp/webhook', {
        data: { contract },
      })

      // THEN: The step fails naming the range and the real page count, and writes nothing
      const error = await expectFailedStep(request, response, 'stamp')
      expect(error).toMatch(/\b5\b/)
      expect(error).toMatch(/\b3\b/)
      expect(await storage.listFiles()).toHaveLength(1)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-PDF-STAMP-REGRESSION: A developer finalises a contract with a received date a signature picture and page numbers',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      test.setTimeout(120_000)
      await startServerWithSchema(
        pdfApp({
          'date-stamp': stamp({ text: 'Received {{trigger.data.receivedOn}}' }),
          'paid-stamp': stamp({ text: 'PAID', at: { x: 360, y: 100 }, fontSize: 24 }),
          'sign-contract': stamp({
            image: { key: '{{trigger.data.signature}}', bucket: 'library' },
            at: { x: 360, y: 640 },
            width: 160,
            pages: '3',
          }),
          'number-pages': stamp({ pageNumbers: { format: '{n}/{total}' } }),
          'number-body': stamp({
            pageNumbers: { format: 'Page {n} of {total}', startAt: 1 },
            pages: '2-',
          }),
          'ref-stamp': stamp({ text: 'Form {n} — keep a copy' }),
          'stamp-too-far': stamp({ text: 'PAID', pages: '5' }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const contract = await uploadToLibrary(request, 'contract.pdf', makeTestPdf(CONTRACT))
      const stamped = async (automation: string, data: Readonly<Record<string, unknown>> = {}) =>
        readPdfDetails(
          (
            await storage.getFile(
              String((await runPdfStep(request, automation, { contract, ...data })).key)
            )
          ).content
        )

      await test.step('APP-AUTOMATION-ACTION-PDF-STAMP-001: A text stamp carrying a value from the run is drawn solid and upright at the bottom-right corner margin points from the edges', async () => {
        const [mark] = marksOf(await stamped('date-stamp', { receivedOn: '2026-10-07' }))[0] ?? []
        expect(mark?.str).toBe('Received 2026-10-07')
        expect(Math.abs((mark?.x ?? 0) + (mark?.width ?? 0) - (A4.width - 36))).toBeLessThan(2)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-STAMP-002: at places the stamp top-left corner at the given points from the page top-left corner', async () => {
        const [mark] = marksOf(await stamped('paid-stamp'))[0] ?? []
        expect(Math.abs((mark?.x ?? 0) - 360)).toBeLessThan(1)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-STAMP-003: An image stamp places a signature picture on the listed page only at the given width', async () => {
        const signature = await uploadToLibrary(
          request,
          'signature.png',
          makeTestPng(400, 200),
          'image/png'
        )
        const details = await stamped('sign-contract', { signature })
        expect(details.images.map((images) => images.length)).toEqual([0, 0, 1])
        expect(details.images[2]?.[0]?.width).toBeCloseTo(160, 0)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-STAMP-004: pageNumbers with the format n/total prints each page number at the bottom centre by default', async () => {
        expect(marksOf(await stamped('number-pages')).map(([mark]) => mark?.str)).toEqual([
          '1/3',
          '2/3',
          '3/3',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-STAMP-005: pageNumbers with pages and startAt leaves the cover blank and numbers the following pages from startAt', async () => {
        expect(
          marksOf(await stamped('number-body')).map((page) => page.map((m) => m.str).join(' '))
        ).toEqual(['', 'Page 1 of 2', 'Page 2 of 2'])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-STAMP-006: An n placeholder written in a text stamp prints as written', async () => {
        expect(marksOf(await stamped('ref-stamp'))[0]?.[0]?.str).toBe('Form {n} — keep a copy')
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-STAMP-007: A range beyond the end of the file fails the step naming the range and the page count', async () => {
        const response = await request.post('/api/automations/stamp-too-far/webhook', {
          data: { contract },
        })
        expect(await expectFailedStep(request, response, 'stamp')).toMatch(/\b3\b/)
      })
    }
  )
})
