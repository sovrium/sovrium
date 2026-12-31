/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the Embed Launcher
 *
 * User Story: US-FORMS-EMBED-LAUNCHER
 * Schema: src/domain/models/app/forms/embed.ts
 *
 * A form declaring `embed: { enabled: true }` may be opened over another
 * website by the script `/forms/embed.js`, from the origins the operator names
 * in `SOVRIUM_FORM_EMBED_ORIGINS`. The variable is read once at start, so this
 * file stays on spawned servers: every boot carries its own value.
 *
 * The host sites are served by `page.route` on addresses no server listens
 * on: the shop at `http://127.0.0.1:4799`, which the operator names, and a
 * look-alike at `http://127.0.0.1:4798`, which it does not. Both are plain
 * `http`, like the test server, so the launcher loads without mixed content.
 * They share the spawned app's host, so to the browser they are the SAME SITE:
 * a criterion about a frame on another site uses the market at
 * `http://localhost:4797` instead (see `MARKET_ORIGIN`).
 */

const SHOP_ORIGIN = 'http://127.0.0.1:4799'
const STRANGER_ORIGIN = 'http://127.0.0.1:4798'

/** An internal review that does not opt in to being embedded. */
const internalReviewForm = {
  id: 2,
  name: 'internal-review',
  title: 'Internal review',
  submitTo: { table: 'survey_answers' },
  fields: [{ kind: 'table-field' as const, column: 'email', required: true }],
}

/**
 * A bakery's survey that opts in to being embedded, served at `/survey` too;
 * an internal review that does not; and the app's own home page.
 */
const embedApp = {
  name: 'bakery-forms',
  tables: [
    {
      id: 1,
      name: 'survey_answers',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true },
        { id: 2, name: 'rating', type: 'integer' as const },
      ],
      permissions: {
        read: ['admin'],
        create: 'all',
        update: ['admin'],
        delete: ['admin'],
      } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'customer-survey',
      title: 'Customer survey 2026',
      path: '/survey',
      submitTo: { table: 'survey_answers' },
      embed: { enabled: true },
      fields: [
        { kind: 'table-field' as const, column: 'email', required: true },
        { kind: 'table-field' as const, column: 'rating' },
      ],
    },
    internalReviewForm,
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'The bakery' }],
    },
  ],
}

/** The bakery with a voice feedback form whose voice note question offers a recorder. */
const voiceFeedbackApp = {
  ...embedApp,
  buckets: [{ name: 'voice-notes' }],
  tables: [
    ...embedApp.tables,
    {
      id: 2,
      name: 'voice_feedback',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true },
        { id: 2, name: 'voice_note', type: 'single-attachment' as const },
      ],
      permissions: {
        read: ['admin'],
        create: 'all',
        update: ['admin'],
        delete: ['admin'],
      } as const,
    },
  ],
  forms: [
    ...embedApp.forms,
    {
      id: 3,
      name: 'voice-feedback',
      title: 'Tell us about your visit',
      submitTo: { table: 'voice_feedback' },
      embed: { enabled: true },
      fields: [
        { kind: 'table-field' as const, column: 'email', required: true },
        {
          kind: 'table-field' as const,
          column: 'voice_note',
          accept: 'audio/*',
          recordAudio: {},
        },
      ],
    },
  ],
}

/** Boot the bakery with the shop's origin named, on a spawned server. */
const bootWithShopNamed = (
  startServerWithSchema: (
    app: typeof embedApp,
    options: { readonly mode: 'spawn'; readonly env: Readonly<Record<string, string>> }
  ) => Promise<{ readonly url: string }>
) =>
  startServerWithSchema(embedApp, {
    mode: 'spawn',
    env: { SOVRIUM_FORM_EMBED_ORIGINS: SHOP_ORIGIN },
  })

/**
 * A market's site at `http://localhost:4797`. The spawned app answers on
 * `127.0.0.1`, so the market is ANOTHER SITE than the app, as a real host page
 * is: a frame it opens gets no `SameSite=Lax` cookie from the app. The shop
 * above shares the app's host and differs only by port, so it is the same site.
 */
const MARKET_ORIGIN = 'http://localhost:4797'

/**
 * A two-step tasting survey and a bread vote taking one answer per browser,
 * both embeddable (APP-FORMS-EMBED-LAUNCHER-009, -010).
 */
const crossSiteApp = {
  name: 'bakery-market',
  tables: [
    {
      id: 1,
      name: 'tasting_answers',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true },
        { id: 2, name: 'comment', type: 'long-text' as const, required: true },
      ],
      permissions: {
        read: ['admin'],
        create: 'all',
        update: ['admin'],
        delete: ['admin'],
      } as const,
    },
    {
      id: 2,
      name: 'votes',
      fields: [{ id: 1, name: 'email', type: 'email' as const, required: true }],
      permissions: {
        read: ['admin'],
        create: 'all',
        update: ['admin'],
        delete: ['admin'],
      } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'tasting-survey',
      title: 'Tasting survey',
      submitTo: { table: 'tasting_answers' },
      embed: { enabled: true },
      layout: 'multi-step' as const,
      steps: [
        { id: 'who', title: 'Who you are', fields: ['email'] },
        { id: 'taste', title: 'What you tasted', fields: ['comment'] },
      ],
      fields: [
        { kind: 'table-field' as const, column: 'email', required: true },
        { kind: 'table-field' as const, column: 'comment', required: true },
      ],
    },
    {
      id: 2,
      name: 'bread-vote',
      title: 'Bread of the month',
      submitTo: { table: 'votes' },
      embed: { enabled: true },
      availability: { oneResponsePer: 'browser' as const },
      fields: [{ kind: 'table-field' as const, column: 'email', required: true }],
    },
  ],
}

/** Boot the market's forms with the market's origin named, on a spawned server. */
const bootCrossSite = (
  startServerWithSchema: (
    app: typeof crossSiteApp,
    options: { readonly mode: 'spawn'; readonly env: Readonly<Record<string, string>> }
  ) => Promise<{ readonly url: string }>
) =>
  startServerWithSchema(crossSiteApp, {
    mode: 'spawn',
    env: { SOVRIUM_FORM_EMBED_ORIGINS: MARKET_ORIGIN },
  })

/** The precondition of a cross-site criterion: the app is not on the market's host. */
const expectAnotherSite = (appUrl: string): void => {
  expect(new URL(appUrl).hostname).not.toBe(new URL(MARKET_ORIGIN).hostname)
}

/**
 * Serve a host page at `origin` that records every launcher event in
 * `window.__events`, then loads the launcher from `appUrl`. `body` is the
 * page's own markup: the triggers it places.
 */
async function openHostPage(
  page: Page,
  origin: string,
  appUrl: string,
  body: string
): Promise<void> {
  const html = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>The bakery shop</title></head>
  <body>
    <h1>The bakery shop</h1>
    ${body}
    <script>
      window.__events = []
      for (const name of ['sovrium:form-ready', 'sovrium:form-submitted', 'sovrium:form-closed']) {
        window.addEventListener(name, (event) => window.__events.push({ type: name, detail: event.detail }))
      }
    </script>
    <script src="${appUrl}/forms/embed.js"></script>
  </body>
</html>`
  await page.route(`${origin}/**`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: html })
  )
  await page.goto(`${origin}/shop`)
}

interface LauncherEvent {
  readonly type: string
  readonly detail: unknown
}

/** The launcher events the host page has seen, of one type. */
const eventsOf = async (page: Page, type: string): Promise<readonly LauncherEvent[]> =>
  (
    (await page.evaluate(
      () => (window as unknown as { __events?: LauncherEvent[] }).__events ?? []
    )) as readonly LauncherEvent[]
  ).filter((event) => event.type === type)

/** The relative luminance of an sRGB colour given as 0–255 channels (WCAG 2.1). */
const relativeLuminance = (rgba: readonly number[]): number => {
  const [r, g, b] = rgba.map((value) => {
    const c = value / 255
    return c <= 0.039_28 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

/** The contrast of an opaque `edge` against `host`, both RGBA arrays; 1 when the edge is see-through. */
const contrastRatio = (edge: readonly number[], host: readonly number[]): number => {
  if ((edge[3] ?? 0) < 250) return 1
  const one = relativeLuminance(edge)
  const two = relativeLuminance(host)
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05)
}

/** The frame the launcher opened, by its mode. */
const embedFrame = (page: Page, mode: string) =>
  page.locator(`iframe[data-sovrium-embed-mode="${mode}"]`)

/**
 * Press Escape while the focus may be inside the popup's frame, which the key
 * closes. The key goes down, the frame is gone, then the key comes up: the
 * frame's keydown removes the frame, and headless Chromium on Linux never
 * acknowledges a key released into a frame removed under it, so a plain
 * `keyboard.press` waits there forever while the page itself is fine.
 */
const pressEscapeClosingTheFrame = async (page: Page): Promise<void> => {
  await page.keyboard.down('Escape')
  await expect(embedFrame(page, 'popup')).toHaveCount(0)
  await page.keyboard.up('Escape')
}

/** Count the survey answers stored so far. */
const countAnswers = async (executeQuery: ExecuteQueryFn): Promise<unknown> =>
  (await executeQuery(`SELECT COUNT(*)::int AS count FROM survey_answers`)).count

test.describe('US-FORMS-EMBED-LAUNCHER: open a form over another website from a script', () => {
  // ============================================================================
  // @spec tests
  // ============================================================================

  test(
    "APP-FORMS-EMBED-LAUNCHER-001: an embeddable form's page names the operator's origin in frame-ancestors at both its addresses, while another form and the home page keep 'none' and DENY",
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: The bakery, with the shop's origin named
      await bootWithShopNamed(startServerWithSchema)

      // WHEN: The survey is requested at its canonical address and at its path
      for (const address of ['/forms/customer-survey', '/survey']) {
        const answer = await request.get(address)

        // THEN: It may be framed by the app itself and by the shop, and by no one else
        expect(answer.status()).toBe(200)
        const csp = answer.headers()['content-security-policy'] ?? ''
        expect(csp).toContain(`frame-ancestors 'self' ${SHOP_ORIGIN}`)
        expect(csp).not.toContain("frame-ancestors 'none'")
        expect(answer.headers()['x-frame-options']).toBeUndefined()
      }

      // WHEN: The internal review, which does not opt in, and the home page are requested
      for (const address of ['/forms/internal-review', '/']) {
        const answer = await request.get(address)

        // THEN: Neither may be framed by anyone
        expect(answer.status()).toBe(200)
        expect(answer.headers()['content-security-policy']).toContain("frame-ancestors 'none'")
        expect(answer.headers()['content-security-policy']).not.toContain(SHOP_ORIGIN)
        expect(answer.headers()['x-frame-options']).toBe('DENY')
      }
    }
  )

  test(
    'APP-FORMS-EMBED-LAUNCHER-002: on a host page of a named origin, pressing a data-sovrium-form element opens the form in a popup, the answer is stored, and the host receives one submitted event carrying only the form name',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: The bakery, with the shop's origin named
      const { url } = await bootWithShopNamed(startServerWithSchema)

      // THEN: The launcher is a JavaScript file the app serves
      const launcher = await request.get('/forms/embed.js')
      expect(launcher.status()).toBe(200)
      expect(launcher.headers()['content-type']).toMatch(/javascript/)

      // GIVEN: The shop's page places a survey button
      await openHostPage(
        page,
        SHOP_ORIGIN,
        url,
        '<button data-sovrium-form="customer-survey" data-sovrium-mode="popup">Take the survey</button>'
      )

      // WHEN: A shopper presses it
      await page.getByRole('button', { name: 'Take the survey' }).click()

      // THEN: The survey opens in a dialog over the shop's page
      await expect(page.getByRole('dialog')).toBeVisible()
      await expect(embedFrame(page, 'popup')).toBeVisible()
      const survey = page.frameLocator('iframe[data-sovrium-embed-mode="popup"]')
      await expect(survey.getByRole('heading', { name: 'Customer survey 2026' })).toBeVisible()

      // WHEN: She answers it inside the dialog
      await survey.locator('input[name="email"]').fill('marie.leclerc@client.example')
      await survey.locator('input[name="rating"]').fill('5')
      await survey.locator('button[type="submit"]').click()

      // THEN: Her answer is stored by the app
      await expect.poll(async () => countAnswers(executeQuery)).toBe(1)

      // THEN: The shop learns the survey was answered, and nothing of the answer
      await expect.poll(async () => (await eventsOf(page, 'sovrium:form-submitted')).length).toBe(1)
      const [submitted] = await eventsOf(page, 'sovrium:form-submitted')
      expect(submitted?.detail).toEqual({ form: 'customer-survey' })
      expect(JSON.stringify(submitted?.detail)).not.toContain('marie.leclerc')
    }
  )

  test(
    'APP-FORMS-EMBED-LAUNCHER-003: slider, popover, side-tab and full-page each open the form in a frame of that shape, and the side tab and the popover draw their own triggers',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The shop's page, with a side tab and a popover placed, and the
      // launcher's API for the other two shapes
      const { url } = await bootWithShopNamed(startServerWithSchema)
      await page.setViewportSize({ width: 1280, height: 800 })
      await openHostPage(
        page,
        SHOP_ORIGIN,
        url,
        `<div data-sovrium-form="customer-survey" data-sovrium-mode="side-tab" data-sovrium-label="Feedback"></div>
         <div data-sovrium-form="customer-survey" data-sovrium-mode="popover" data-sovrium-label="Questions?"></div>`
      )
      const viewport = { width: 1280, height: 800 }

      // WHEN: The page has loaded, before anything is pressed
      // THEN: The side tab and the popover have drawn their triggers
      await expect(page.getByRole('button', { name: 'Feedback' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Questions?' })).toBeVisible()

      // WHEN: The side tab is pressed
      await page.getByRole('button', { name: 'Feedback' }).click()

      // THEN: The survey opens in a panel along the right edge
      const sideTab = await embedFrame(page, 'side-tab').boundingBox()
      expect(sideTab).not.toBeNull()
      expect(Math.abs((sideTab?.x ?? 0) + (sideTab?.width ?? 0) - viewport.width)).toBeLessThan(2)
      await page.evaluate(() =>
        (window as unknown as { Sovrium: { forms: { close: () => void } } }).Sovrium.forms.close()
      )
      await expect(embedFrame(page, 'side-tab')).toHaveCount(0)

      // WHEN: The popover's round trigger is pressed
      await page.getByRole('button', { name: 'Questions?' }).click()

      // THEN: A small panel opens in the bottom-right corner
      const popover = await embedFrame(page, 'popover').boundingBox()
      expect(popover).not.toBeNull()
      expect((popover?.x ?? 0) + (popover?.width ?? 0)).toBeGreaterThan(viewport.width * 0.75)
      expect((popover?.y ?? 0) + (popover?.height ?? 0)).toBeGreaterThan(viewport.height * 0.75)
      expect(popover?.width ?? viewport.width).toBeLessThan(viewport.width * 0.5)
      await page.evaluate(() =>
        (window as unknown as { Sovrium: { forms: { close: () => void } } }).Sovrium.forms.close()
      )

      // WHEN: The slider is opened from code
      await page.evaluate(() =>
        (
          window as unknown as {
            Sovrium: { forms: { open: (name: string, options: { mode: string }) => void } }
          }
        ).Sovrium.forms.open('customer-survey', { mode: 'slider' })
      )

      // THEN: It sits along the right edge
      const slider = await embedFrame(page, 'slider').boundingBox()
      expect(slider).not.toBeNull()
      expect(Math.abs((slider?.x ?? 0) + (slider?.width ?? 0) - viewport.width)).toBeLessThan(2)
      expect(slider?.width ?? viewport.width).toBeLessThan(viewport.width)
      await page.evaluate(() =>
        (window as unknown as { Sovrium: { forms: { close: () => void } } }).Sovrium.forms.close()
      )

      // WHEN: The full page is opened from code
      await page.evaluate(() =>
        (
          window as unknown as {
            Sovrium: { forms: { open: (name: string, options: { mode: string }) => void } }
          }
        ).Sovrium.forms.open('customer-survey', { mode: 'full-page' })
      )

      // THEN: It covers the window, and shows the survey
      const fullPage = await embedFrame(page, 'full-page').boundingBox()
      expect(fullPage?.width ?? 0).toBeGreaterThanOrEqual(viewport.width - 2)
      expect(fullPage?.height ?? 0).toBeGreaterThanOrEqual(viewport.height - 2)
      await expect(
        page
          .frameLocator('iframe[data-sovrium-embed-mode="full-page"]')
          .getByRole('heading', { name: 'Customer survey 2026' })
      ).toBeVisible()
    }
  )

  test(
    'APP-FORMS-EMBED-LAUNCHER-004: Sovrium.forms.open raises form-ready once the form is drawn; close(), Escape and the close button each remove the frame and raise form-closed; an unknown mode opens nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The shop's page with the launcher loaded and no trigger placed
      const { url } = await bootWithShopNamed(startServerWithSchema)
      await openHostPage(page, SHOP_ORIGIN, url, '<p>Fresh bread every morning.</p>')
      const open = (mode: string) =>
        page.evaluate(
          (m) =>
            (
              window as unknown as {
                Sovrium: { forms: { open: (name: string, options: { mode: string }) => void } }
              }
            ).Sovrium.forms.open('customer-survey', { mode: m }),
          mode
        )

      // WHEN: The shop opens the survey from code
      await open('popup')

      // THEN: The frame is there, and the ready event follows once the survey is drawn
      await expect(embedFrame(page, 'popup')).toBeVisible()
      await expect.poll(async () => (await eventsOf(page, 'sovrium:form-ready')).length).toBe(1)
      expect((await eventsOf(page, 'sovrium:form-ready'))[0]?.detail).toEqual({
        form: 'customer-survey',
      })

      // WHEN: The shop closes it from code
      await page.evaluate(() =>
        (window as unknown as { Sovrium: { forms: { close: () => void } } }).Sovrium.forms.close()
      )

      // THEN: The frame is gone, and the closed event is raised
      await expect(embedFrame(page, 'popup')).toHaveCount(0)
      await expect.poll(async () => (await eventsOf(page, 'sovrium:form-closed')).length).toBe(1)

      // WHEN: It is opened again and the shopper presses Escape
      await open('popup')
      await expect(embedFrame(page, 'popup')).toBeVisible()
      await page.keyboard.press('Escape')

      // THEN: The frame is gone, and a second closed event is raised
      await expect(embedFrame(page, 'popup')).toHaveCount(0)
      await expect.poll(async () => (await eventsOf(page, 'sovrium:form-closed')).length).toBe(2)

      // WHEN: It is opened again and the shopper presses the close button
      await open('popup')
      await expect(embedFrame(page, 'popup')).toBeVisible()
      await page.getByRole('button', { name: /close/i }).click()

      // THEN: The frame is gone, and a third closed event is raised
      await expect(embedFrame(page, 'popup')).toHaveCount(0)
      await expect.poll(async () => (await eventsOf(page, 'sovrium:form-closed')).length).toBe(3)

      // WHEN: The shop asks for a shape the launcher does not know
      await open('banner')

      // THEN: Nothing opens
      await expect(page.locator('iframe')).toHaveCount(0)
      expect(await eventsOf(page, 'sovrium:form-ready')).toHaveLength(3)
    }
  )

  test(
    'APP-FORMS-EMBED-LAUNCHER-005: a host page of an origin not named gets a frame with no form, and so does a named origin opening a form that does not opt in; neither can file a submission',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The bakery, with only the shop's origin named
      const { url } = await bootWithShopNamed(startServerWithSchema)
      const surveyFrame = () => page.frameLocator('iframe[data-sovrium-embed-mode="popup"]')

      // WHEN (control): The shop opens the survey
      await openHostPage(
        page,
        SHOP_ORIGIN,
        url,
        '<button data-sovrium-form="customer-survey">Take the survey</button>'
      )
      await page.getByRole('button', { name: 'Take the survey' }).click()

      // THEN: The survey is drawn in the frame
      await expect(surveyFrame().locator('input[name="email"]')).toBeVisible()

      // WHEN: The shop opens the internal review, which does not opt in
      await page.goto(`${SHOP_ORIGIN}/shop`)
      const reviewAnswer = page.waitForResponse((answer) =>
        answer.url().endsWith('/forms/internal-review')
      )
      await page.evaluate(() =>
        (
          window as unknown as {
            Sovrium: { forms: { open: (name: string, options: { mode: string }) => void } }
          }
        ).Sovrium.forms.open('internal-review', { mode: 'popup' })
      )

      // THEN: The review refuses every framing site, and the frame shows no form
      expect((await reviewAnswer).headers()['content-security-policy']).toContain(
        "frame-ancestors 'none'"
      )
      await expect(surveyFrame().locator('input[name="email"]')).toHaveCount(0)

      // WHEN: A look-alike site the operator did not name opens the survey
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      const surveyAnswer = page.waitForResponse((answer) =>
        answer.url().endsWith('/forms/customer-survey')
      )
      await openHostPage(
        page,
        STRANGER_ORIGIN,
        url,
        '<button data-sovrium-form="customer-survey">Take the survey</button>'
      )
      await page.getByRole('button', { name: 'Take the survey' }).click()

      // THEN: The survey names only the shop, and the look-alike's frame shows no form
      expect((await surveyAnswer).headers()['content-security-policy']).not.toContain(
        STRANGER_ORIGIN
      )
      await expect(surveyFrame().locator('input[name="email"]')).toHaveCount(0)

      // THEN: Nothing was stored through either refused frame
      expect(await countAnswers(executeQuery)).toBe(0)
    }
  )

  test(
    'APP-FORMS-EMBED-LAUNCHER-006: a look-alike submitted message posted by a script of the host page raises no event, while the real answer raises exactly one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The shop's page with the survey button and the launcher loaded
      const { url } = await bootWithShopNamed(startServerWithSchema)
      await openHostPage(
        page,
        SHOP_ORIGIN,
        url,
        '<button data-sovrium-form="customer-survey">Take the survey</button>'
      )

      // WHEN: A script of the shop's page posts messages shaped like the survey's
      await page.getByRole('button', { name: 'Take the survey' }).click()
      await expect(embedFrame(page, 'popup')).toBeVisible()
      await page.evaluate(() => {
        const lookAlikes = [
          { sovrium: 'form-submitted', form: 'customer-survey' },
          { type: 'sovrium:form-submitted', form: 'customer-survey' },
          { type: 'sovrium:form-submitted', detail: { form: 'customer-survey' } },
          'sovrium:form-submitted',
        ]
        for (const message of lookAlikes) window.postMessage(message, '*')
      })

      // THEN: No submitted event is raised
      await expect
        .poll(async () => (await eventsOf(page, 'sovrium:form-submitted')).length, {
          intervals: [250, 250, 250, 250],
          timeout: 1500,
        })
        .toBe(0)

      // WHEN: The shopper really answers the survey
      const survey = page.frameLocator('iframe[data-sovrium-embed-mode="popup"]')
      await survey.locator('input[name="email"]').fill('paul.renard@client.example')
      await survey.locator('button[type="submit"]').click()
      await expect.poll(async () => countAnswers(executeQuery)).toBe(1)

      // THEN: Exactly one submitted event is raised, for the real answer
      await expect.poll(async () => (await eventsOf(page, 'sovrium:form-submitted')).length).toBe(1)
    }
  )

  test(
    'APP-FORMS-EMBED-LAUNCHER-007: embed.enabled on a form that asks for a sign-in, or that has an access.password, is refused when the config is read, naming the form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: The survey, embeddable, made to ask for a sign-in
      const gatedSurvey = (access: {
        readonly require: 'all' | 'authenticated'
        readonly password?: string
      }) => ({
        ...embedApp,
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        env: [{ key: 'SURVEY_PASSWORD', description: 'Survey password', required: true }],
        forms: [
          {
            ...internalReviewForm,
            id: 1,
            name: 'customer-survey',
            embed: { enabled: true },
            access,
          },
        ],
      })

      // WHEN: The config is read
      // THEN: It is refused, naming the form
      await expect(
        startServerWithSchema(gatedSurvey({ require: 'authenticated' }), {
          env: { SURVEY_PASSWORD: 'croissant-hour-9' },
        })
      ).rejects.toThrow(/customer-survey[\s\S]*embed\.enabled needs a form everyone may answer/)

      // GIVEN: The survey, embeddable, behind a shared password

      // WHEN: The config is read
      // THEN: The same refusal
      await expect(
        startServerWithSchema(gatedSurvey({ require: 'all', password: '$env.SURVEY_PASSWORD' }), {
          env: { SURVEY_PASSWORD: 'croissant-hour-9' },
        })
      ).rejects.toThrow(/customer-survey[\s\S]*embed\.enabled needs a form everyone may answer/)

      // GIVEN (control): The embeddable survey open to everyone
      await startServerWithSchema(embedApp)

      // THEN: It boots and is served
      expect((await request.get('/forms/customer-survey')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-EMBED-LAUNCHER-008: a SOVRIUM_FORM_EMBED_ORIGINS entry with a path, a wildcard or a keyword refuses the start, naming the variable and the entry',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: The operator names an origin with a path, a wildcard, and a keyword
      // WHEN: The config is read
      for (const entry of ['https://shop.example.com/survey', 'https://*.example.com', "'self'"]) {
        // THEN: The start is refused, naming the variable and the entry
        await expect(
          startServerWithSchema(embedApp, {
            mode: 'spawn',
            env: { SOVRIUM_FORM_EMBED_ORIGINS: `${SHOP_ORIGIN} ${entry}` },
          })
        ).rejects.toThrow(
          new RegExp(
            `SOVRIUM_FORM_EMBED_ORIGINS[\\s\\S]*${entry.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`
          )
        )
      }

      // GIVEN (control): Only well-formed origins
      await startServerWithSchema(embedApp, {
        mode: 'spawn',
        env: { SOVRIUM_FORM_EMBED_ORIGINS: `${SHOP_ORIGIN} https://www.example.com` },
      })

      // THEN: The app starts
      expect((await request.get('/forms/customer-survey')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-EMBED-LAUNCHER-009: on a host page of another site, a multi-step form opened by the launcher keeps the earlier steps: the record holds every step’s answer',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The bakery's two-step tasting survey, embeddable, with the
      // market's origin named: a site of its own, not the app's
      const { url } = await bootCrossSite(startServerWithSchema)
      expectAnotherSite(url)
      await openHostPage(
        page,
        MARKET_ORIGIN,
        url,
        '<button data-sovrium-form="tasting-survey">Rate our bread</button>'
      )

      // WHEN: A shopper opens it, answers the first step and goes on
      await page.getByRole('button', { name: 'Rate our bread' }).click()
      const survey = page.frameLocator('iframe[data-sovrium-embed-mode="popup"]')
      await survey.locator('input[name="email"]').fill('anne.morel@client.example')
      await survey.getByRole('button', { name: 'Next' }).click()

      // WHEN: She answers the second step and submits
      await survey.locator('textarea[name="comment"]').fill('The rye was perfect')
      await survey.locator('button[type="submit"]').click()

      // THEN: The record holds her answers from both steps
      await expect
        .poll(async () => (await executeQuery(`SELECT email, comment FROM tasting_answers`)).rows)
        .toEqual([{ email: 'anne.morel@client.example', comment: 'The rye was perfect' }])

      // THEN: The market hears of it once, and nothing of the answer
      await expect.poll(async () => (await eventsOf(page, 'sovrium:form-submitted')).length).toBe(1)
      expect((await eventsOf(page, 'sovrium:form-submitted'))[0]?.detail).toEqual({
        form: 'tasting-survey',
      })
    }
  )

  test(
    'APP-FORMS-EMBED-LAUNCHER-010: on a host page of another site, a form taking one answer per browser marks the browser for that site: reopened there it shows the notice, and the marker is an HTTP-only partitioned cookie',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The bakery's bread vote, one answer per browser, embeddable, with
      // the market's origin named: a site of its own, not the app's
      const { url } = await bootCrossSite(startServerWithSchema)
      expectAnotherSite(url)
      const voteButton = '<button data-sovrium-form="bread-vote">Vote for your bread</button>'
      await openHostPage(page, MARKET_ORIGIN, url, voteButton)

      // WHEN: A shopper votes in the popup
      await page.getByRole('button', { name: 'Vote for your bread' }).click()
      const vote = page.frameLocator('iframe[data-sovrium-embed-mode="popup"]')
      await vote.locator('input[name="email"]').fill('anne.morel@client.example')
      await vote.locator('button[type="submit"]').click()
      await expect
        .poll(async () => (await executeQuery(`SELECT COUNT(*)::int AS count FROM votes`)).count)
        .toBe(1)

      // THEN: Her browser keeps a marker out of reach of scripts, sent to the
      // app from a frame on another site
      const marker = (await page.context().cookies(url)).filter((c) => c.name.includes('bread'))
      expect(marker).toHaveLength(1)
      expect(marker[0]?.httpOnly).toBe(true)
      expect(marker[0]?.secure).toBe(true)
      expect(marker[0]?.sameSite).toBe('None')
      expect(marker[0]?.value ?? '').not.toContain('anne.morel')

      // WHEN: She comes back to the market's page and opens the vote again
      await openHostPage(page, MARKET_ORIGIN, url, voteButton)
      await page.getByRole('button', { name: 'Vote for your bread' }).click()

      // THEN: The frame shows the notice, with nothing to fill
      await expect(vote.getByText(/already answered/i)).toBeVisible()
      await expect(vote.locator('input[name="email"]')).toHaveCount(0)
      expect((await executeQuery(`SELECT COUNT(*)::int AS count FROM votes`)).count).toBe(1)
    }
  )

  test(
    'APP-FORMS-EMBED-LAUNCHER-011: a data-sovrium-form value that is not a form name, a parent path, an absolute address or capitals, opens nothing, while a form name opens its frame',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The shop's page, with triggers whose values are no form's name
      const { url } = await bootWithShopNamed(startServerWithSchema)
      await openHostPage(
        page,
        SHOP_ORIGIN,
        url,
        `<button data-sovrium-form="..">Parent</button>
         <button data-sovrium-form="https://evil.example/forms/customer-survey">Elsewhere</button>
         <button data-sovrium-form="Customer-Survey">Capitals</button>
         <button data-sovrium-form="customer-survey">Take the survey</button>`
      )

      for (const label of ['Parent', 'Elsewhere', 'Capitals']) {
        // WHEN: A shopper presses one of them
        await page.getByRole('button', { name: label }).click()

        // THEN: No frame opens
        await expect(page.locator('iframe')).toHaveCount(0)
      }

      // WHEN: The script is asked for the same values from code
      for (const name of ['..', '../_admin', 'https://evil.example/', 'CUSTOMER-SURVEY']) {
        await page.evaluate(
          (n) =>
            (
              window as unknown as {
                Sovrium: { forms: { open: (name: string, options: { mode: string }) => void } }
              }
            ).Sovrium.forms.open(n, { mode: 'popup' }),
          name
        )

        // THEN: No frame opens
        await expect(page.locator('iframe')).toHaveCount(0)
      }

      // WHEN (control): The shopper presses the survey's own trigger
      await page.getByRole('button', { name: 'Take the survey' }).click()

      // THEN: Its frame opens, pointing at the survey
      await expect(embedFrame(page, 'popup')).toHaveAttribute(
        'src',
        new RegExp(`^${url.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}/forms/customer-survey`)
      )
    }
  )

  test(
    'APP-FORMS-EMBED-LAUNCHER-012: the popup is named after the form’s title, the frame too, Tab never leaves the dialog for the host page, and the launcher’s own words follow the host page’s language, while the host’s events still carry only the form name',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The shop's page, written in English, with a survey button and a popover drawn by the launcher
      const { url } = await bootWithShopNamed(startServerWithSchema)
      await openHostPage(
        page,
        SHOP_ORIGIN,
        url,
        `<button data-sovrium-form="customer-survey" data-sovrium-mode="popup">Take the survey</button>
         <a href="/delivery">Delivery times</a>`
      )

      // WHEN: A shopper opens the survey and it is drawn
      await page.getByRole('button', { name: 'Take the survey' }).click()
      await expect.poll(async () => (await eventsOf(page, 'sovrium:form-ready')).length).toBe(1)

      // THEN: The dialog and its frame are named after the form's title, not its name
      const dialog = page.getByRole('dialog', { name: 'Customer survey 2026' })
      await expect(dialog).toBeVisible()
      await expect(embedFrame(page, 'popup')).toHaveAttribute('title', 'Customer survey 2026')
      await expect(dialog.getByRole('button', { name: 'Close' })).toBeVisible()

      // THEN: The host still hears the form's name only
      const [ready] = await eventsOf(page, 'sovrium:form-ready')
      expect(ready?.detail).toEqual({ form: 'customer-survey' })

      // WHEN: She moves through the dialog with Tab, past the survey's last control and back round
      await dialog.getByRole('button', { name: 'Close' }).focus()
      for (let press = 1; press <= 12; press += 1) {
        await page.keyboard.press('Tab')

        // THEN: The focus is always inside the dialog: its close button or its frame
        const inside = await page.evaluate(() => {
          const active = document.activeElement
          return active !== null && active.closest('[role="dialog"]') !== null
        })
        expect(inside, `after ${press} Tab presses the focus stays in the dialog`).toBe(true)
      }

      // AND: Shift+Tab from the close button stays inside it too
      await dialog.getByRole('button', { name: 'Close' }).focus()
      await page.keyboard.press('Shift+Tab')
      expect(
        await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null)
      ).toBe(true)

      // GIVEN: The same shop's page written in French, with a popover left to its default label
      const french = `<!doctype html>
<html lang="fr">
  <head><meta charset="utf-8" /><title>La boulangerie</title></head>
  <body>
    <h1>La boulangerie</h1>
    <div data-sovrium-form="customer-survey" data-sovrium-mode="popover"></div>
    <script src="${url}/forms/embed.js"></script>
  </body>
</html>`
      await page.route(`${SHOP_ORIGIN}/boutique`, (route) =>
        route.fulfill({ status: 200, contentType: 'text/html', body: french })
      )
      await page.goto(`${SHOP_ORIGIN}/boutique`)

      // THEN: The launcher's trigger is worded in French
      await expect(page.getByRole('button', { name: 'Ouvrir le formulaire' })).toBeVisible()

      // WHEN: A shopper opens it
      await page.getByRole('button', { name: 'Ouvrir le formulaire' }).click()

      // THEN: The close button is worded in French
      await expect(page.getByRole('button', { name: 'Fermer' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-EMBED-LAUNCHER-013: the side tab and the popover the launcher draws keep an edge of at least 3:1 against a dark host page and a light one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The bakery, with the shop's origin named
      const { url } = await bootWithShopNamed(startServerWithSchema)

      for (const background of ['#111111', '#ffffff']) {
        // WHEN: The shop's page, painted this colour, places a side tab and a popover
        await openHostPage(
          page,
          SHOP_ORIGIN,
          url,
          `<style>html, body { background: ${background}; color: ${background === '#111111' ? '#eeeeee' : '#111111'} }</style>
           <div data-sovrium-form="customer-survey" data-sovrium-mode="side-tab" data-sovrium-label="Feedback"></div>
           <div data-sovrium-form="customer-survey" data-sovrium-mode="popover" data-sovrium-label="Questions?"></div>`
        )

        for (const label of ['Feedback', 'Questions?']) {
          const trigger = page.getByRole('button', { name: label })
          await expect(trigger).toBeVisible()

          // THEN: Its fill, border, outline or ring stands out from the page at 3:1 or more
          const [host, ...edges] = await trigger.evaluate((element, hostColour) => {
            const style = getComputedStyle(element)
            const colours = [hostColour, style.backgroundColor]
            if (parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none')
              colours.push(style.borderTopColor)
            if (parseFloat(style.outlineWidth) > 0 && style.outlineStyle !== 'none')
              colours.push(style.outlineColor)
            colours.push(
              ...(style.boxShadow.match(/(rgba?|oklch|oklab|hsla?)\([^)]*\)|#[0-9a-f]{3,8}/gi) ??
                [])
            )
            const canvas = document.createElement('canvas')
            canvas.width = 1
            canvas.height = 1
            const context = canvas.getContext('2d')!
            return colours.map((colour) => {
              context.clearRect(0, 0, 1, 1)
              context.fillStyle = colour
              context.fillRect(0, 0, 1, 1)
              return Array.from(context.getImageData(0, 0, 1, 1).data)
            })
          }, background)
          const ratio = Math.max(...edges.map((edge) => contrastRatio(edge, host!)))
          expect(ratio, `${label} on ${background}`).toBeGreaterThanOrEqual(3)
        }
      }
    }
  )

  test(
    'APP-FORMS-EMBED-LAUNCHER-014: the popup’s focus sentinel is hidden from assistive technology, so its only controls a screen reader meets are the close button and the frame, and focusing it hands the focus back to Close',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The shop's page with a survey button, the shop's origin named
      const { url } = await bootWithShopNamed(startServerWithSchema)
      await openHostPage(
        page,
        SHOP_ORIGIN,
        url,
        `<button data-sovrium-form="customer-survey" data-sovrium-mode="popup">Take the survey</button>`
      )

      // WHEN: A shopper opens the survey and it is drawn
      await page.getByRole('button', { name: 'Take the survey' }).click()
      await expect.poll(async () => (await eventsOf(page, 'sovrium:form-ready')).length).toBe(1)
      const dialog = page.getByRole('dialog', { name: 'Customer survey 2026' })
      await expect(dialog).toBeVisible()

      // THEN: Of the dialog's focusable elements, only the close button and the frame are
      // exposed to assistive technology; the one Tab stop left is hidden from it
      const stops = await dialog.evaluate((element) =>
        Array.from(element.querySelectorAll<HTMLElement>('*'))
          .filter((node) => node.tabIndex >= 0)
          .map((node) => ({
            tag: node.tagName.toLowerCase(),
            hidden: node.closest('[aria-hidden="true"]') !== null,
          }))
      )
      expect(stops.filter((stop) => !stop.hidden).map((stop) => stop.tag)).toEqual([
        'button',
        'iframe',
      ])
      expect(stops.filter((stop) => stop.hidden)).toHaveLength(1)

      // WHEN: The focus reaches that hidden stop, as Tab from the frame's last control does
      await dialog.locator('[aria-hidden="true"][tabindex="0"]').focus()

      // THEN: It hands the focus back to Close
      await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused()
    }
  )

  test(
    'APP-FORMS-EMBED-LAUNCHER-015: the frame the launcher opens delegates the microphone as it delegates the location, so a voice recorder on a form opened over another site records there',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the bakery's voice feedback, an embeddable form whose voice note
      // question offers a recorder, the shop's origin named. The `chromium`
      // project feeds a fake microphone, so only the frame's delegation decides.
      const { url } = await startServerWithSchema(voiceFeedbackApp, {
        mode: 'spawn',
        env: { SOVRIUM_FORM_EMBED_ORIGINS: SHOP_ORIGIN },
      })
      await openHostPage(
        page,
        SHOP_ORIGIN,
        url,
        `<button data-sovrium-form="voice-feedback" data-sovrium-mode="popup">Leave a voice note</button>`
      )

      // WHEN: a shopper opens the voice feedback on the shop's page
      await page.getByRole('button', { name: 'Leave a voice note' }).click()
      const frame = embedFrame(page, 'popup')
      await expect(frame).toBeVisible()

      // THEN: the frame delegates the microphone, and still the location
      await expect(frame).toHaveAttribute('allow', /microphone/)
      await expect(frame).toHaveAttribute('allow', /geolocation/)

      // WHEN: she presses Record inside the frame
      const feedback = page.frameLocator('iframe[data-sovrium-embed-mode="popup"]')
      await feedback.getByTestId('record-audio-voice_note').click()

      // THEN: the recorder runs: its elapsed time moves, and no microphone error is shown
      await expect(feedback.getByTestId('recording-elapsed-voice_note')).toHaveText(/^0:0[1-9]$/)
      await expect(feedback.getByTestId('record-audio-error-voice_note')).toHaveCount(0)
      await feedback.getByTestId('stop-recording-voice_note').click()

      // AND (control): the form page inside the frame grants the microphone to
      // itself, while the survey, which asks for no recording, keeps it denied
      const voicePage = await page.request.get(`${url}/forms/voice-feedback`)
      expect(voicePage.headers()['permissions-policy']).toContain('microphone=(self)')
      const surveyPage = await page.request.get(`${url}/forms/customer-survey`)
      expect(surveyPage.headers()['permissions-policy']).toContain('microphone=()')
    }
  )

  // ============================================================================
  // @regression test
  // ============================================================================

  test(
    "APP-FORMS-EMBED-LAUNCHER-REGRESSION: a survey opts in, the operator names the shop's origin, and the shop's visitors answer it in a popup while every other site and form stays unframeable",
    { tag: ['@regression', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      let appUrl = ''

      // One spawned boot with the shop's origin named serves every runtime step.
      await test.step('APP-FORMS-EMBED-LAUNCHER-001: only the opted-in form names the shop in frame-ancestors', async () => {
        appUrl = (await bootWithShopNamed(startServerWithSchema)).url
        const survey = await request.get('/survey')
        expect(survey.headers()['content-security-policy']).toContain(
          `frame-ancestors 'self' ${SHOP_ORIGIN}`
        )
        expect(survey.headers()['x-frame-options']).toBeUndefined()
        const review = await request.get('/forms/internal-review')
        expect(review.headers()['content-security-policy']).toContain("frame-ancestors 'none'")
        expect(review.headers()['x-frame-options']).toBe('DENY')
      })

      await test.step('APP-FORMS-EMBED-LAUNCHER-006: a look-alike message raises no event', async () => {
        await openHostPage(
          page,
          SHOP_ORIGIN,
          appUrl,
          '<button data-sovrium-form="customer-survey">Take the survey</button>'
        )
        await page.evaluate(() =>
          window.postMessage({ type: 'sovrium:form-submitted', form: 'customer-survey' }, '*')
        )
        await expect
          .poll(async () => (await eventsOf(page, 'sovrium:form-submitted')).length, {
            timeout: 1500,
          })
          .toBe(0)
      })

      await test.step('APP-FORMS-EMBED-LAUNCHER-002: the shopper answers in a popup and the shop hears of it', async () => {
        await page.getByRole('button', { name: 'Take the survey' }).click()
        const survey = page.frameLocator('iframe[data-sovrium-embed-mode="popup"]')
        await survey.locator('input[name="email"]').fill('marie.leclerc@client.example')
        await survey.locator('button[type="submit"]').click()
        await expect.poll(async () => countAnswers(executeQuery)).toBe(1)
        await expect
          .poll(async () => (await eventsOf(page, 'sovrium:form-submitted')).length)
          .toBe(1)
        expect((await eventsOf(page, 'sovrium:form-submitted'))[0]?.detail).toEqual({
          form: 'customer-survey',
        })
      })

      await test.step('APP-FORMS-EMBED-LAUNCHER-004: Escape closes the frame and raises form-closed', async () => {
        // The focus is inside the frame, on the survey's submit button.
        await pressEscapeClosingTheFrame(page)
        await expect(embedFrame(page, 'popup')).toHaveCount(0)
        await expect.poll(async () => (await eventsOf(page, 'sovrium:form-closed')).length).toBe(1)
      })

      await test.step('APP-FORMS-EMBED-LAUNCHER-012: the popup is named after the title and keeps Tab inside it', async () => {
        await openHostPage(
          page,
          SHOP_ORIGIN,
          appUrl,
          `<button data-sovrium-form="customer-survey" data-sovrium-mode="popup">Take the survey</button>
           <a href="/delivery">Delivery times</a>`
        )
        await page.getByRole('button', { name: 'Take the survey' }).click()
        await expect.poll(async () => (await eventsOf(page, 'sovrium:form-ready')).length).toBe(1)
        const dialog = page.getByRole('dialog', { name: 'Customer survey 2026' })
        await expect(embedFrame(page, 'popup')).toHaveAttribute('title', 'Customer survey 2026')
        expect((await eventsOf(page, 'sovrium:form-ready'))[0]?.detail).toEqual({
          form: 'customer-survey',
        })
        await dialog.getByRole('button', { name: 'Close' }).focus()
        for (let press = 1; press <= 12; press += 1) {
          await page.keyboard.press('Tab')
          expect(
            await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null),
            `Tab ${press}`
          ).toBe(true)
        }
        await pressEscapeClosingTheFrame(page)
      })

      await test.step('APP-FORMS-EMBED-LAUNCHER-014: the focus sentinel is hidden from assistive technology and hands the focus to Close', async () => {
        await openHostPage(
          page,
          SHOP_ORIGIN,
          appUrl,
          `<button data-sovrium-form="customer-survey" data-sovrium-mode="popup">Take the survey</button>`
        )
        await page.getByRole('button', { name: 'Take the survey' }).click()
        await expect.poll(async () => (await eventsOf(page, 'sovrium:form-ready')).length).toBe(1)
        const dialog = page.getByRole('dialog', { name: 'Customer survey 2026' })
        const exposed = await dialog.evaluate((element) =>
          Array.from(element.querySelectorAll<HTMLElement>('*'))
            .filter((node) => node.tabIndex >= 0 && node.closest('[aria-hidden="true"]') === null)
            .map((node) => node.tagName.toLowerCase())
        )
        expect(exposed).toEqual(['button', 'iframe'])
        await dialog.locator('[aria-hidden="true"][tabindex="0"]').focus()
        await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused()
        await page.keyboard.press('Escape')
      })

      await test.step('APP-FORMS-EMBED-LAUNCHER-013: the triggers keep a 3:1 edge on a dark page', async () => {
        await openHostPage(
          page,
          SHOP_ORIGIN,
          appUrl,
          `<style>html, body { background: #111111 }</style>
           <div data-sovrium-form="customer-survey" data-sovrium-mode="popover" data-sovrium-label="Questions?"></div>`
        )
        const shadow = await page
          .getByRole('button', { name: 'Questions?' })
          .evaluate((element) => getComputedStyle(element).boxShadow)
        expect(shadow).toContain('rgb(255, 255, 255)')
      })

      await test.step('APP-FORMS-EMBED-LAUNCHER-011: a value that is no form name opens nothing', async () => {
        await openHostPage(
          page,
          SHOP_ORIGIN,
          appUrl,
          `<button data-sovrium-form="..">Parent</button>
           <button data-sovrium-form="https://evil.example/forms/customer-survey">Elsewhere</button>`
        )
        await page.getByRole('button', { name: 'Parent' }).click()
        await page.getByRole('button', { name: 'Elsewhere' }).click()
        await expect(page.locator('iframe')).toHaveCount(0)
      })

      await test.step('APP-FORMS-EMBED-LAUNCHER-003: the slider sits along the right edge', async () => {
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.evaluate(() =>
          (
            window as unknown as {
              Sovrium: { forms: { open: (name: string, options: { mode: string }) => void } }
            }
          ).Sovrium.forms.open('customer-survey', { mode: 'slider' })
        )
        const slider = await embedFrame(page, 'slider').boundingBox()
        expect(Math.abs((slider?.x ?? 0) + (slider?.width ?? 0) - 1280)).toBeLessThan(2)
      })

      await test.step('APP-FORMS-EMBED-LAUNCHER-005: a site the operator did not name gets an empty frame', async () => {
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await openHostPage(
          page,
          STRANGER_ORIGIN,
          appUrl,
          '<button data-sovrium-form="customer-survey">Take the survey</button>'
        )
        await page.getByRole('button', { name: 'Take the survey' }).click()
        await expect(
          page
            .frameLocator('iframe[data-sovrium-embed-mode="popup"]')
            .locator('input[name="email"]')
        ).toHaveCount(0)
        expect(await countAnswers(executeQuery)).toBe(1)
      })

      // One spawned boot of the bakery with its voice feedback form: the recorder runs inside the frame.
      await test.step('APP-FORMS-EMBED-LAUNCHER-015: the frame delegates the microphone, so a recorder inside it records', async () => {
        const voice = await startServerWithSchema(voiceFeedbackApp, {
          mode: 'spawn',
          env: { SOVRIUM_FORM_EMBED_ORIGINS: SHOP_ORIGIN },
        })
        await openHostPage(
          page,
          SHOP_ORIGIN,
          voice.url,
          `<button data-sovrium-form="voice-feedback" data-sovrium-mode="popup">Leave a voice note</button>`
        )
        await page.getByRole('button', { name: 'Leave a voice note' }).click()
        const frame = embedFrame(page, 'popup')
        await expect(frame).toHaveAttribute('allow', /microphone/)
        await expect(frame).toHaveAttribute('allow', /geolocation/)
        const feedback = page.frameLocator('iframe[data-sovrium-embed-mode="popup"]')
        await feedback.getByTestId('record-audio-voice_note').click()
        await expect(feedback.getByTestId('recording-elapsed-voice_note')).toHaveText(/^0:0[1-9]$/)
        await expect(feedback.getByTestId('record-audio-error-voice_note')).toHaveCount(0)
        await feedback.getByTestId('stop-recording-voice_note').click()
        const voicePage = await page.request.get(`${voice.url}/forms/voice-feedback`)
        expect(voicePage.headers()['permissions-policy']).toContain('microphone=(self)')
        const surveyPage = await page.request.get(`${voice.url}/forms/customer-survey`)
        expect(surveyPage.headers()['permissions-policy']).toContain('microphone=()')
      })

      // One spawned boot with the market's origin named: a site other than the app's.
      await test.step('APP-FORMS-EMBED-LAUNCHER-009: a multi-step embed on another site keeps its earlier steps', async () => {
        appUrl = (
          await startServerWithSchema(crossSiteApp, {
            mode: 'spawn',
            env: { SOVRIUM_FORM_EMBED_ORIGINS: MARKET_ORIGIN },
            freshDatabase: true,
          })
        ).url
        expectAnotherSite(appUrl)
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await openHostPage(
          page,
          MARKET_ORIGIN,
          appUrl,
          '<button data-sovrium-form="tasting-survey">Rate our bread</button>'
        )
        await page.getByRole('button', { name: 'Rate our bread' }).click()
        const survey = page.frameLocator('iframe[data-sovrium-embed-mode="popup"]')
        await survey.locator('input[name="email"]').fill('anne.morel@client.example')
        await survey.getByRole('button', { name: 'Next' }).click()
        await survey.locator('textarea[name="comment"]').fill('The rye was perfect')
        await survey.locator('button[type="submit"]').click()
        await expect
          .poll(async () => (await executeQuery(`SELECT email, comment FROM tasting_answers`)).rows)
          .toEqual([{ email: 'anne.morel@client.example', comment: 'The rye was perfect' }])
        await expect
          .poll(async () => (await eventsOf(page, 'sovrium:form-submitted')).length)
          .toBe(1)
        expect((await eventsOf(page, 'sovrium:form-submitted'))[0]?.detail).toEqual({
          form: 'tasting-survey',
        })
      })

      await test.step('APP-FORMS-EMBED-LAUNCHER-010: a one-answer-per-browser embed on another site keeps a partitioned mark', async () => {
        const voteButton = '<button data-sovrium-form="bread-vote">Vote for your bread</button>'
        await openHostPage(page, MARKET_ORIGIN, appUrl, voteButton)
        await page.getByRole('button', { name: 'Vote for your bread' }).click()
        const vote = page.frameLocator('iframe[data-sovrium-embed-mode="popup"]')
        await vote.locator('input[name="email"]').fill('anne.morel@client.example')
        await vote.locator('button[type="submit"]').click()
        await expect
          .poll(async () => (await executeQuery(`SELECT COUNT(*)::int AS count FROM votes`)).count)
          .toBe(1)
        const marker = (await page.context().cookies(appUrl)).filter((c) =>
          c.name.includes('bread')
        )
        expect(marker.map((c) => [c.httpOnly, c.secure, c.sameSite])).toEqual([
          [true, true, 'None'],
        ])
        await openHostPage(page, MARKET_ORIGIN, appUrl, voteButton)
        await page.getByRole('button', { name: 'Vote for your bread' }).click()
        await expect(vote.getByText(/already answered/i)).toBeVisible()
        await expect(vote.locator('input[name="email"]')).toHaveCount(0)
      })

      // Boot refusals, last, so they cannot disturb the steps above.
      await test.step('APP-FORMS-EMBED-LAUNCHER-007: an embeddable form behind a sign-in refuses the boot', async () => {
        await expect(
          startServerWithSchema({
            ...embedApp,
            auth: { strategies: [{ type: 'emailAndPassword' as const }] },
            forms: [
              {
                ...internalReviewForm,
                id: 1,
                name: 'customer-survey',
                embed: { enabled: true },
                access: { require: 'authenticated' as const },
              },
            ],
          })
        ).rejects.toThrow(/embed\.enabled needs a form everyone may answer/)
      })

      await test.step('APP-FORMS-EMBED-LAUNCHER-008: a malformed embed origin refuses the start', async () => {
        await expect(
          startServerWithSchema(embedApp, {
            mode: 'spawn',
            env: { SOVRIUM_FORM_EMBED_ORIGINS: 'https://*.example.com' },
          })
        ).rejects.toThrow(/SOVRIUM_FORM_EMBED_ORIGINS/)
      })
    }
  )
})
