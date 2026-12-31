/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { respondWithStepOutput, webhookAnswerWithRunOutput } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { detectImageFormat, makeTestPng, readPngDimensions } from '@/specs/fixtures/image'
import {
  BUNDLE_BYTES,
  BUNDLE_KEY,
  CONTRACT_KEY,
  CONTRACT_TEXT,
  type DeskFixtures,
  refusalOf,
  seedStaffFiles,
  seenOf,
  staffFileDeskApp,
  startFileDesk,
} from './staff-file-desk'

/**
 * `thumbnails-from-code`: an upload, then a loop over the webhook body's
 * `widths` whose code step resizes the upload through
 * `context.actions.file.transformImage`. The width reaches the code through a
 * whole `{{loop.item}}` reference, which keeps the type the caller sent: `80`
 * arrives as a number, `'80'` as text.
 */
const thumbnailsFromCode = {
  name: 'thumbnails-from-code',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'upload',
      type: 'file' as const,
      operator: 'upload' as const,
      props: {
        source: '{{trigger.data.imageData}}',
        path: 'gallery/original.png',
        contentType: 'image/png',
      },
    },
    {
      name: 'eachWidth',
      type: 'loop' as const,
      operator: 'each' as const,
      props: {
        items: '{{trigger.data.widths}}',
        actions: [
          {
            name: 'thumbnail',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: {
              code: "async function execute(context: CodeContext) { const thumb = await context.actions.file.transformImage({ key: context.inputData.key, operation: 'resize', width: context.inputData.width, destination: `gallery/thumb-${context.inputData.width}.png` }); return { key: thumb.destinationKey } }",
              inputData: { key: '{{steps.upload.key}}', width: '{{loop.item}}' },
            },
          },
        ],
      },
    },
  ],
}

/**
 * E2E Tests for File Transform Image Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-TRANSFORMIMAGE
 */

/**
 * The source image every transform spec here starts from, as the data URI the
 * `file.upload` action consumes.
 *
 * 200x50 — non-square on purpose. A square source cannot distinguish an
 * aspect-preserving resize from a stretch, and neither can distinguish either
 * from the pipeline doing nothing.
 *
 * The assertions below read the STORED BYTES so a passthrough fails loudly.
 */
const SOURCE_IMAGE_DATA_URI = `data:image/png;base64,${makeTestPng(200, 50).toString('base64')}`

/**
 * A `transformImage` config naming BOTH dimensions, with `fit` optionally
 * appended. Used to compare the ambiguous form against the explicit one.
 */
const buildTwoDimensionResizeConfig = (fitLine: string): string =>
  [
    'name: resize-app',
    'automations:',
    '  - name: resize-image',
    '    trigger:',
    '      type: webhook',
    '      method: POST',
    '    actions:',
    '      - name: transform',
    '        type: file',
    '        operator: transformImage',
    '        props:',
    '          key: images/full.png',
    '          operation: resize',
    '          width: 200',
    '          height: 200',
    ...(fitLine === '' ? [] : [fitLine]),
    '',
  ].join('\n')

/**
 * A `transformImage` CONVERSION config naming `format` as its output format. Used to compare an
 * unsupported format against a supported one.
 */
const buildConvertConfig = (format: string): string =>
  [
    'name: convert-app',
    'automations:',
    '  - name: convert-image',
    '    trigger:',
    '      type: webhook',
    '      method: POST',
    '    actions:',
    '      - name: transform',
    '        type: file',
    '        operator: transformImage',
    '        props:',
    '          key: images/full.png',
    '          operation: convert',
    `          outputFormat: ${format}`,
    '',
  ].join('\n')

/**
 * APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-009, as one callable body shared by its @spec test
 * and the regression. `expect`-prefixed so the progress analyser reads the
 * assertions it holds.
 */
const expectThumbnailDestinationOverwriteRefused = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  storage,
}: DeskFixtures): Promise<void> => {
  // GIVEN: the staff office, whose desk makes a thumbnail of the team photo
  // in `exports` and writes it at the destination its user types; Hugo's
  // signed contract is stored in `contracts`, and the control plane's deploy
  // bundle sits in the same store with no catalog row; Nadia is a member
  await startServerWithSchema(
    staffFileDeskApp({
      type: 'file',
      operator: 'transformImage',
      props: {
        key: 'exports/team-photo.png',
        operation: 'resize',
        width: 40,
        destination: '{{trigger.data.destination}}',
      },
    })
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedStaffFiles(storage, executeQuery, {
    rota: { key: 'exports/team-photo.png', bytes: makeTestPng(200, 100), mimeType: 'image/png' },
  })
  await storage.uploadFile(BUNDLE_KEY, BUNDLE_BYTES, 'application/gzip')
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

  // WHEN: she writes the thumbnail over Hugo's contract, then over the bundle
  const contract = await startFileDesk(request, { destination: CONTRACT_KEY })
  const bundle = await startFileDesk(request, { destination: BUNDLE_KEY })

  // THEN: both answer Resource not found, word for word alike, naming no key
  expect(refusalOf(contract)).toBe('Resource not found')
  expect(seenOf(bundle)).toEqual(seenOf(contract))
  expect(JSON.stringify([contract, bundle])).not.toContain('failed to write')

  // AND: neither file changed
  expect((await storage.getFile(CONTRACT_KEY)).content.toString()).toBe(CONTRACT_TEXT)
  expect((await storage.getFile(BUNDLE_KEY)).content.toString()).toBe(BUNDLE_BYTES)

  // WHEN (control): she writes the thumbnail at a destination nothing holds
  const freeKey = 'exports/team-photo-thumb.png'
  const fresh = await startFileDesk(request, { destination: freeKey })

  // THEN (control): the thumbnail is written there
  expect(fresh).toMatchObject({ status: 'completed', output: { key: freeKey, width: 40 } })
  expect(readPngDimensions((await storage.getFile(freeKey)).content).width).toBe(40)

  // WHEN: she writes it there again, in a run that did not write that thumbnail
  const again = await startFileDesk(request, { destination: freeKey })

  // THEN: the rule is the run's own writes, not who wrote the file before
  expect(seenOf(again)).toEqual(seenOf(contract))

  // WHEN (admin control): Inès, an admin, writes the thumbnail over the bundle
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const admin = await startFileDesk(request, { destination: BUNDLE_KEY })

  // THEN (admin control): her thumbnail is written, as a run nobody started writes it
  expect(admin).toMatchObject({ status: 'completed', output: { key: BUNDLE_KEY } })
}

test.describe('US-AUTOMATIONS-ACTIONS-FILE-TRANSFORMIMAGE: Transform Image Action', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-001: Resize creates resized image at destination',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that uploads an image and resizes it
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'resize-image',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.imageData}}',
                  path: 'images/original.png',
                  contentType: 'image/png',
                },
              },
              {
                name: 'transform',
                type: 'file',
                operator: 'transformImage',
                props: {
                  key: '{{steps.upload.key}}',
                  operation: 'resize',
                  width: 100,
                  height: 100,
                  fit: 'fill',
                  destination: 'images/thumbnail.png',
                },
              },
              respondWithStepOutput('{{steps.transform}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Resizing an image
      const response = await request.post('/api/automations/resize-image/webhook', {
        data: { imageData: SOURCE_IMAGE_DATA_URI },
      })

      // THEN: The STORED PNG is 100x100.
      //
      // `output.width` / `output.height` are echoed straight back from the
      // action's own props (`buildTransformImageOutput`), so asserting on them
      // tests the config round-trip and nothing about the image. Reading the
      // IHDR of the written file is what distinguishes a real resize from a
      // passthrough, which would leave the source 200x50 behind.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.destinationKey).toBe('images/thumbnail.png')

      await storage.assertFileExists('images/thumbnail.png')
      const out = await storage.getFile('images/thumbnail.png')
      expect(out.mimeType).toBe('image/png')
      expect(readPngDimensions(new Uint8Array(out.content))).toEqual({ width: 100, height: 100 })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-002: A crop configuration is refused at validation',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: A config asking `transformImage` to crop — the operation, the x/y region offsets,
      // and the standalone crop object. None of the four is a capability of the action.
      const cropConfig = await createTempConfigFile(
        [
          'name: crop-app',
          'automations:',
          '  - name: crop-image',
          '    trigger:',
          '      type: webhook',
          '      method: POST',
          '    actions:',
          '      - name: transform',
          '        type: file',
          '        operator: transformImage',
          '        props:',
          '          key: images/full.png',
          '          operation: crop',
          '          x: 10',
          '          y: 10',
          '          width: 100',
          '          height: 100',
          '',
        ].join('\n'),
        'yaml'
      )

      try {
        // WHEN: The config is validated
        const result = await captureCliCommand('validate', [cropConfig])
        const output = `${result.stdout}${result.stderr}`

        // THEN: Validation FAILS, and the message names the offending property
        // and lists what is accepted in its place.
        //
        // Unknown props are silently dropped by a bare schema decode, so if the config pipeline
        // did not reject them a crop config would validate while quietly producing uncropped
        // images.
        expect(result.exitCode).not.toBe(0)
        expect(output).toContain('Validation failed')
        expect(output).toMatch(/Unknown property '(x|y)'/)
        expect(output).toContain('Accepted here')
      } finally {
        await cleanupTempConfigFile(cropConfig)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-007: An avif output format is refused at validation',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: Two configs differing only in the output format they name. `avif` cannot be
      // encoded where Sovrium usually runs.
      const avifConfig = await createTempConfigFile(buildConvertConfig('avif'), 'yaml')
      const webpConfig = await createTempConfigFile(buildConvertConfig('webp'), 'yaml')

      try {
        // WHEN: Both are validated
        const avif = await captureCliCommand('validate', [avifConfig])
        const webp = await captureCliCommand('validate', [webpConfig])
        const avifOutput = `${avif.stdout}${avif.stderr}`

        // THEN: The avif config is REFUSED, naming the value and listing what
        // is accepted instead.
        //
        // Refusal — not silent removal — is the whole point. `Bun.Image` has a `system` backend
        // on macOS, where AVIF is delegated to ImageIO and works, and a `bun` backend on Linux
        // carrying no AV1 encoder, where it fails with `ERR_IMAGE_FORMAT_UNSUPPORTED`. A config
        // that kept validating while quietly producing something other than AVIF would be worse
        // than a refusal.
        expect(avif.exitCode).not.toBe(0)
        expect(avifOutput).toContain('Validation failed')
        expect(avifOutput).toContain('avif')
        expect(avifOutput).toMatch(/"jpeg" \| "png" \| "webp"/)

        // ...and the webp config validates. Without this positive control a
        // validator that refused every config would satisfy the assertions
        // above.
        expect(webp.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(avifConfig)
        await cleanupTempConfigFile(webpConfig)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-006: A two-dimension resize must name its fit',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: Two configs that differ only in whether they declare `fit`.
      // Naming both width and height is ambiguous — `fill` stretches to the
      // exact box, `inside` scales within it and may return something
      // smaller — so the author has to say which they mean.
      const ambiguous = await createTempConfigFile(buildTwoDimensionResizeConfig(''), 'yaml')
      const explicit = await createTempConfigFile(
        buildTwoDimensionResizeConfig('          fit: inside'),
        'yaml'
      )

      try {
        // WHEN: Both are validated
        const withoutFit = await captureCliCommand('validate', [ambiguous])
        const withFit = await captureCliCommand('validate', [explicit])

        // THEN: The ambiguous one is refused, naming `fit`...
        expect(withoutFit.exitCode).not.toBe(0)
        expect(`${withoutFit.stdout}${withoutFit.stderr}`).toContain('fit')

        // ...and the explicit one validates. This second half is the positive
        // control: without it, a validator that rejected every config would
        // satisfy the assertion above.
        expect(withFit.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(ambiguous)
        await cleanupTempConfigFile(explicit)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-003: Convert changes image format (png to webp)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that converts image format
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'convert-image',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.imageData}}',
                  path: 'images/photo.png',
                  contentType: 'image/png',
                },
              },
              {
                name: 'transform',
                type: 'file',
                operator: 'transformImage',
                props: {
                  key: '{{steps.upload.key}}',
                  operation: 'convert',
                  outputFormat: 'webp',
                  destination: 'images/photo.webp',
                },
              },
              respondWithStepOutput('{{steps.transform}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Converting PNG to WebP
      const response = await request.post('/api/automations/convert-image/webhook', {
        data: { imageData: SOURCE_IMAGE_DATA_URI },
      })

      // THEN: WebP version actually persisted with image/webp content type.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.destinationKey).toBe('images/photo.webp')
      expect(body.output?.contentType).toBe('image/webp')

      await storage.assertFileExists('images/photo.webp')
      const out = await storage.getFile('images/photo.webp')
      expect(out.mimeType).toBe('image/webp')
      // The BYTES, not just the label. A passthrough writes the source PNG to
      // a `.webp` key and the Content-Type still reads `image/webp`.
      expect(detectImageFormat(new Uint8Array(out.content))).toBe('webp')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-004: Quality setting controls output compression',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that applies quality compression
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'compress-quality',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.imageData}}',
                  path: 'images/highres.png',
                  contentType: 'image/png',
                },
              },
              {
                name: 'compressLow',
                type: 'file',
                operator: 'transformImage',
                props: {
                  key: '{{steps.upload.key}}',
                  operation: 'convert',
                  outputFormat: 'jpeg',
                  quality: 20,
                  destination: 'images/low.jpg',
                },
              },
              {
                name: 'compressHigh',
                type: 'file',
                operator: 'transformImage',
                props: {
                  key: '{{steps.upload.key}}',
                  operation: 'convert',
                  outputFormat: 'jpeg',
                  quality: 90,
                  destination: 'images/high.jpg',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Applying quality 50 compression
      const response = await request.post('/api/automations/compress-quality/webhook', {
        data: { imageData: SOURCE_IMAGE_DATA_URI },
      })

      // THEN: Both JPEGs exist and the quality-20 encode is strictly smaller.
      //
      // `output.quality` is echoed from the props, so it says nothing about
      // whether the encoder was ever handed the value. Two encodes of the SAME
      // source at different qualities is the only assertion that can tell a
      // real quality setting from an ignored one.
      expect(response.status()).toBe(200)

      await storage.assertFileExists('images/low.jpg')
      await storage.assertFileExists('images/high.jpg')
      const low = await storage.getFile('images/low.jpg')
      const high = await storage.getFile('images/high.jpg')
      expect(detectImageFormat(new Uint8Array(low.content))).toBe('jpeg')
      expect(detectImageFormat(new Uint8Array(high.content))).toBe('jpeg')
      expect(high.content.length).toBeGreaterThan(low.content.length)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-005: Without destination uses temp storage',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that transforms without specifying a destination
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'transform-temp',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.imageData}}',
                  path: 'images/source.png',
                  contentType: 'image/png',
                },
              },
              {
                name: 'transform',
                type: 'file',
                operator: 'transformImage',
                props: {
                  key: '{{steps.upload.key}}',
                  operation: 'resize',
                  width: 50,
                  height: 50,
                  fit: 'fill',
                },
              },
              respondWithStepOutput('{{steps.transform}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Transforming without a destination
      const response = await request.post('/api/automations/transform-temp/webhook', {
        data: { imageData: SOURCE_IMAGE_DATA_URI },
      })

      // THEN: The auto-generated temp key holds a real, transformed 50x50 PNG.
      // Asserting only that the file EXISTS would hold for a passthrough that
      // copied the 200x50 source to a temp key and called it done.
      expect(response.status()).toBe(200)
      const body = await response.json()
      const key = body.output?.destinationKey
      expect(key).toBeDefined()
      expect(body.output?.temporary).toBe(true)

      await storage.assertFileExists(key)
      const out = await storage.getFile(key)
      expect(readPngDimensions(new Uint8Array(out.content))).toEqual({ width: 50, height: 50 })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-008: A run someone started by hand transforms no picture a table field stores, by key, and a key nothing holds answers alike',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: the staff office, whose desk makes a thumbnail of the picture at
      // the key its user types; Hugo's file is his ID photo, and the exports
      // bucket holds the team photo
      await startServerWithSchema(
        staffFileDeskApp({
          type: 'file',
          operator: 'transformImage',
          props: { key: '{{trigger.data.key}}', operation: 'resize', width: 40 },
        })
      )
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      await seedStaffFiles(storage, executeQuery, {
        contract: {
          key: 'contracts/hugo-benali-photo.png',
          bytes: makeTestPng(120, 160),
          mimeType: 'image/png',
        },
        rota: {
          key: 'exports/team-photo.png',
          bytes: makeTestPng(200, 100),
          mimeType: 'image/png',
        },
      })
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she makes a thumbnail of Hugo's photo by its key, then of a key nothing holds
      const refused = await startFileDesk(request, { key: 'contracts/hugo-benali-photo.png' })
      const missing = await startFileDesk(request, { key: 'contracts/nobody-photo.png' })

      // THEN: both answer Resource not found, word for word alike, and no thumbnail is handed on
      expect(refusalOf(refused)).toBe('Resource not found')
      expect(seenOf(missing)).toEqual(seenOf(refused))
      expect(refused.output?.['key']).toBeUndefined()

      // WHEN (control): she makes a thumbnail of the team photo, in a bucket no field stores into
      const team = await startFileDesk(request, { key: 'exports/team-photo.png' })

      // THEN (control): the thumbnail is written
      expect(team.status).toBe('completed')
      expect(team.output?.['key']).toBeDefined()
      expect(team.output?.['width']).toBe(40)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-009: A run someone started by hand writes its transformed image over no file it did not write, catalogued in a bucket or held by none, and answers Resource not found',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      storage,
    }) => {
      // GIVEN: a member's hand-started desk writes a thumbnail of the team photo at the destination she types
      // WHEN: she targets Hugo's contract, the deploy bundle, a free key, then that key again
      // THEN: every taken key answers Resource not found and keeps its bytes, and an admin's thumbnail is written
      await expectThumbnailDestinationOverwriteRefused({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        storage,
      })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-010: A resize called from a code step with a width given as text fails the step naming width while a numeric width from a loop resizes the image',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An upload followed by a loop whose code step resizes it per width
      await startServerWithSchema({
        name: 'gallery-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [thumbnailsFromCode],
      })
      await createAuthenticatedAdmin()

      // WHEN: The width reaches the code as the text '80'
      const refused = await request.post('/api/automations/thumbnails-from-code/webhook', {
        data: { imageData: SOURCE_IMAGE_DATA_URI, widths: ['80'] },
      })

      // THEN: The run fails naming `width`, and no thumbnail is written
      expect(refused.status()).toBe(500)
      const run = await request
        .get(`/api/automations/runs/${(await refused.json()).id}`)
        .then((r) => r.json())
      expect(String(run.error)).toContain('file.transformImage refused: `width`')
      await storage.assertFileNotExists('gallery/thumb-80.png')

      // WHEN: The widths reach the code as the numbers 80 and 40
      const resized = await request.post('/api/automations/thumbnails-from-code/webhook', {
        data: { imageData: SOURCE_IMAGE_DATA_URI, widths: [80, 40] },
      })

      // THEN: Each thumbnail is written at its width, proportions kept
      expect(resized.status()).toBe(200)
      expect(
        readPngDimensions(new Uint8Array((await storage.getFile('gallery/thumb-80.png')).content))
      ).toEqual({ width: 80, height: 20 })
      expect(
        readPngDimensions(new Uint8Array((await storage.getFile('gallery/thumb-40.png')).content))
      ).toEqual({ width: 40, height: 10 })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-REGRESSION: user can complete full image transform workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      storage,
      executeQuery,
      createAuthenticatedMember,
      signIn,
    }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'transform-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.imageData}}',
                  path: 'regression/original.png',
                  contentType: 'image/png',
                },
              },
              {
                name: 'resize',
                type: 'file',
                operator: 'transformImage',
                props: {
                  key: '{{steps.upload.key}}',
                  operation: 'resize',
                  width: 100,
                  height: 100,
                  fit: 'fill',
                  destination: 'regression/resized.png',
                },
              },
              {
                name: 'convertLow',
                type: 'file',
                operator: 'transformImage',
                props: {
                  key: '{{steps.upload.key}}',
                  operation: 'convert',
                  outputFormat: 'webp',
                  quality: 20,
                  destination: 'regression/converted-low.webp',
                },
              },
              {
                name: 'convert',
                type: 'file',
                operator: 'transformImage',
                props: {
                  key: '{{steps.upload.key}}',
                  operation: 'convert',
                  outputFormat: 'webp',
                  quality: 90,
                  destination: 'regression/converted.webp',
                },
              },
            ],
          },
          // A second automation in the SAME boot config, with `destination` omitted --
          // which is what makes the temp-storage branch (AC-005) reachable with no
          // re-boot and without disturbing the persistent-destination steps above.
          {
            name: 'transform-temp-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.imageData}}',
                  path: 'regression/temp-source.png',
                  contentType: 'image/png',
                },
              },
              {
                name: 'transform',
                type: 'file',
                operator: 'transformImage',
                props: {
                  key: '{{steps.upload.key}}',
                  operation: 'resize',
                  width: 50,
                  height: 50,
                  fit: 'fill',
                },
              },
              respondWithStepOutput('{{steps.transform}}'),
            ],
          },
          thumbnailsFromCode,
        ],
      })
      await createAuthenticatedAdmin()

      // Regression chain: upload → resize → convert. `body.output` is `convert`'s
      // output (last action). Step 001 targets `resize` properties via the runs
      // detail endpoint (DEC-021); steps 003/004 happen to match `convert` and
      // can stay on body.output.

      await test.step('APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-001: resize creates resized image', async () => {
        const response = await request.post('/api/automations/transform-regression/webhook', {
          data: { imageData: SOURCE_IMAGE_DATA_URI },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
        const resizeStep = detail.steps.find((s: { name: string }) => s.name === 'resize')
        expect(resizeStep?.output?.destinationKey).toBe('regression/resized.png')

        await storage.assertFileExists('regression/resized.png')
        const resized = await storage.getFile('regression/resized.png')
        expect(readPngDimensions(new Uint8Array(resized.content))).toEqual({
          width: 100,
          height: 100,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-003: convert changes format', async () => {
        const response = await request.post('/api/automations/transform-regression/webhook', {
          data: { imageData: SOURCE_IMAGE_DATA_URI },
        })
        expect([200, 202]).toContain(response.status())
        const body = await webhookAnswerWithRunOutput(request, response)
        expect(body.output?.contentType).toBe('image/webp')

        const converted = await storage.getFile('regression/converted.webp')
        expect(detectImageFormat(new Uint8Array(converted.content))).toBe('webp')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-004: quality setting applied', async () => {
        const response = await request.post('/api/automations/transform-regression/webhook', {
          data: { imageData: SOURCE_IMAGE_DATA_URI },
        })
        expect(response.status()).toBe(200)

        // Two WebP encodes of the same source at quality 20 and 90. Asserting
        // `output.quality` instead would only re-read the value out of the
        // config it was written in.
        const low = await storage.getFile('regression/converted-low.webp')
        const high = await storage.getFile('regression/converted.webp')
        expect(high.content.length).toBeGreaterThan(low.content.length)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-005: without destination uses temp storage', async () => {
        const response = await request.post('/api/automations/transform-temp-regression/webhook', {
          data: { imageData: SOURCE_IMAGE_DATA_URI },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const key = body.output?.destinationKey
        expect(key).toBeDefined()
        expect(body.output?.temporary).toBe(true)

        // Reading the IHDR, not just asserting existence: a passthrough that copied
        // the 200x50 source to a temp key would satisfy an existence check.
        await storage.assertFileExists(key)
        const out = await storage.getFile(key)
        expect(readPngDimensions(new Uint8Array(out.content))).toEqual({ width: 50, height: 50 })
      })

      // The three validation ACs below drive `sovrium validate` as a CHILD PROCESS.
      // They never call startServerWithSchema, so an invalid config here cannot abort
      // this regression's already-booted app -- it is simply a CLI exit code.

      await test.step('APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-002: a crop configuration is refused at validation', async () => {
        const cropConfig = await createTempConfigFile(
          [
            'name: crop-app',
            'automations:',
            '  - name: crop-image',
            '    trigger:',
            '      type: webhook',
            '      method: POST',
            '    actions:',
            '      - name: transform',
            '        type: file',
            '        operator: transformImage',
            '        props:',
            '          key: images/full.png',
            '          operation: crop',
            '          x: 10',
            '          y: 10',
            '          width: 100',
            '          height: 100',
            '',
          ].join('\n'),
          'yaml'
        )
        try {
          const result = await captureCliCommand('validate', [cropConfig])
          const output = `${result.stdout}${result.stderr}`
          expect(result.exitCode).not.toBe(0)
          expect(output).toContain('Validation failed')
          expect(output).toMatch(/Unknown property '(x|y)'/)
          expect(output).toContain('Accepted here')
        } finally {
          await cleanupTempConfigFile(cropConfig)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-006: a two-dimension resize must name its fit', async () => {
        const ambiguous = await createTempConfigFile(buildTwoDimensionResizeConfig(''), 'yaml')
        const explicit = await createTempConfigFile(
          buildTwoDimensionResizeConfig('          fit: inside'),
          'yaml'
        )
        try {
          const withoutFit = await captureCliCommand('validate', [ambiguous])
          const withFit = await captureCliCommand('validate', [explicit])

          expect(withoutFit.exitCode).not.toBe(0)
          expect(`${withoutFit.stdout}${withoutFit.stderr}`).toContain('fit')

          // Positive control: without it, a validator refusing EVERY config passes.
          expect(withFit.exitCode).toBe(0)
        } finally {
          await cleanupTempConfigFile(ambiguous)
          await cleanupTempConfigFile(explicit)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-007: an avif output format is refused at validation', async () => {
        const avifConfig = await createTempConfigFile(buildConvertConfig('avif'), 'yaml')
        const webpConfig = await createTempConfigFile(buildConvertConfig('webp'), 'yaml')
        try {
          const avif = await captureCliCommand('validate', [avifConfig])
          const webp = await captureCliCommand('validate', [webpConfig])
          const avifOutput = `${avif.stdout}${avif.stderr}`

          expect(avif.exitCode).not.toBe(0)
          expect(avifOutput).toContain('Validation failed')
          expect(avifOutput).toContain('avif')
          expect(avifOutput).toMatch(/"jpeg" \| "png" \| "webp"/)

          // Positive control, same reason as AC-006.
          expect(webp.exitCode).toBe(0)
        } finally {
          await cleanupTempConfigFile(avifConfig)
          await cleanupTempConfigFile(webpConfig)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-010: A resize called from a code step with a width given as text fails the step naming width while a numeric width from a loop resizes the image', async () => {
        const refused = await request.post('/api/automations/thumbnails-from-code/webhook', {
          data: { imageData: SOURCE_IMAGE_DATA_URI, widths: ['80'] },
        })
        expect(refused.status()).toBe(500)
        const run = await request
          .get(`/api/automations/runs/${(await refused.json()).id}`)
          .then((r) => r.json())
        expect(String(run.error)).toContain('file.transformImage refused: `width`')
        const resized = await request.post('/api/automations/thumbnails-from-code/webhook', {
          data: { imageData: SOURCE_IMAGE_DATA_URI, widths: [80] },
        })
        expect(resized.status()).toBe(200)
        expect(
          readPngDimensions(new Uint8Array((await storage.getFile('gallery/thumb-80.png')).content))
        ).toEqual({ width: 80, height: 20 })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-008: A run someone started by hand transforms no picture a table field stores, by key, and a key nothing holds answers alike', async () => {
        // GIVEN: the staff office, whose desk makes a thumbnail of the picture at
        // the key its user types; Hugo's file is his ID photo, and the exports
        // bucket holds the team photo
        await startServerWithSchema(
          staffFileDeskApp({
            type: 'file',
            operator: 'transformImage',
            props: { key: '{{trigger.data.key}}', operation: 'resize', width: 40 },
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        await seedStaffFiles(storage, executeQuery, {
          contract: {
            key: 'contracts/hugo-benali-photo.png',
            bytes: makeTestPng(120, 160),
            mimeType: 'image/png',
          },
          rota: {
            key: 'exports/team-photo.png',
            bytes: makeTestPng(200, 100),
            mimeType: 'image/png',
          },
        })
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

        // WHEN: she makes a thumbnail of Hugo's photo by its key, then of a key nothing holds
        const refused = await startFileDesk(request, { key: 'contracts/hugo-benali-photo.png' })
        const missing = await startFileDesk(request, { key: 'contracts/nobody-photo.png' })

        // THEN: both answer Resource not found, word for word alike, and no thumbnail is handed on
        expect(refusalOf(refused)).toBe('Resource not found')
        expect(seenOf(missing)).toEqual(seenOf(refused))
        expect(refused.output?.['key']).toBeUndefined()

        // WHEN (control): she makes a thumbnail of the team photo, in a bucket no field stores into
        const team = await startFileDesk(request, { key: 'exports/team-photo.png' })

        // THEN (control): the thumbnail is written
        expect(team.status).toBe('completed')
        expect(team.output?.['key']).toBeDefined()
        expect(team.output?.['width']).toBe(40)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-009: A run someone started by hand writes its transformed image over no file it did not write, catalogued in a bucket or held by none, and answers Resource not found', async () => {
        await expectThumbnailDestinationOverwriteRefused({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          storage,
        })
      })
    }
  )
})
