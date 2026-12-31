/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { RENDERER_OFF, makeTestPdf, readPdf } from '@/specs/fixtures/documents'
import {
  expectFailedStep,
  makeEncryptedPdf,
  pdfApp,
  runPdfStep,
  uploadToLibrary,
} from '@/specs/fixtures/pdf-tools'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the PDF split action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-PDF-SPLIT
 *
 * The input is a statement bundle whose every page carries its own line of
 * text, so each part is read back page by page: which pages it holds and in
 * which order, never only how many. Splitting runs inside the binary, so every
 * spec runs with the renderer off.
 */

/** A bundle of three clients' statements: two pages for Acme and Globex, one for Initech. */
const BUNDLE = ['Acme p1', 'Acme p2', 'Globex p1', 'Globex p2', 'Initech p1']

interface SplitPart {
  readonly key: string
  readonly filename: string
  readonly pages: number
}

/** Each part's page texts, read from storage, in the order the step returned them. */
const partTexts = async (
  storage: { getFile: (key: string) => Promise<{ content: Buffer }> },
  files: readonly SplitPart[]
): Promise<readonly (readonly string[])[]> =>
  Promise.all(
    files.map(async (f) => (await readPdf((await storage.getFile(f.key)).content)).pageTexts)
  )

const split = (props: Readonly<Record<string, unknown>>) => ({
  name: 'split',
  operator: 'split',
  props: {
    file: { key: '{{trigger.data.bundle}}', bucket: 'library' },
    output: { filename: 'statement-{n}.pdf' },
    ...props,
  },
})

test.describe('US-AUTOMATIONS-ACTIONS-PDF-SPLIT: PDF Split Action', () => {
  test(
    'APP-AUTOMATION-ACTION-PDF-SPLIT-001: ranges writes one file per range each holding that range pages in order and the result lists every part with its page count',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A statement bundle and a split that cuts it per client
      await startServerWithSchema(
        pdfApp({ 'split-statements': split({ ranges: ['1-2', '3-4', '5'] }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const bundle = await uploadToLibrary(request, 'bundle.pdf', makeTestPdf(BUNDLE))

      // WHEN: The bundle is split
      const output = await runPdfStep(request, 'split-statements', { bundle })

      // THEN: Three parts, one per client, each with its own pages in order
      const files = output.files as readonly SplitPart[]
      expect(output.count).toBe(3)
      expect(files.map((f) => f.pages)).toEqual([2, 2, 1])
      expect(await partTexts(storage, files)).toEqual([
        ['Acme p1', 'Acme p2'],
        ['Globex p1', 'Globex p2'],
        ['Initech p1'],
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-SPLIT-002: every writes one file per that many pages the last file holding what is left',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A five-page bundle cut every two pages
      await startServerWithSchema(pdfApp({ 'split-pairs': split({ every: 2 }) }), {
        env: RENDERER_OFF,
      })
      await createAuthenticatedAdmin()
      const bundle = await uploadToLibrary(request, 'bundle.pdf', makeTestPdf(BUNDLE))

      // WHEN: The bundle is split
      const output = await runPdfStep(request, 'split-pairs', { bundle })

      // THEN: Two full parts and a last one holding the fifth page
      expect(await partTexts(storage, output.files as readonly SplitPart[])).toEqual([
        ['Acme p1', 'Acme p2'],
        ['Globex p1', 'Globex p2'],
        ['Initech p1'],
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-SPLIT-003: With neither ranges nor every each page becomes its own file numbered by n in the filename',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A three-page scan split with no cutting rule, into temporary files
      await startServerWithSchema(
        pdfApp({
          'split-pages': split({ output: { filename: 'scan-page-{n}.pdf' } }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const scan = ['Scan p1', 'Scan p2', 'Scan p3']
      const bundle = await uploadToLibrary(request, 'scan.pdf', makeTestPdf(scan))

      // WHEN: The scan is split
      const output = await runPdfStep(request, 'split-pages', { bundle })

      // THEN: One single-page file per page, named by its part number, in no bucket
      const files = output.files as readonly (SplitPart & { bucket?: string })[]
      expect(files.map((f) => f.filename)).toEqual([
        'scan-page-1.pdf',
        'scan-page-2.pdf',
        'scan-page-3.pdf',
      ])
      expect(files.every((f) => f.bucket === undefined)).toBe(true)
      expect(await partTexts(storage, files)).toEqual([['Scan p1'], ['Scan p2'], ['Scan p3']])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-SPLIT-004: A filename without n gets the part number before its extension so no part overwrites another',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A split whose output names one fixed file, at one fixed key
      await startServerWithSchema(
        pdfApp({
          'split-fixed': split({
            every: 2,
            output: {
              filename: 'statement.pdf',
              key: 'statements/statement.pdf',
            },
          }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const bundle = await uploadToLibrary(request, 'bundle.pdf', makeTestPdf(BUNDLE))

      // WHEN: The bundle is split
      const output = await runPdfStep(request, 'split-fixed', { bundle })

      // THEN: Each part got its number before the extension, and all three are stored
      const files = output.files as readonly SplitPart[]
      expect(files.map((f) => f.filename)).toEqual([
        'statement-1.pdf',
        'statement-2.pdf',
        'statement-3.pdf',
      ])
      // A temporary output's key sits under `tmp/automations/` (DEC-355)
      expect(files.map((f) => f.key.replace(/^tmp\/automations\//, ''))).toEqual([
        'statements/statement-1.pdf',
        'statements/statement-2.pdf',
        'statements/statement-3.pdf',
      ])
      expect((await partTexts(storage, files)).map((part) => part[0])).toEqual([
        'Acme p1',
        'Globex p1',
        'Initech p1',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-SPLIT-005: A range beyond the end of the file fails the step naming the range and the page count and no part is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A split asking for pages 6 to 7 of a five-page bundle
      await startServerWithSchema(
        pdfApp({ 'split-statements': split({ ranges: ['1-4', '6-7'] }) }),
        {
          env: RENDERER_OFF,
        }
      )
      await createAuthenticatedAdmin()
      const bundle = await uploadToLibrary(request, 'bundle.pdf', makeTestPdf(BUNDLE))

      // WHEN: It runs
      const response = await request.post('/api/automations/split-statements/webhook', {
        data: { bundle },
      })

      // THEN: The step fails naming the range and the real page count, and only
      // the uploaded bundle is stored — not even the valid first part
      const error = await expectFailedStep(request, response, 'split')
      expect(error).toContain('6-7')
      expect(error).toMatch(/\b5\b/)
      expect(await storage.listFiles()).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-SPLIT-006: An encrypted PDF fails the step saying it is encrypted and no part is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A password-protected bundle
      await startServerWithSchema(pdfApp({ 'split-pages': split({}) }), { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const bundle = await uploadToLibrary(
        request,
        'protected.pdf',
        await makeEncryptedPdf(['Payroll p1', 'Payroll p2'])
      )

      // WHEN: It is split
      const response = await request.post('/api/automations/split-pages/webhook', {
        data: { bundle },
      })

      // THEN: The step fails saying the file is encrypted, and writes nothing
      const error = await expectFailedStep(request, response, 'split')
      expect(error).toMatch(/encrypt|password/i)
      expect(await storage.listFiles()).toHaveLength(1)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-PDF-SPLIT-REGRESSION: A developer splits a monthly statement bundle into one statement per client',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      test.setTimeout(120_000)
      await startServerWithSchema(
        pdfApp({
          'by-client': split({ ranges: ['1-2', '3-4', '5'] }),
          'by-pair': split({ every: 2 }),
          'by-page': split({ output: { filename: 'page-{n}.pdf' } }),
          'fixed-name': split({
            every: 2,
            output: { filename: 'statement.pdf' },
          }),
          'too-far': split({ ranges: ['6-7'] }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const bundle = await uploadToLibrary(request, 'bundle.pdf', makeTestPdf(BUNDLE))
      const parts = async (automation: string) =>
        (await runPdfStep(request, automation, { bundle })).files as readonly SplitPart[]

      await test.step('APP-AUTOMATION-ACTION-PDF-SPLIT-001: ranges writes one file per range each holding that range pages in order and the result lists every part with its page count', async () => {
        const files = await parts('by-client')
        expect(files.map((f) => f.pages)).toEqual([2, 2, 1])
        expect((await partTexts(storage, files))[1]).toEqual(['Globex p1', 'Globex p2'])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-SPLIT-002: every writes one file per that many pages the last file holding what is left', async () => {
        expect((await parts('by-pair')).map((f) => f.pages)).toEqual([2, 2, 1])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-SPLIT-003: With neither ranges nor every each page becomes its own file numbered by n in the filename', async () => {
        expect((await parts('by-page')).map((f) => f.filename)).toEqual([
          'page-1.pdf',
          'page-2.pdf',
          'page-3.pdf',
          'page-4.pdf',
          'page-5.pdf',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-SPLIT-004: A filename without n gets the part number before its extension so no part overwrites another', async () => {
        expect((await parts('fixed-name')).map((f) => f.filename)).toEqual([
          'statement-1.pdf',
          'statement-2.pdf',
          'statement-3.pdf',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-SPLIT-005: A range beyond the end of the file fails the step naming the range and the page count and no part is written', async () => {
        const response = await request.post('/api/automations/too-far/webhook', {
          data: { bundle },
        })
        expect(await expectFailedStep(request, response, 'split')).toContain('6-7')
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-SPLIT-006: An encrypted PDF fails the step saying it is encrypted and no part is written', async () => {
        const locked = await uploadToLibrary(
          request,
          'protected.pdf',
          await makeEncryptedPdf(['Payroll p1'])
        )
        const response = await request.post('/api/automations/by-page/webhook', {
          data: { bundle: locked },
        })
        expect(await expectFailedStep(request, response, 'split')).toMatch(/encrypt|password/i)
      })
    }
  )
})
