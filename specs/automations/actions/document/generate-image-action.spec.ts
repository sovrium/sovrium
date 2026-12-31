/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { ALLOW_PRIVATE_OUTBOUND, RENDERER_OFF, rendererEnv } from '@/specs/fixtures/documents'
import { detectImageFormat, readPngDimensions } from '@/specs/fixtures/image'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the Document Generate Image Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-IMAGE
 *
 * An SVG template renders inside the binary: those specs run with the renderer
 * switched OFF, which is the proof that no engine is involved. An HTML
 * template needs the browser engine (`rendererEnv()`).
 */

/** An event badge at its own size, 1200 × 630, naming the attendee. */
const BADGE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">' +
  '<rect width="1200" height="630" fill="#0f172a"/>' +
  '<text x="60" y="300" font-size="64" fill="#ffffff">{{attendee.name}}</text>' +
  '<text x="60" y="380" font-size="36" fill="#94a3b8">{{attendee.company}}</text>' +
  '</svg>'

/** One automation per `[name, props]`, each rendering an image and answering with the result. */
const imageApp = (
  automations: readonly (readonly [string, Record<string, unknown>])[]
): AppEncoded =>
  ({
    name: 'events-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    automations: automations.map(([name, props]) => ({
      name,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'render',
          type: 'document',
          operator: 'generateImage',
          props: {
            data: { attendee: '{{trigger.data}}' },
            output: { filename: `${name}.png` },
            ...props,
          },
        },
        respondWithStepOutput('{{steps.render}}'),
      ],
    })),
  }) as AppEncoded

const ALICE = { name: 'Alice Martin', company: 'Acme SARL' }

/** A banner SVG of the given root attributes, naming the attendee. */
const bannerSvg = (attributes: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>` +
  '<rect width="100%" height="100%" fill="#0f172a"/>' +
  '<text x="20" y="60" font-size="40" fill="#ffffff">{{attendee.name}}</text></svg>'

/** Read a failed run's error after the webhook answered 500. */
const runError = async (request: APIRequestContext, response: APIResponse): Promise<string> => {
  expect(response.status()).toBe(500)
  const run = await request
    .get(`/api/automations/runs/${(await response.json()).id}`)
    .then((r) => r.json())
  return String(run.error)
}

/** A plain ticket stub, written into the code step below (no template tags). */
const STUB_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100">' +
  '<rect width="300" height="100" fill="#0f172a"/></svg>'

/**
 * `render-from-code`: a code step that renders the stub through
 * `context.actions.document.generateImage`, with an `output` only when the
 * webhook body asks for one.
 */
const renderFromCode = {
  name: 'render-from-code',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'renderFromCode',
      type: 'code',
      operator: 'runTypescript',
      props: {
        code: `async function execute(context: CodeContext) { const props: any = { template: { inline: ${JSON.stringify(STUB_SVG)} } }; if (context.inputData.withOutput === true) props.output = { filename: 'stub.png' }; const image = await context.actions.document.generateImage(props); return { key: image.key } }`,
        inputData: { withOutput: '{{trigger.data.withOutput}}' },
      },
    },
    respondWithStepOutput('{{steps.renderFromCode}}'),
  ],
}

/** `imageApp` plus `render-from-code`. */
const withRenderFromCode = (app: AppEncoded): AppEncoded =>
  ({ ...app, automations: [...(app.automations ?? []), renderFromCode] }) as AppEncoded

test.describe('US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-IMAGE: Generate Image Action', () => {
  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-001: An SVG template filled from data renders to a PNG at the SVG own size with no renderer configured',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A badge automation on an install with HTML rendering OFF
      await startServerWithSchema(imageApp([['badge', { template: { inline: BADGE_SVG } }]]), {
        env: RENDERER_OFF,
      })
      await createAuthenticatedAdmin()

      // WHEN: A badge is rendered for an attendee
      const response = await request.post('/api/automations/badge/webhook', { data: ALICE })

      // THEN: A PNG at the SVG's declared size is stored, and the result says so
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(output.contentType).toBe('image/png')
      expect(output.width).toBe(1200)
      expect(output.height).toBe(630)
      const stored = await storage.getFile(output.key)
      expect(detectImageFormat(stored.content)).toBe('png')
      expect(readPngDimensions(stored.content)).toEqual({ width: 1200, height: 630 })
      expect(output.size).toBe(stored.content.length)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-002: format jpeg and format webp store an image encoded in that format under its content type',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: The same badge rendered as JPEG and as WebP
      await startServerWithSchema(
        imageApp([
          ['badge-jpeg', { template: { inline: BADGE_SVG }, format: 'jpeg', quality: 85 }],
          ['badge-webp', { template: { inline: BADGE_SVG }, format: 'webp' }],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()

      // WHEN: Both are rendered
      const jpeg = await (
        await request.post('/api/automations/badge-jpeg/webhook', { data: ALICE })
      ).json()
      const webp = await (
        await request.post('/api/automations/badge-webp/webhook', { data: ALICE })
      ).json()

      // THEN: Each stored file's BYTES are the requested format — a PNG under a
      // .jpg name would answer the same content type and still be wrong
      expect(jpeg.output.contentType).toBe('image/jpeg')
      expect(detectImageFormat((await storage.getFile(jpeg.output.key)).content)).toBe('jpeg')
      expect(webp.output.contentType).toBe('image/webp')
      expect(detectImageFormat((await storage.getFile(webp.output.key)).content)).toBe('webp')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-003: A width alone scales an SVG render and keeps its proportions and the result reports the final size',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: The 1200 × 630 badge asked at half its width
      await startServerWithSchema(
        imageApp([['badge-thumbnail', { template: { inline: BADGE_SVG }, width: 600 }]]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()

      // WHEN: It is rendered
      const response = await request.post('/api/automations/badge-thumbnail/webhook', {
        data: ALICE,
      })

      // THEN: The height followed the width (600 × 315), in the file and the result
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(readPngDimensions((await storage.getFile(output.key)).content)).toEqual({
        width: 600,
        height: 315,
      })
      expect(output.width).toBe(600)
      expect(output.height).toBe(315)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-004: A value containing an ampersand or angle brackets renders in an SVG template instead of breaking it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A badge whose company name an unescaped template would turn into
      // invalid XML (a bare `&`) and a closing tag
      await startServerWithSchema(imageApp([['badge', { template: { inline: BADGE_SVG } }]]), {
        env: RENDERER_OFF,
      })
      await createAuthenticatedAdmin()

      // WHEN: The badge is rendered
      const response = await request.post('/api/automations/badge/webhook', {
        data: { name: 'Jean Dupont', company: 'Dupont & Fils </text><text>SARL' },
      })

      // THEN: The render succeeds at the SVG's size — the value was escaped
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(readPngDimensions((await storage.getFile(output.key)).content)).toEqual({
        width: 1200,
        height: 630,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-005: An image an SVG template links to on the network is never requested',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A badge template embedding a remote logo, with private outbound
      // calls allowed so only the SVG renderer itself can refuse the fetch
      const withRemoteLogo = BADGE_SVG.replace(
        '</svg>',
        `<image href="${mockServer.getFileUrl('logo.png')}" x="1000" y="40" width="160" height="160"/></svg>`
      )
      await startServerWithSchema(imageApp([['badge', { template: { inline: withRemoteLogo } }]]), {
        env: { ...RENDERER_OFF, ...ALLOW_PRIVATE_OUTBOUND },
      })
      await createAuthenticatedAdmin()

      // WHEN: The badge is rendered
      const response = await request.post('/api/automations/badge/webhook', { data: ALICE })

      // THEN: It renders, and the logo URL was never requested
      expect(response.status()).toBe(200)
      expect(await mockServer.getApiRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-006: An HTML template renders through the browser engine at the declared width and height',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A social card laid out in HTML, rendered at 800 × 418
      await startServerWithSchema(
        imageApp([
          [
            'social-card',
            {
              template: {
                inline:
                  '<div style="width:800px;height:418px;background:#0f172a;color:#fff;font-size:48px">{{attendee.name}} is speaking</div>',
              },
              templateType: 'html',
              width: 800,
              height: 418,
            },
          ],
        ]),
        { env: rendererEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The card is rendered
      const response = await request.post('/api/automations/social-card/webhook', { data: ALICE })

      // THEN: A PNG at exactly the declared viewport is stored
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(readPngDimensions((await storage.getFile(output.key)).content)).toEqual({
        width: 800,
        height: 418,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-007: An HTML template with no renderer configured fails with renderer_unavailable while an SVG template still renders',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An app with an HTML card and an SVG badge, on an install with
      // HTML rendering off
      await startServerWithSchema(
        imageApp([
          [
            'social-card',
            { template: { inline: '<div>{{attendee.name}}</div>' }, width: 800, height: 418 },
          ],
          ['badge', { template: { inline: BADGE_SVG } }],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()

      // WHEN: Both are rendered
      const card = await request.post('/api/automations/social-card/webhook', { data: ALICE })
      const badge = await request.post('/api/automations/badge/webhook', { data: ALICE })

      // THEN: The HTML render fails with the typed error naming the variable…
      expect(card.status()).toBe(500)
      const run = await request
        .get(`/api/automations/runs/${(await card.json()).id}`)
        .then((r) => r.json())
      expect(String(run.error)).toContain('renderer_unavailable')
      expect(String(run.error)).toMatch(/RENDERER_(PROVIDER|CHROME_PATH|CDP_URL)/)

      // AND: …while the SVG render, which needs no engine, succeeds
      expect(badge.status()).toBe(200)
      expect((await badge.json()).output.contentType).toBe('image/png')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-008: An SVG larger than 16,384 pixels on a side or 40 megapixels in all is refused with render_limit_exceeded before it is rasterised, and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: Banners whose own size passes a side limit, whose viewBox
      // passes the area limit, and whose requested width scales it past the
      // side limit, beside a banner within the limits
      await startServerWithSchema(
        imageApp([
          ['too-wide', { template: { inline: bannerSvg('width="20000" height="400"') } }],
          ['too-large', { template: { inline: bannerSvg('viewBox="0 0 8000 8000"') } }],
          [
            'scaled-past',
            { template: { inline: bannerSvg('width="100" height="400"') }, width: 8000 },
          ],
          ['banner', { template: { inline: bannerSvg('width="1200" height="400"') } }],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const filesBefore = (await storage.listFiles()).length

      // WHEN: The oversized banners are rendered
      const tooWide = await runError(
        request,
        await request.post('/api/automations/too-wide/webhook', { data: ALICE })
      )
      const tooLarge = await runError(
        request,
        await request.post('/api/automations/too-large/webhook', { data: ALICE })
      )
      const scaledPast = await runError(
        request,
        await request.post('/api/automations/scaled-past/webhook', { data: ALICE })
      )

      // THEN: Each fails with render_limit_exceeded, naming the limit it passed
      expect(tooWide).toContain('render_limit_exceeded')
      expect(tooWide).toContain('16384-pixel side limit')
      expect(tooLarge).toContain('render_limit_exceeded')
      expect(tooLarge).toContain('40000000-pixel area limit')
      expect(scaledPast).toContain('render_limit_exceeded')
      expect(scaledPast).toContain('16384-pixel side limit')

      // AND: No file was written
      expect(await storage.listFiles()).toHaveLength(filesBefore)

      // AND: A banner within the limits renders at its own size (the positive control)
      const banner = await request.post('/api/automations/banner/webhook', { data: ALICE })
      expect(banner.status()).toBe(200)
      const { output } = await banner.json()
      expect(readPngDimensions((await storage.getFile(output.key)).content)).toEqual({
        width: 1200,
        height: 400,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-009: A render called from a code step without an output fails the step naming output and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A code step that renders a ticket stub through context.actions.document
      await startServerWithSchema(withRenderFromCode(imageApp([])), { env: RENDERER_OFF })
      await createAuthenticatedAdmin()

      // WHEN: The code calls generateImage without an output
      const error = await runError(
        request,
        await request.post('/api/automations/render-from-code/webhook', {
          data: { withOutput: false },
        })
      )

      // THEN: The step fails naming `output`, and nothing is written under a default name
      expect(error).toContain('document.generateImage refused: `output`')
      expect(await storage.listFiles()).toHaveLength(0)

      // WHEN: The same code passes an output
      const rendered = await request.post('/api/automations/render-from-code/webhook', {
        data: { withOutput: true },
      })

      // THEN: The stub is rendered, so only the missing output was refused
      expect(rendered.status()).toBe(200)
      const { output } = await rendered.json()
      expect(readPngDimensions((await storage.getFile(output.key)).content)).toEqual({
        width: 300,
        height: 100,
      })
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-REGRESSION: A developer produces event badges from an SVG template and a social card from an HTML template',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      test.setTimeout(120_000)
      const withRemoteLogo = BADGE_SVG.replace(
        '</svg>',
        `<image href="${mockServer.getFileUrl('logo.png')}" x="1000" y="40" width="160" height="160"/></svg>`
      )
      const card = {
        template: {
          inline:
            '<div style="width:800px;height:418px;background:#0f172a;color:#fff">{{attendee.name}}</div>',
        },
        templateType: 'html',
        width: 800,
        height: 418,
      }
      const apps = withRenderFromCode(
        imageApp([
          ['badge', { template: { inline: withRemoteLogo } }],
          ['badge-jpeg', { template: { inline: BADGE_SVG }, format: 'jpeg' }],
          ['badge-webp', { template: { inline: BADGE_SVG }, format: 'webp' }],
          ['badge-thumbnail', { template: { inline: BADGE_SVG }, width: 600 }],
          ['too-wide', { template: { inline: bannerSvg('width="20000" height="400"') } }],
          ['social-card', card],
        ])
      )

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-001: An SVG template filled from data renders to a PNG at the SVG own size with no renderer configured', async () => {
        await startServerWithSchema(apps, { env: { ...RENDERER_OFF, ...ALLOW_PRIVATE_OUTBOUND } })
        await createAuthenticatedAdmin()
        const { output } = await (
          await request.post('/api/automations/badge/webhook', { data: ALICE })
        ).json()
        expect(readPngDimensions((await storage.getFile(output.key)).content)).toEqual({
          width: 1200,
          height: 630,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-002: format jpeg and format webp store an image encoded in that format under its content type', async () => {
        const jpeg = await (
          await request.post('/api/automations/badge-jpeg/webhook', { data: ALICE })
        ).json()
        const webp = await (
          await request.post('/api/automations/badge-webp/webhook', { data: ALICE })
        ).json()
        expect(detectImageFormat((await storage.getFile(jpeg.output.key)).content)).toBe('jpeg')
        expect(detectImageFormat((await storage.getFile(webp.output.key)).content)).toBe('webp')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-003: A width alone scales an SVG render and keeps its proportions and the result reports the final size', async () => {
        const { output } = await (
          await request.post('/api/automations/badge-thumbnail/webhook', { data: ALICE })
        ).json()
        expect(output.width).toBe(600)
        expect(output.height).toBe(315)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-004: A value containing an ampersand or angle brackets renders in an SVG template instead of breaking it', async () => {
        const response = await request.post('/api/automations/badge/webhook', {
          data: { name: 'Jean Dupont', company: 'Dupont & Fils </text><text>SARL' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-005: An image an SVG template links to on the network is never requested', async () => {
        expect(await mockServer.getApiRequests()).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-008: An SVG larger than 16,384 pixels on a side or 40 megapixels in all is refused with render_limit_exceeded before it is rasterised, and no file is written', async () => {
        const filesBefore = (await storage.listFiles()).length
        const error = await runError(
          request,
          await request.post('/api/automations/too-wide/webhook', { data: ALICE })
        )
        expect(error).toContain('render_limit_exceeded')
        expect(await storage.listFiles()).toHaveLength(filesBefore)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-009: A render called from a code step without an output fails the step naming output and no file is written', async () => {
        const filesBefore = (await storage.listFiles()).length
        const error = await runError(
          request,
          await request.post('/api/automations/render-from-code/webhook', {
            data: { withOutput: false },
          })
        )
        expect(error).toContain('document.generateImage refused: `output`')
        expect(await storage.listFiles()).toHaveLength(filesBefore)
        const rendered = await request.post('/api/automations/render-from-code/webhook', {
          data: { withOutput: true },
        })
        expect(rendered.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-007: An HTML template with no renderer configured fails with renderer_unavailable while an SVG template still renders', async () => {
        const failed = await request.post('/api/automations/social-card/webhook', { data: ALICE })
        expect(failed.status()).toBe(500)
        const run = await request
          .get(`/api/automations/runs/${(await failed.json()).id}`)
          .then((r) => r.json())
        expect(String(run.error)).toContain('renderer_unavailable')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEIMAGE-006: An HTML template renders through the browser engine at the declared width and height', async () => {
        await startServerWithSchema(apps, { env: rendererEnv() })
        await createAuthenticatedAdmin()
        const { output } = await (
          await request.post('/api/automations/social-card/webhook', { data: ALICE })
        ).json()
        expect(readPngDimensions((await storage.getFile(output.key)).content)).toEqual({
          width: 800,
          height: 418,
        })
      })
    }
  )
})
