/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { RENDERER_OFF, makeTestPdf } from '@/specs/fixtures/documents'
import {
  expectFailedStep,
  makePdf,
  pageTextsOf,
  pdfApp,
  readPdfDetails,
  runPdfStep,
  uploadToLibrary,
} from '@/specs/fixtures/pdf-tools'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the PDF pages action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-PDF-PAGES
 *
 * The input is a scanned contract whose every page carries its own line of
 * text, so the result is read back page by page — which pages remain, in
 * which order, at which rotation. Page operations run inside the binary, so
 * every spec runs with the renderer off.
 */

/** A scanned contract: a blank page slipped in at 2, the annex scanned first. */
const SCAN = ['Annex A', 'Blank', 'Contract p1', 'Contract p2']

const pages = (props: Readonly<Record<string, unknown>>) => ({
  name: 'pages',
  operator: 'pages',
  props: {
    file: { key: '{{trigger.data.scan}}', bucket: 'library' },
    output: { filename: 'contract.pdf' },
    ...props,
  },
})

test.describe('US-AUTOMATIONS-ACTIONS-PDF-PAGES: PDF Pages Action', () => {
  test(
    'APP-AUTOMATION-ACTION-PDF-PAGES-001: delete removes the listed pages and keeps the others in order',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A scan with a blank second page, and a step deleting it
      await startServerWithSchema(
        pdfApp({ 'drop-blank': pages({ operation: 'delete', pages: '2' }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const scan = await uploadToLibrary(request, 'scan.pdf', makeTestPdf(SCAN))

      // WHEN: The blank page is deleted
      const output = await runPdfStep(request, 'drop-blank', { scan })

      // THEN: The three other pages remain, in their order, and the result says three
      expect(output.pages).toBe(3)
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      expect(pageTextsOf(details)).toEqual(['Annex A', 'Contract p1', 'Contract p2'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-PAGES-002: extract keeps only the listed pages in the order listed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A step keeping the contract's second page, then its first
      await startServerWithSchema(
        pdfApp({ 'extract-contract': pages({ operation: 'extract', pages: '4,3' }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const scan = await uploadToLibrary(request, 'scan.pdf', makeTestPdf(SCAN))

      // WHEN: The pages are extracted
      const output = await runPdfStep(request, 'extract-contract', { scan })

      // THEN: Exactly those two pages, in the order listed
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      expect(pageTextsOf(details)).toEqual(['Contract p2', 'Contract p1'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-PAGES-003: reorder puts every page in the order listed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A step putting the contract first and the annex last
      await startServerWithSchema(
        pdfApp({ 'annex-last': pages({ operation: 'reorder', pages: '3-4,2,1' }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const scan = await uploadToLibrary(request, 'scan.pdf', makeTestPdf(SCAN))

      // WHEN: The pages are reordered
      const output = await runPdfStep(request, 'annex-last', { scan })

      // THEN: All four pages, in the new order
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      expect(pageTextsOf(details)).toEqual(['Contract p1', 'Contract p2', 'Blank', 'Annex A'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-PAGES-004: A reorder that leaves a page out fails the step naming the missing page and one that repeats a page names the repeated one',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: One reorder forgetting page 2, another naming page 3 twice
      await startServerWithSchema(
        pdfApp({
          'forgets-a-page': pages({ operation: 'reorder', pages: '3-4,1' }),
          'repeats-a-page': pages({ operation: 'reorder', pages: '3,3-4,2,1' }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const scan = await uploadToLibrary(request, 'scan.pdf', makeTestPdf(SCAN))

      // WHEN: The first runs
      const missing = await request.post('/api/automations/forgets-a-page/webhook', {
        data: { scan },
      })

      // THEN: It fails naming page 2 as missing
      const missingError = await expectFailedStep(request, missing, 'pages')
      expect(missingError).toMatch(/missing|leaves out|not listed|omit/i)
      expect(missingError).toMatch(/\bpages? 2\b/i)

      // WHEN: The second runs
      const repeated = await request.post('/api/automations/repeats-a-page/webhook', {
        data: { scan },
      })

      // THEN: It fails naming page 3 as repeated, and neither wrote a file
      const repeatedError = await expectFailedStep(request, repeated, 'pages')
      expect(repeatedError).toMatch(/repeat|twice|more than once|duplicate/i)
      // The echoed order '3,3-4,2,1' holds a 3 either way: the page is named as a page
      expect(repeatedError).toMatch(/\bpages? 3\b/i)
      expect(await storage.listFiles()).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-PAGES-005: rotate turns only the listed pages by the angle and the rotation reads back from the file',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: The annex was scanned sideways; a step turns page 1 by 90 degrees
      await startServerWithSchema(
        pdfApp({ 'turn-annex': pages({ operation: 'rotate', angle: 90, pages: '1' }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const scan = await uploadToLibrary(request, 'scan.pdf', makeTestPdf(SCAN))

      // WHEN: It runs
      const output = await runPdfStep(request, 'turn-annex', { scan })

      // THEN: Page 1 now shows at 90 degrees clockwise and the rest are untouched
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      expect(details.rotations).toEqual([90, 0, 0, 0])
      expect(pageTextsOf(details)).toEqual(SCAN)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-PAGES-006: rotate adds to a page current rotation so a page at 90 degrees turned by 270 ends upright',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A two-page file whose first page already shows at 90 degrees,
      // and a step turning every page by 270
      await startServerWithSchema(
        pdfApp({ 'turn-all': pages({ operation: 'rotate', angle: 270 }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const scan = await uploadToLibrary(
        request,
        'turned.pdf',
        await makePdf([{ text: 'Sideways', rotation: 90 }, { text: 'Upright' }])
      )

      // WHEN: It runs
      const output = await runPdfStep(request, 'turn-all', { scan })

      // THEN: The sideways page ends upright and the upright one ends at 270
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      expect(details.rotations).toEqual([0, 270])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-PAGES-007: A range beyond the end of the file fails the step naming the range and the page count',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A step extracting pages 6 to 8 of a four-page scan
      await startServerWithSchema(
        pdfApp({ 'extract-contract': pages({ operation: 'extract', pages: '6-8' }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const scan = await uploadToLibrary(request, 'scan.pdf', makeTestPdf(SCAN))

      // WHEN: It runs
      const response = await request.post('/api/automations/extract-contract/webhook', {
        data: { scan },
      })

      // THEN: The step fails naming the range and the real page count, and writes nothing
      const error = await expectFailedStep(request, response, 'pages')
      expect(error).toContain('6-8')
      expect(error).toMatch(/\b4\b/)
      expect(await storage.listFiles()).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-PAGES-008: A delete of every page fails the step instead of writing an empty PDF',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A step deleting pages 1 to the end
      await startServerWithSchema(
        pdfApp({ 'delete-all': pages({ operation: 'delete', pages: '1-' }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const scan = await uploadToLibrary(request, 'scan.pdf', makeTestPdf(SCAN))

      // WHEN: It runs
      const response = await request.post('/api/automations/delete-all/webhook', {
        data: { scan },
      })

      // THEN: The step fails saying at least one page must stay, and writes nothing
      const error = await expectFailedStep(request, response, 'pages')
      expect(error).toMatch(
        /every page|all pages|at least one page|no pages? (would )?(be )?left|empty/i
      )
      expect(await storage.listFiles()).toHaveLength(1)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-PDF-PAGES-REGRESSION: A developer tidies a scanned contract by dropping the blank page turning the sideways one and putting the annex last',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      test.setTimeout(120_000)
      await startServerWithSchema(
        pdfApp({
          'drop-blank': pages({ operation: 'delete', pages: '2' }),
          'extract-contract': pages({ operation: 'extract', pages: '{{trigger.data.pages}}' }),
          reorder: pages({ operation: 'reorder', pages: '{{trigger.data.pages}}' }),
          'turn-annex': pages({ operation: 'rotate', angle: 90, pages: '1' }),
          'turn-all': pages({ operation: 'rotate', angle: 270 }),
          'delete-all': pages({ operation: 'delete', pages: '1-' }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const scan = await uploadToLibrary(request, 'scan.pdf', makeTestPdf(SCAN))
      const result = async (automation: string, data: Readonly<Record<string, unknown>>) =>
        readPdfDetails(
          (await storage.getFile(String((await runPdfStep(request, automation, data)).key))).content
        )
      const failure = async (automation: string, data: Readonly<Record<string, unknown>>) =>
        expectFailedStep(
          request,
          await request.post(`/api/automations/${automation}/webhook`, { data }),
          'pages'
        )

      await test.step('APP-AUTOMATION-ACTION-PDF-PAGES-001: delete removes the listed pages and keeps the others in order', async () => {
        expect(pageTextsOf(await result('drop-blank', { scan }))).toEqual([
          'Annex A',
          'Contract p1',
          'Contract p2',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-PAGES-002: extract keeps only the listed pages in the order listed', async () => {
        expect(pageTextsOf(await result('extract-contract', { scan, pages: '4,3' }))).toEqual([
          'Contract p2',
          'Contract p1',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-PAGES-003: reorder puts every page in the order listed', async () => {
        expect(pageTextsOf(await result('reorder', { scan, pages: '3-4,2,1' }))).toEqual([
          'Contract p1',
          'Contract p2',
          'Blank',
          'Annex A',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-PAGES-004: A reorder that leaves a page out fails the step naming the missing page and one that repeats a page names the repeated one', async () => {
        expect(await failure('reorder', { scan, pages: '3-4,1' })).toMatch(/\bpages? 2\b/i)
        expect(await failure('reorder', { scan, pages: '3,3-4,2,1' })).toMatch(/\bpages? 3\b/i)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-PAGES-005: rotate turns only the listed pages by the angle and the rotation reads back from the file', async () => {
        expect((await result('turn-annex', { scan })).rotations).toEqual([90, 0, 0, 0])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-PAGES-006: rotate adds to a page current rotation so a page at 90 degrees turned by 270 ends upright', async () => {
        const turned = await uploadToLibrary(
          request,
          'turned.pdf',
          await makePdf([{ text: 'Sideways', rotation: 90 }, { text: 'Upright' }])
        )
        expect((await result('turn-all', { scan: turned })).rotations).toEqual([0, 270])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-PAGES-007: A range beyond the end of the file fails the step naming the range and the page count', async () => {
        expect(await failure('extract-contract', { scan, pages: '6-8' })).toContain('6-8')
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-PAGES-008: A delete of every page fails the step instead of writing an empty PDF', async () => {
        await failure('delete-all', { scan })
      })
    }
  )
})
