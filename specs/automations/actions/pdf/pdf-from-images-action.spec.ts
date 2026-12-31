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
  makeTestJpeg,
  makeTestWebp,
  pdfApp,
  readPdfDetails,
  runPdfStep,
  uploadToLibrary,
  type PlacedImage,
} from '@/specs/fixtures/pdf-tools'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the PDF fromImages action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-PDF-FROM-IMAGES
 *
 * Each picture has its own proportions, so the page it landed on is told
 * apart by the shape of the image drawn there; page sizes and image boxes
 * are read back with pdf.js. Runs inside the binary, with the renderer off.
 *
 * A picture is either written in the configuration — `{ key, bucket }` with
 * the key filled in from the request — or produced by an earlier step of the
 * same run: a reference that arrives with the run's data may only name a file
 * the run produced, so a list of `{ key, bucket }` from the request body is
 * not how a report is built (the refusal itself is specified with the other
 * file-reference rules, not here).
 */

const fromImages = (props: Readonly<Record<string, unknown>>) => ({
  name: 'fromImages',
  operator: 'fromImages',
  props: { output: { filename: 'site-report.pdf' }, ...props },
})

/**
 * `count` pictures of the `library` bucket, written in the configuration: the
 * request fills in each key as `photo1`, `photo2`, …
 */
const libraryImages = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    key: `{{trigger.data.photo${index + 1}}}`,
    bucket: 'library',
  }))

/** Width over height of a drawn image. */
const aspect = (image: PlacedImage | undefined): number =>
  (image?.width ?? 0) / (image?.height ?? 1)

/** Upload pictures into the library, returning the request body naming them `photo1`, `photo2`, … */
const libraryPhotos = async (
  request: Parameters<typeof uploadToLibrary>[0],
  pictures: readonly (readonly [string, Buffer, string])[]
): Promise<Record<string, string>> =>
  Object.fromEntries(
    await Promise.all(
      pictures.map(
        async ([name, bytes, mime], index) =>
          [`photo${index + 1}`, await uploadToLibrary(request, name, bytes, mime)] as const
      )
    )
  )

/** A PNG as the `data:` URL a phone app posts. */
const pngDataUrl = (width: number, height: number): string =>
  `data:image/png;base64,${makeTestPng(width, height).toString('base64')}`

/**
 * A webhook automation that stores the `count` photos a visit posts
 * (`photo1`, `photo2`, … as `data:` URLs) with one `file/upload` step each,
 * named `upload1`, `upload2`, …, then builds the report from `images` given
 * as ONE template: `{{trigger.data.order}}`, the list of those steps in the
 * order the technician chose.
 */
const visitReport = (name: string, count: number) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    ...Array.from({ length: count }, (_, index) => ({
      name: `upload${index + 1}`,
      type: 'file' as const,
      operator: 'upload' as const,
      props: { source: `{{trigger.data.photo${index + 1}}}` },
    })),
    {
      name: 'fromImages',
      type: 'pdf' as const,
      operator: 'fromImages' as const,
      props: { images: '{{trigger.data.order}}', output: { filename: 'visit-report.pdf' } },
    },
    respondWithStepOutput('{{steps.fromImages}}'),
  ],
})

test.describe('US-AUTOMATIONS-ACTIONS-PDF-FROM-IMAGES: PDF From Images Action', () => {
  test(
    'APP-AUTOMATION-ACTION-PDF-FROMIMAGES-001: JPEG and PNG pictures become one A4 page each in order each page drawing its picture and the result reports the page count',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A receipt photographed as a JPEG and a delivery note scanned as a
      // PNG, each with its own proportions, written out as two file references
      await startServerWithSchema(
        pdfApp({
          'bundle-receipts': fromImages({
            images: [
              { key: '{{trigger.data.receipt}}', bucket: 'library' },
              { key: '{{trigger.data.note}}', bucket: 'library' },
            ],
          }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const receipt = await uploadToLibrary(
        request,
        'receipt.jpg',
        await makeTestJpeg(300, 450),
        'image/jpeg'
      )
      const note = await uploadToLibrary(request, 'note.png', makeTestPng(600, 800), 'image/png')

      // WHEN: They are bundled
      const output = await runPdfStep(request, 'bundle-receipts', { receipt, note })

      // THEN: Two A4 portrait pages, the receipt first, each drawing one picture
      expect(output.pages).toBe(2)
      expect(output.contentType).toBe('application/pdf')
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      for (const size of details.pageSizes) {
        expect(size.width).toBeCloseTo(A4.width, 0)
        expect(size.height).toBeCloseTo(A4.height, 0)
      }
      expect(details.images.map((images) => images.length)).toEqual([1, 1])
      expect(aspect(details.images[0]?.[0])).toBeCloseTo(300 / 450, 2)
      expect(aspect(details.images[1]?.[0])).toBeCloseTo(600 / 800, 2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-FROMIMAGES-002: A WebP picture is converted and laid on its page like the others',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A site photo saved as WebP by a phone, named in the configuration
      await startServerWithSchema(
        pdfApp({ 'site-report': fromImages({ images: libraryImages(1) }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const photos = await libraryPhotos(request, [
        ['site.webp', await makeTestWebp(300, 400), 'image/webp'],
      ])

      // WHEN: The report is built
      const output = await runPdfStep(request, 'site-report', photos)

      // THEN: One page drawing the photo, with its proportions
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      expect(details.pageCount).toBe(1)
      expect(details.images[0]).toHaveLength(1)
      expect(aspect(details.images[0]?.[0])).toBeCloseTo(300 / 400, 2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-FROMIMAGES-003: With orientation auto a wide picture gets a landscape page and a tall one a portrait page',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A panorama and a portrait shot, with the default orientation
      await startServerWithSchema(
        pdfApp({ 'site-report': fromImages({ images: libraryImages(2) }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const photos = await libraryPhotos(request, [
        ['panorama.png', makeTestPng(800, 400), 'image/png'],
        ['door.png', makeTestPng(300, 600), 'image/png'],
      ])

      // WHEN: The report is built
      const output = await runPdfStep(request, 'site-report', photos)

      // THEN: The panorama's page is A4 landscape, the portrait shot's A4 portrait
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      expect(details.pageSizes[0]?.width).toBeCloseTo(A4.height, 0)
      expect(details.pageSizes[0]?.height).toBeCloseTo(A4.width, 0)
      expect(details.pageSizes[1]?.width).toBeCloseTo(A4.width, 0)
      expect(details.pageSizes[1]?.height).toBeCloseTo(A4.height, 0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-FROMIMAGES-004: pageSize image makes each page the size of its picture',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: Two screenshots of different sizes, laid on pages of their own size
      await startServerWithSchema(
        pdfApp({ screenshots: fromImages({ images: libraryImages(2), pageSize: 'image' }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const photos = await libraryPhotos(request, [
        ['screen-1.png', makeTestPng(640, 480), 'image/png'],
        ['screen-2.png', makeTestPng(320, 568), 'image/png'],
      ])

      // WHEN: The PDF is built
      const output = await runPdfStep(request, 'screenshots', photos)

      // THEN: Each page is exactly its picture's size, one pixel to one point,
      // and the picture fills it
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      expect(details.pageSizes).toEqual([
        { width: 640, height: 480 },
        { width: 320, height: 568 },
      ])
      expect(details.images[0]?.[0]).toEqual({ x: 0, y: 0, width: 640, height: 480 })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-FROMIMAGES-005: fit contain keeps the picture whole and centred inside the margin and stretch fills the area inside it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A wide picture laid on an A4 portrait page with a 36-point margin,
      // once contained and once stretched
      const layout = { images: libraryImages(1), orientation: 'portrait', margin: 36 }
      await startServerWithSchema(
        pdfApp({
          contain: fromImages({ ...layout, fit: 'contain' }),
          stretch: fromImages({ ...layout, fit: 'stretch' }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const photos = await libraryPhotos(request, [
        ['wide.png', makeTestPng(800, 400), 'image/png'],
      ])
      const inner = { width: A4.width - 72, height: A4.height - 72 }

      // WHEN: The contained version is built
      const contained = await runPdfStep(request, 'contain', photos)

      // THEN: The picture spans the inner width, keeps its 2:1 shape and sits
      // centred vertically
      const [kept] =
        (await readPdfDetails((await storage.getFile(String(contained.key))).content)).images[0] ??
        []
      expect(kept?.x).toBeCloseTo(36, 0)
      expect(kept?.width).toBeCloseTo(inner.width, 0)
      expect(kept?.height).toBeCloseTo(inner.width / 2, 0)
      expect((kept?.y ?? 0) + (kept?.height ?? 0) / 2).toBeCloseTo(A4.height / 2, 0)

      // WHEN: The stretched version is built
      const stretched = await runPdfStep(request, 'stretch', photos)

      // THEN: The picture fills the whole area inside the margin
      const [filled] =
        (await readPdfDetails((await storage.getFile(String(stretched.key))).content)).images[0] ??
        []
      expect(filled?.x).toBeCloseTo(36, 0)
      expect(filled?.y).toBeCloseTo(36, 0)
      expect(filled?.width).toBeCloseTo(inner.width, 0)
      expect(filled?.height).toBeCloseTo(inner.height, 0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-FROMIMAGES-006: images given as one template resolving to a list lays out every picture of the list',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A visit report that stores the three photos the technician posts,
      // one upload step each, then lays them out in the order the request lists
      await startServerWithSchema(
        {
          name: 'pdf-tools-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [visitReport('visit-report', 3)],
        },
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()

      // WHEN: The visit's three photos are posted, the last one taken listed first
      const output = await runPdfStep(request, 'visit-report', {
        photo1: pngDataUrl(300, 400),
        photo2: pngDataUrl(300, 500),
        photo3: pngDataUrl(300, 600),
        order: [{ step: 'upload3' }, { step: 'upload1' }, { step: 'upload2' }],
      })

      // THEN: Three pages, the photos in the list's order, not the upload order
      expect(output.pages).toBe(3)
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      expect(details.images.map((images) => Number(aspect(images[0]).toFixed(2)))).toEqual([
        0.5, 0.75, 0.6,
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-FROMIMAGES-007: A file that is not a JPEG a PNG or a WebP fails the step naming its position in the list and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A report of two pictures whose second file turns out to be a PDF
      await startServerWithSchema(
        pdfApp({ 'site-report': fromImages({ images: libraryImages(2) }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const photos = await libraryPhotos(request, [
        ['photo-1.png', makeTestPng(300, 400), 'image/png'],
        ['notes.pdf', makeTestPdf(['Visit notes']), 'application/pdf'],
      ])

      // WHEN: The report is built
      const response = await request.post('/api/automations/site-report/webhook', {
        data: photos,
      })

      // THEN: The step fails pointing at the second item, and only the uploads are stored
      const error = await expectFailedStep(request, response, 'fromImages')
      expect(error).toMatch(/image(s)?\s*(#|\[)?\s*2|second image|images\[1\]|position 2/i)
      expect(error).toMatch(/jpe?g|png|webp/i)
      expect(error).not.toMatch(/run data|this run produced/i)
      expect(await storage.listFiles()).toHaveLength(2)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-PDF-FROMIMAGES-REGRESSION: A developer turns a field technician photos into one report PDF',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      test.setTimeout(120_000)
      const base = pdfApp({
        'one-photo': fromImages({ images: libraryImages(1) }),
        'two-photos': fromImages({ images: libraryImages(2) }),
        screenshots: fromImages({ images: libraryImages(1), pageSize: 'image' }),
        stretch: fromImages({
          images: libraryImages(1),
          orientation: 'portrait',
          fit: 'stretch',
          margin: 36,
        }),
      })
      await startServerWithSchema(
        { ...base, automations: [...(base.automations ?? []), visitReport('visit-report', 2)] },
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const report = async (automation: string, data: Readonly<Record<string, unknown>>) =>
        readPdfDetails(
          (await storage.getFile(String((await runPdfStep(request, automation, data)).key))).content
        )

      await test.step('APP-AUTOMATION-ACTION-PDF-FROMIMAGES-001: JPEG and PNG pictures become one A4 page each in order each page drawing its picture and the result reports the page count', async () => {
        const details = await report(
          'two-photos',
          await libraryPhotos(request, [
            ['receipt.jpg', await makeTestJpeg(300, 450), 'image/jpeg'],
            ['note.png', makeTestPng(600, 800), 'image/png'],
          ])
        )
        expect(details.pageCount).toBe(2)
        expect(aspect(details.images[0]?.[0])).toBeCloseTo(300 / 450, 2)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-FROMIMAGES-002: A WebP picture is converted and laid on its page like the others', async () => {
        const details = await report(
          'one-photo',
          await libraryPhotos(request, [['site.webp', await makeTestWebp(300, 400), 'image/webp']])
        )
        expect(details.images[0]).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-FROMIMAGES-003: With orientation auto a wide picture gets a landscape page and a tall one a portrait page', async () => {
        const details = await report(
          'one-photo',
          await libraryPhotos(request, [['panorama.png', makeTestPng(800, 400), 'image/png']])
        )
        expect(details.pageSizes[0]?.width).toBeCloseTo(A4.height, 0)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-FROMIMAGES-004: pageSize image makes each page the size of its picture', async () => {
        const details = await report(
          'screenshots',
          await libraryPhotos(request, [['screen.png', makeTestPng(640, 480), 'image/png']])
        )
        expect(details.pageSizes[0]).toEqual({ width: 640, height: 480 })
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-FROMIMAGES-005: fit contain keeps the picture whole and centred inside the margin and stretch fills the area inside it', async () => {
        const details = await report(
          'stretch',
          await libraryPhotos(request, [['wide.png', makeTestPng(800, 400), 'image/png']])
        )
        expect(details.images[0]?.[0]?.height).toBeCloseTo(A4.height - 72, 0)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-FROMIMAGES-006: images given as one template resolving to a list lays out every picture of the list', async () => {
        const details = await report('visit-report', {
          photo1: pngDataUrl(300, 400),
          photo2: pngDataUrl(300, 600),
          order: [{ step: 'upload2' }, { step: 'upload1' }],
        })
        expect(details.pageCount).toBe(2)
        expect(Number(aspect(details.images[0]?.[0]).toFixed(2))).toBe(0.5)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-FROMIMAGES-007: A file that is not a JPEG a PNG or a WebP fails the step naming its position in the list and no file is written', async () => {
        const photos = await libraryPhotos(request, [
          ['photo.png', makeTestPng(300, 400), 'image/png'],
          ['notes.pdf', makeTestPdf(['Visit notes']), 'application/pdf'],
        ])
        const response = await request.post('/api/automations/two-photos/webhook', {
          data: photos,
        })
        expect(await expectFailedStep(request, response, 'fromImages')).toMatch(/jpe?g|png|webp/i)
      })
    }
  )
})
