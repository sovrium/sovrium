/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { RENDERER_OFF, makeTestPdf } from '@/specs/fixtures/documents'
import { makeTestPng } from '@/specs/fixtures/image'
import {
  A4,
  expectFailedStep,
  pdfApp,
  readPdfDetails,
  runPdfStep,
  textCentre,
  uploadToLibrary,
  type PdfDetails,
  type PlacedText,
} from '@/specs/fixtures/pdf-tools'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the PDF watermark action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-PDF-WATERMARK
 *
 * The result is read back with pdf.js: the watermark's text, angle, size and
 * centre on each page; the images each page draws and where; and the fill
 * opacity the page declares. Every page keeps its own text, so a watermark
 * that replaced the content instead of drawing over it is caught. Runs inside
 * the binary, with the renderer off.
 */

/** A three-page quote. */
const QUOTE = ['Quote p1', 'Quote p2', 'Quote p3']

const watermark = (props: Readonly<Record<string, unknown>>) => ({
  name: 'watermark',
  operator: 'watermark',
  props: {
    file: { key: '{{trigger.data.quote}}', bucket: 'library' },
    output: { filename: 'quote-draft.pdf' },
    ...props,
  },
})

/** The run of `text` on each page (undefined where the page has none). */
const runsOf = (details: PdfDetails, text: string): readonly (PlacedText | undefined)[] =>
  details.texts.map((page) => page.find((item) => item.str === text))

/** Each page's own text, without the watermark. */
const contentOf = (details: PdfDetails): readonly string[] =>
  details.texts.map((page) =>
    page
      .filter((item) => item.str.startsWith('Quote'))
      .map((item) => item.str)
      .join(' ')
  )

/**
 * `pdfApp` plus `mark-from-code`: a configured `merge` stages the quote as a
 * file of the run, then a code step watermarks it through
 * `context.actions.pdf.watermark` with the `opacity` its webhook body names (a
 * whole reference keeps the number the caller sent). A file the code names must
 * be one the run produced, hence `{ step: 'staged' }`.
 */
const withCodeWatermark = (app: ReturnType<typeof pdfApp>): ReturnType<typeof pdfApp> => ({
  ...app,
  automations: [
    ...(app.automations ?? []),
    {
      name: 'mark-from-code',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'staged',
          type: 'pdf',
          operator: 'merge',
          props: {
            inputs: [{ key: '{{trigger.data.quote}}', bucket: 'library' }],
            output: { filename: 'quote.pdf' },
          },
        },
        {
          name: 'markFromCode',
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: "async function execute(context: CodeContext) { const marked = await context.actions.pdf.watermark({ file: { step: 'staged' }, text: 'DRAFT', opacity: context.inputData.opacity, output: { filename: 'quote-draft.pdf' } }); return { key: marked.key } }",
            inputData: { opacity: '{{trigger.data.opacity}}' },
          },
        },
        respondWithStepOutput('{{steps.markFromCode}}'),
      ],
    },
  ],
})

test.describe('US-AUTOMATIONS-ACTIONS-PDF-WATERMARK: PDF Watermark Action', () => {
  test(
    'APP-AUTOMATION-ACTION-PDF-WATERMARK-001: A text watermark is drawn on every page centred at 45 degrees and 30 percent opacity by default and the page text stays',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A quote and a watermark naming only its text
      await startServerWithSchema(
        pdfApp({ 'mark-draft': watermark({ text: 'DRAFT {{trigger.data.client}}' }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const quote = await uploadToLibrary(request, 'quote.pdf', makeTestPdf(QUOTE))

      // WHEN: The quote is watermarked for Acme
      const output = await runPdfStep(request, 'mark-draft', { quote, client: 'Acme' })

      // THEN: Every page carries 'DRAFT Acme' at 45 degrees, centred on the page,
      // drawn at 30 percent opacity, and still shows its own text
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      expect(details.pageCount).toBe(3)
      for (const run of runsOf(details, 'DRAFT Acme')) {
        expect(run?.angle).toBe(45)
        const centre = textCentre(run as PlacedText)
        expect(Math.abs(centre.x - A4.width / 2)).toBeLessThan(20)
        expect(Math.abs(centre.y - A4.height / 2)).toBeLessThan(20)
      }
      expect(details.opacities.every((page) => page.includes(0.3))).toBe(true)
      expect(contentOf(details)).toEqual(QUOTE)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-WATERMARK-002: opacity angle and fontSize change how the text is drawn',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A faint, horizontal, large COPY watermark
      await startServerWithSchema(
        pdfApp({
          'mark-copy': watermark({ text: 'COPY', opacity: 0.15, angle: 0, fontSize: 96 }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const quote = await uploadToLibrary(request, 'quote.pdf', makeTestPdf(QUOTE))

      // WHEN: It runs
      const output = await runPdfStep(request, 'mark-copy', { quote })

      // THEN: The text is horizontal, 96 points tall and drawn at 15 percent opacity
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      for (const run of runsOf(details, 'COPY')) {
        expect(run?.angle).toBe(0)
        expect(run?.fontSize).toBe(96)
      }
      expect(details.opacities.every((page) => page.includes(0.15))).toBe(true)
      expect(details.opacities.some((page) => page.includes(0.3))).toBe(false)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-WATERMARK-003: An image watermark read from a file reference is drawn on every page half the page wide by default and the page text stays',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: The company logo in the library, and a watermark using it
      await startServerWithSchema(
        pdfApp({
          'brand-proposal': watermark({
            image: { key: '{{trigger.data.logo}}', bucket: 'library' },
          }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const quote = await uploadToLibrary(request, 'proposal.pdf', makeTestPdf(QUOTE))
      const logo = await uploadToLibrary(request, 'logo.png', makeTestPng(400, 200), 'image/png')

      // WHEN: The proposal is branded
      const output = await runPdfStep(request, 'brand-proposal', { quote, logo })

      // THEN: Each page draws the logo once, half the page wide, proportions
      // kept, centred, translucent, over its own text
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      for (const images of details.images) {
        expect(images).toHaveLength(1)
        const [placed] = images
        expect(placed?.width).toBeCloseTo(A4.width / 2, 0)
        expect(placed?.height).toBeCloseTo(A4.width / 4, 0)
        expect(Math.abs((placed?.x ?? 0) + (placed?.width ?? 0) / 2 - A4.width / 2)).toBeLessThan(2)
        expect(Math.abs((placed?.y ?? 0) + (placed?.height ?? 0) / 2 - A4.height / 2)).toBeLessThan(
          2
        )
      }
      expect(details.opacities.every((page) => page.includes(0.3))).toBe(true)
      expect(contentOf(details)).toEqual(QUOTE)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-WATERMARK-004: pages limits the watermark to the listed pages',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A watermark on every page after the cover
      await startServerWithSchema(
        pdfApp({ 'mark-body': watermark({ text: 'CONFIDENTIAL', pages: '2-' }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const quote = await uploadToLibrary(request, 'quote.pdf', makeTestPdf(QUOTE))

      // WHEN: It runs
      const output = await runPdfStep(request, 'mark-body', { quote })

      // THEN: Pages 2 and 3 carry it; the cover does not
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      expect(runsOf(details, 'CONFIDENTIAL').map((run) => run !== undefined)).toEqual([
        false,
        true,
        true,
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-WATERMARK-005: position moves the watermark to the named anchor',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A horizontal watermark anchored top-right
      await startServerWithSchema(
        pdfApp({
          'mark-corner': watermark({ text: 'SAMPLE', angle: 0, position: 'top-right' }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const quote = await uploadToLibrary(request, 'quote.pdf', makeTestPdf(QUOTE))

      // WHEN: It runs
      const output = await runPdfStep(request, 'mark-corner', { quote })

      // THEN: On every page the text sits in the top-right quarter, inside the page
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      for (const run of runsOf(details, 'SAMPLE')) {
        const placed = run as PlacedText
        expect(placed.x).toBeGreaterThan(A4.width / 2)
        expect(placed.x + placed.width).toBeLessThanOrEqual(A4.width)
        expect(placed.y).toBeGreaterThan(A4.height * 0.75)
        expect(placed.y + placed.fontSize).toBeLessThanOrEqual(A4.height)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-WATERMARK-006: A range beyond the end of the file fails the step naming the range and the page count',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A watermark on pages 5 to 6 of a three-page quote
      await startServerWithSchema(
        pdfApp({ 'mark-draft': watermark({ text: 'DRAFT', pages: '5-6' }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const quote = await uploadToLibrary(request, 'quote.pdf', makeTestPdf(QUOTE))

      // WHEN: It runs
      const response = await request.post('/api/automations/mark-draft/webhook', {
        data: { quote },
      })

      // THEN: The step fails naming the range and the real page count
      const error = await expectFailedStep(request, response, 'watermark')
      expect(error).toContain('5-6')
      expect(error).toMatch(/\b3\b/)
      expect(await storage.listFiles()).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-WATERMARK-007: An image watermark whose file is not a PNG or a JPEG fails the step naming image and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A watermark whose image is, by mistake, a PDF
      await startServerWithSchema(
        pdfApp({
          'brand-proposal': watermark({
            image: { key: '{{trigger.data.logo}}', bucket: 'library' },
          }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const quote = await uploadToLibrary(request, 'proposal.pdf', makeTestPdf(QUOTE))
      const logo = await uploadToLibrary(request, 'logo.pdf', makeTestPdf(['Not a picture']))

      // WHEN: It runs
      const response = await request.post('/api/automations/brand-proposal/webhook', {
        data: { quote, logo },
      })

      // THEN: The step fails pointing at `image`, and only the two uploads are stored
      const error = await expectFailedStep(request, response, 'watermark')
      expect(error).toMatch(/\bimage\b/)
      expect(error).toMatch(/png|jpe?g/i)
      expect(await storage.listFiles()).toHaveLength(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-WATERMARK-008: A watermark called from a code step with an opacity outside 0 to 1 fails the step naming opacity and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A code step that watermarks a quote through context.actions.pdf
      await startServerWithSchema(withCodeWatermark(pdfApp({})), { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const quote = await uploadToLibrary(request, 'quote.pdf', makeTestPdf(QUOTE))

      // WHEN: The code passes an opacity of 2
      const response = await request.post('/api/automations/mark-from-code/webhook', {
        data: { quote, opacity: 2 },
      })

      // THEN: The step fails naming `opacity` and its range, and no watermarked
      // file is written: only the upload and the staged copy are stored
      const error = await expectFailedStep(request, response, 'markFromCode')
      expect(error).toContain('pdf.watermark refused: `opacity`')
      expect(error).toContain('between 0 and 1')
      expect(await storage.listFiles()).toHaveLength(2)

      // WHEN: The same code passes an opacity of 0.3
      const output = await runPdfStep(request, 'mark-from-code', { quote, opacity: 0.3 })

      // THEN: The quote is watermarked, so only the out-of-range value was refused
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      expect(details.opacities[0]).toContain(0.3)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-PDF-WATERMARK-REGRESSION: A developer marks a quote as a draft and brands a proposal with a translucent logo',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      test.setTimeout(120_000)
      await startServerWithSchema(
        withCodeWatermark(
          pdfApp({
            'mark-draft': watermark({ text: 'DRAFT {{trigger.data.client}}' }),
            'mark-copy': watermark({ text: 'COPY', opacity: 0.15, angle: 0, fontSize: 96 }),
            'brand-proposal': watermark({
              image: { key: '{{trigger.data.logo}}', bucket: 'library' },
            }),
            'mark-body': watermark({ text: 'CONFIDENTIAL', pages: '2-' }),
            'mark-corner': watermark({ text: 'SAMPLE', angle: 0, position: 'top-right' }),
            'mark-too-far': watermark({ text: 'DRAFT', pages: '5-6' }),
          })
        ),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const quote = await uploadToLibrary(request, 'quote.pdf', makeTestPdf(QUOTE))
      const logo = await uploadToLibrary(request, 'logo.png', makeTestPng(400, 200), 'image/png')
      const marked = async (automation: string, data: Readonly<Record<string, unknown>> = {}) =>
        readPdfDetails(
          (
            await storage.getFile(
              String((await runPdfStep(request, automation, { quote, ...data })).key)
            )
          ).content
        )
      const failure = async (automation: string, data: Readonly<Record<string, unknown>>) =>
        expectFailedStep(
          request,
          await request.post(`/api/automations/${automation}/webhook`, { data }),
          'watermark'
        )

      await test.step('APP-AUTOMATION-ACTION-PDF-WATERMARK-001: A text watermark is drawn on every page centred at 45 degrees and 30 percent opacity by default and the page text stays', async () => {
        const details = await marked('mark-draft', { client: 'Acme' })
        expect(runsOf(details, 'DRAFT Acme').map((run) => run?.angle)).toEqual([45, 45, 45])
        expect(contentOf(details)).toEqual(QUOTE)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-WATERMARK-002: opacity angle and fontSize change how the text is drawn', async () => {
        const details = await marked('mark-copy')
        expect(runsOf(details, 'COPY')[0]?.fontSize).toBe(96)
        expect(details.opacities[0]).toContain(0.15)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-WATERMARK-003: An image watermark read from a file reference is drawn on every page half the page wide by default and the page text stays', async () => {
        const details = await marked('brand-proposal', { logo })
        expect(details.images.map((images) => images.length)).toEqual([1, 1, 1])
        expect(details.images[0]?.[0]?.width).toBeCloseTo(A4.width / 2, 0)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-WATERMARK-004: pages limits the watermark to the listed pages', async () => {
        expect(
          runsOf(await marked('mark-body'), 'CONFIDENTIAL').map((run) => run !== undefined)
        ).toEqual([false, true, true])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-WATERMARK-005: position moves the watermark to the named anchor', async () => {
        const [run] = runsOf(await marked('mark-corner'), 'SAMPLE')
        expect(run?.x).toBeGreaterThan(A4.width / 2)
        expect(run?.y).toBeGreaterThan(A4.height * 0.75)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-WATERMARK-006: A range beyond the end of the file fails the step naming the range and the page count', async () => {
        expect(await failure('mark-too-far', { quote })).toContain('5-6')
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-WATERMARK-007: An image watermark whose file is not a PNG or a JPEG fails the step naming image and no file is written', async () => {
        const notAPicture = await uploadToLibrary(
          request,
          'logo.pdf',
          makeTestPdf(['Not a picture'])
        )
        expect(await failure('brand-proposal', { quote, logo: notAPicture })).toMatch(/\bimage\b/)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-WATERMARK-008: A watermark called from a code step with an opacity outside 0 to 1 fails the step naming opacity and no file is written', async () => {
        const response = await request.post('/api/automations/mark-from-code/webhook', {
          data: { quote, opacity: 2 },
        })
        expect(await expectFailedStep(request, response, 'markFromCode')).toContain(
          'pdf.watermark refused: `opacity`'
        )
        const output = await runPdfStep(request, 'mark-from-code', { quote, opacity: 0.3 })
        expect(output.key).toBeTruthy()
      })
    }
  )
})
