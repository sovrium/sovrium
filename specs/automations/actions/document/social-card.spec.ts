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
import { ALLOW_PRIVATE_OUTBOUND, RENDERER_OFF, rendererEnv } from '@/specs/fixtures/documents'
import { detectImageFormat, readPngDimensions } from '@/specs/fixtures/image'
import { expectFailedStep } from '@/specs/fixtures/pdf-tools'
import {
  countColour,
  decodePng,
  differingPixels,
  readJpegDimensions,
} from '@/specs/fixtures/raster'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for the og social-card preset of document/generateImage
 *
 * User Story: US-AUTOMATIONS-ACTIONS-DOCUMENT-SOCIAL-CARD
 *
 * The preset is an HTML render through the browser engine (there is no browserless road), so the
 * specs that render run with `rendererEnv()` and the refusal runs with the renderer OFF. Pixels
 * are read back with `decodePng`, so "the title is drawn" and "markup from data drew nothing" are
 * measured on the stored image, not inferred from the result.
 */

/** A dark card that prints the article title in white. */
const CARD_TEMPLATE =
  '<div style="width:1200px;height:630px;margin:0;background:#0f172a;color:#ffffff;' +
  'font-family:sans-serif;font-size:72px;display:flex;align-items:center;padding:0 80px;box-sizing:border-box">' +
  '{{article.title}}</div>'

const RED: readonly [number, number, number] = [255, 0, 0]

/** One automation per `[name, props]`, each rendering a card and answering with the result. */
const cardApp = (
  automations: readonly (readonly [string, Record<string, unknown>])[]
): AppEncoded =>
  ({
    name: 'blog-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    automations: automations.map(([name, props]) => ({
      name,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'card',
          type: 'document',
          operator: 'generateImage',
          props: {
            preset: 'og',
            template: { inline: CARD_TEMPLATE },
            data: { article: '{{trigger.data}}' },
            output: { filename: `${name}.png` },
            ...props,
          },
        },
        respondWithStepOutput('{{steps.card}}'),
      ],
    })),
  }) as AppEncoded

/** A one-step YAML config for the validate specs, with extra prop lines. */
const cardConfig = (propsLines: readonly string[]): string =>
  [
    'name: blog-app',
    'automations:',
    '  - name: article-card',
    '    trigger: { type: webhook, method: POST }',
    '    actions:',
    '      - name: card',
    '        type: document',
    '        operator: generateImage',
    '        props:',
    '          preset: og',
    "          output: { filename: 'card.png' }",
    ...propsLines,
  ].join('\n')

test.describe('US-AUTOMATIONS-ACTIONS-DOCUMENT-SOCIAL-CARD: Social card preset', () => {
  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-001: The og preset renders an HTML template filled from data into a 1200 by 630 PNG through the browser engine',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An article-card automation with the browser engine available
      await startServerWithSchema(cardApp([['article-card', {}]]), { env: rendererEnv() })
      await createAuthenticatedAdmin()

      // WHEN: A card is rendered for an article
      const response = await request.post('/api/automations/article-card/webhook', {
        data: { title: 'Quarterly results 2026' },
      })

      // THEN: The stored file is a 1200 × 630 PNG, and the result says so
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(output.contentType).toBe('image/png')
      expect(output.width).toBe(1200)
      expect(output.height).toBe(630)
      const stored = (await storage.getFile(output.key)).content
      expect(readPngDimensions(stored)).toEqual({ width: 1200, height: 630 })

      // AND: It is the template's card — its dark background fills the corners
      const image = decodePng(stored)
      expect(countColour(image, [15, 23, 42], { x: 0, y: 0, width: 40, height: 40 })).toBe(1600)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-002: The og preset with format jpeg stores a JPEG of the same size',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: The card asked as a JPEG
      await startServerWithSchema(
        cardApp([['article-card-jpeg', { format: 'jpeg', quality: 85 }]]),
        {
          env: rendererEnv(),
        }
      )
      await createAuthenticatedAdmin()

      // WHEN: A card is rendered
      const response = await request.post('/api/automations/article-card-jpeg/webhook', {
        data: { title: 'Quarterly results 2026' },
      })

      // THEN: The bytes are a JPEG at the preset's size
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(output.contentType).toBe('image/jpeg')
      const stored = (await storage.getFile(output.key)).content
      expect(detectImageFormat(stored)).toBe('jpeg')
      expect(readJpegDimensions(stored)).toEqual({ width: 1200, height: 630 })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-003: The card shows the data it was given: two different titles give two different images, and the same title the same image',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: The article-card automation
      await startServerWithSchema(cardApp([['article-card', {}]]), { env: rendererEnv() })
      await createAuthenticatedAdmin()
      const render = async (title: string) => {
        const response = await request.post('/api/automations/article-card/webhook', {
          data: { title },
        })
        expect(response.status()).toBe(200)
        return decodePng((await storage.getFile((await response.json()).output.key)).content)
      }

      // WHEN: Cards are rendered for two titles, the first one twice
      const first = await render('Quarterly results 2026')
      const again = await render('Quarterly results 2026')
      const other = await render('Hiring: two engineers')

      // THEN: The title is drawn — another title changes the pixels…
      expect(differingPixels(first, other)).toBeGreaterThan(500)

      // AND: …while the same title renders the same card
      expect(differingPixels(first, again)).toBe(0)

      // AND: The text is drawn in white over the background
      expect(countColour(first, [255, 255, 255])).toBeGreaterThan(500)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-004: A value from data that contains markup is drawn as text and never becomes an element of the card',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: The article-card automation, and a control whose own template
      // draws a red block — the proof that red WOULD show if an element rendered
      await startServerWithSchema(
        cardApp([
          ['article-card', {}],
          [
            'control-card',
            {
              template: {
                inline:
                  '<div style="width:1200px;height:630px;background:#0f172a">' +
                  '<div style="width:400px;height:200px;background:#ff0000"></div></div>',
              },
            },
          ],
        ]),
        { env: rendererEnv() }
      )
      await createAuthenticatedAdmin()
      const injected =
        '<div style="position:absolute;top:0;left:0;width:1200px;height:630px;background:#ff0000"></div>'

      // WHEN: A title submitted through a public form carries a red block, and
      // the control renders its own
      const attacked = await request.post('/api/automations/article-card/webhook', {
        data: { title: injected },
      })
      const control = await request.post('/api/automations/control-card/webhook', { data: {} })

      // THEN: The control card is red where its template says so…
      const controlImage = decodePng(
        (await storage.getFile((await control.json()).output.key)).content
      )
      expect(countColour(controlImage, RED)).toBeGreaterThan(10_000)

      // AND: …while the injected block drew no red at all: it was printed as text
      expect(attacked.status()).toBe(200)
      const attackedImage = decodePng(
        (await storage.getFile((await attacked.json()).output.key)).content
      )
      expect(countColour(attackedImage, RED)).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-005: A remote image the card template names is never requested',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A card template naming a remote logo, on a posture that allows
      // private outbound calls so only the sandbox can stop it
      await startServerWithSchema(
        cardApp([
          [
            'article-card',
            {
              template: {
                inline: `<div style="width:1200px;height:630px;background:#0f172a"><img src="${mockServer.getFileUrl('logo.png')}">{{article.title}}</div>`,
              },
            },
          ],
        ]),
        { env: { ...rendererEnv(), ...ALLOW_PRIVATE_OUTBOUND } }
      )
      await createAuthenticatedAdmin()

      // WHEN: A card is rendered
      const response = await request.post('/api/automations/article-card/webhook', {
        data: { title: 'Quarterly results 2026' },
      })

      // THEN: The card is produced and the logo was never requested
      expect(response.status()).toBe(200)
      expect(await mockServer.getApiRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-006: With no browser engine the og preset fails the step with renderer_unavailable, and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An install with HTML rendering off — there is no browserless road
      await startServerWithSchema(cardApp([['article-card', {}]]), { env: RENDERER_OFF })
      await createAuthenticatedAdmin()

      // WHEN: A card is rendered
      const response = await request.post('/api/automations/article-card/webhook', {
        data: { title: 'Quarterly results 2026' },
      })

      // THEN: The step fails with the typed error naming the variable to set
      const error = await expectFailedStep(request, response, 'card')
      expect(error).toContain('renderer_unavailable')
      expect(error).toContain('RENDERER_PROVIDER')
      expect(await storage.listFiles()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-007: A width, a height, the webp format or an SVG template with the og preset is refused by validate',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: Four configs adding to the preset what it fixes, and the preset alone
      const template = "          template: { inline: '<div>{{article.title}}</div>' }"
      const configs = await Promise.all(
        [
          [template, '          width: 800'],
          [template, '          height: 400'],
          [template, '          format: webp'],
          [template, '          templateType: svg'],
        ].map((lines) => createTempConfigFile(cardConfig(lines), 'yaml'))
      )
      const alone = await createTempConfigFile(cardConfig([template]), 'yaml')

      try {
        // WHEN: They are validated
        const refused = await Promise.all(
          configs.map((path) => captureCliCommand('validate', [path]))
        )
        const accepted = await captureCliCommand('validate', [alone])

        // THEN: Each is refused with the preset's own message
        for (const result of refused) {
          expect(result.exitCode).not.toBe(0)
          expect(`${result.stdout}\n${result.stderr}`).toContain(
            "preset 'og' renders an HTML template at a fixed 1200 × 630"
          )
        }

        // AND: The preset alone validates
        expect(accepted.exitCode).toBe(0)
      } finally {
        for (const path of [...configs, alone]) await cleanupTempConfigFile(path)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-REGRESSION: A developer renders the social cards of two articles as PNG and JPEG, and data cannot add an element to them',
    { tag: '@regression' },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      const render = async (automation: string, title: string) => {
        const response = await request.post(`/api/automations/${automation}/webhook`, {
          data: { title },
        })
        expect(response.status()).toBe(200)
        const { output } = await response.json()
        return { output, bytes: (await storage.getFile(output.key)).content }
      }

      // GIVEN: The card automations with the browser engine
      await startServerWithSchema(
        cardApp([
          ['article-card', {}],
          ['article-card-jpeg', { format: 'jpeg' }],
          [
            'logo-card',
            {
              template: {
                inline: `<div style="width:1200px;height:630px;background:#0f172a"><img src="${mockServer.getFileUrl('logo.png')}"></div>`,
              },
            },
          ],
        ]),
        { env: { ...rendererEnv(), ...ALLOW_PRIVATE_OUTBOUND } }
      )
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-001: The og preset renders an HTML template filled from data into a 1200 by 630 PNG through the browser engine', async () => {
        const { output, bytes } = await render('article-card', 'Quarterly results 2026')
        expect(output.contentType).toBe('image/png')
        expect(readPngDimensions(bytes)).toEqual({ width: 1200, height: 630 })
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-002: The og preset with format jpeg stores a JPEG of the same size', async () => {
        const { bytes } = await render('article-card-jpeg', 'Quarterly results 2026')
        expect(readJpegDimensions(bytes)).toEqual({ width: 1200, height: 630 })
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-003: The card shows the data it was given: two different titles give two different images, and the same title the same image', async () => {
        const first = decodePng((await render('article-card', 'Quarterly results 2026')).bytes)
        const other = decodePng((await render('article-card', 'Hiring: two engineers')).bytes)
        expect(differingPixels(first, other)).toBeGreaterThan(500)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-004: A value from data that contains markup is drawn as text and never becomes an element of the card', async () => {
        const injected =
          '<div style="position:absolute;top:0;left:0;width:1200px;height:630px;background:#ff0000"></div>'
        expect(countColour(decodePng((await render('article-card', injected)).bytes), RED)).toBe(0)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-005: A remote image the card template names is never requested', async () => {
        await render('logo-card', 'ignored')
        expect(await mockServer.getApiRequests()).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-006: With no browser engine the og preset fails the step with renderer_unavailable, and no file is written', async () => {
        await startServerWithSchema(cardApp([['article-card', {}]]), { env: RENDERER_OFF })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/article-card/webhook', {
          data: { title: 'Quarterly results 2026' },
        })
        expect(await expectFailedStep(request, response, 'card')).toContain('renderer_unavailable')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-007: A width, a height, the webp format or an SVG template with the og preset is refused by validate', async () => {
        const path = await createTempConfigFile(
          cardConfig(["          template: { inline: '<div>x</div>' }", '          format: webp']),
          'yaml'
        )
        try {
          const result = await captureCliCommand('validate', [path])
          expect(result.exitCode).not.toBe(0)
          expect(`${result.stdout}\n${result.stderr}`).toContain("preset 'og'")
        } finally {
          await cleanupTempConfigFile(path)
        }
      })
    }
  )
})
