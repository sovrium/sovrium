/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import AxeBuilder from '@axe-core/playwright'
import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { BrowserContext, Locator, Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the consent banner
 *
 * Source story: docs/user-stories/as-developer/pages/interactivity/consent-banner.md
 * Schema: src/domain/models/app/consent/consent.ts, src/domain/models/app/pages/scripts.ts
 *
 * Behaviour, not pixels: what is held back before a choice, what runs after it,
 * when the banner asks again, and how it reads to a keyboard and a second
 * language. Every absence sits beside a positive control (the same thing
 * observed running once the visitor accepts), so "nothing ran" cannot pass
 * because the gated thing was never on the page.
 *
 * The banner's strings are overridden under `sovrium.consent.banner.*` in every
 * app below, so these specs pin the keys and not the engine's default copy.
 */

/** The one browser-storage key the banner, every consent-choice and the tracker share. */
const CONSENT_KEY = 'sovrium.consent'

const EN = {
  title: 'Your choice about measurement and the chat',
  description: 'We ask before measuring visits or loading the support chat.',
  policyLink: 'Read our privacy policy',
  refuseAll: 'Refuse all',
  acceptAll: 'Accept all',
  saveChoices: 'Save my choices',
  saved: 'Choice saved.',
  analyticsLabel: 'Audience measurement',
  analyticsDescription: 'Counts visits to see which pages help our customers.',
  chatLabel: 'Support chat',
  chatDescription: 'Loads the chat window from our support provider.',
}

const FR = {
  title: 'Votre choix sur la mesure et le chat',
  description: 'Nous demandons avant de mesurer les visites ou de charger le chat.',
  policyLink: 'Lire notre politique de confidentialité',
  refuseAll: 'Tout refuser',
  acceptAll: 'Tout accepter',
  saveChoices: 'Enregistrer mes choix',
  saved: 'Choix enregistré.',
  analyticsLabel: "Mesure d'audience",
  analyticsDescription: 'Compte les visites pour savoir quelles pages aident nos clients.',
  chatLabel: "Chat d'assistance",
  chatDescription: "Charge la fenêtre de chat de notre prestataire d'assistance.",
}

const translationsOf = (copy: typeof EN) => ({
  'sovrium.consent.banner.title': copy.title,
  'sovrium.consent.banner.description': copy.description,
  'sovrium.consent.banner.policyLink': copy.policyLink,
  'sovrium.consent.banner.refuseAll': copy.refuseAll,
  'sovrium.consent.banner.acceptAll': copy.acceptAll,
  'sovrium.consent.banner.saveChoices': copy.saveChoices,
  'sovrium.consent.banner.saved': copy.saved,
  'consent.purposes.analytics.label': copy.analyticsLabel,
  'consent.purposes.analytics.description': copy.analyticsDescription,
  'consent.purposes.chat.label': copy.chatLabel,
  'consent.purposes.chat.description': copy.chatDescription,
})

const languages = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
  ],
  translations: { en: translationsOf(EN), fr: translationsOf(FR) },
} as const

const analyticsPurpose = {
  id: 'analytics',
  label: '$t:consent.purposes.analytics.label',
  description: '$t:consent.purposes.analytics.description',
} as const

const chatPurpose = {
  id: 'support-chat',
  label: '$t:consent.purposes.chat.label',
  description: '$t:consent.purposes.chat.description',
} as const

const CHAT_SRC = 'https://chat.example.com/widget.js'
const PLAUSIBLE_SRC = 'https://plausible.io/js/script.js'

/** A bakery's home page: a long story, then a contact link at the very end. */
const homePage = {
  id: '1',
  name: 'home',
  path: '/',
  components: [
    { type: 'text', element: 'h1', content: 'Lumen Bakery' },
    ...Array.from({ length: 12 }, (_, index) => ({
      type: 'text',
      element: 'p',
      content: `Our sourdough, chapter ${index + 1}: flour, water, salt, and a starter fed every morning since 2014.`,
    })),
    {
      type: 'customHTML',
      content: '<p><a id="contact" href="/privacy">Contact the bakery</a></p>',
    },
  ],
} as const

const privacyPage = {
  id: '2',
  name: 'privacy',
  path: '/privacy',
  components: [{ type: 'text', element: 'h1', content: 'Privacy at Lumen Bakery' }],
} as const

/** One purpose: the built-in analytics, held until the visitor accepts. */
const measuredBakery = {
  name: 'lumen-bakery',
  badge: { placement: 'floating' },
  analytics: true,
  languages,
  consent: { purposes: [analyticsPurpose], policyHref: '/privacy' },
  pages: [homePage, privacyPage],
} as const

/** Two purposes: the analytics, and a chat widget whose two scripts wait for its purpose. */
const chattyBakery = {
  name: 'lumen-bakery',
  analytics: true,
  languages,
  consent: { purposes: [analyticsPurpose, chatPurpose], policyHref: '/privacy' },
  pages: [
    {
      ...homePage,
      scripts: {
        externalScripts: [{ src: CHAT_SRC, consent: 'support-chat' }],
        inlineScripts: [{ code: "window.chatGreeting = 'Hello'", consent: 'support-chat' }],
      },
    },
    privacyPage,
  ],
} as const

/** The analytics purpose also holds a third-party analytics provider. */
const providerBakery = {
  name: 'lumen-bakery',
  analytics: true,
  languages,
  consent: { purposes: [analyticsPurpose], policyHref: '/privacy' },
  pages: [
    {
      ...homePage,
      meta: {
        lang: 'en-US',
        title: 'Lumen Bakery',
        description: 'Sourdough from Lumen Bakery',
        analytics: {
          providers: [
            {
              name: 'plausible',
              scripts: [{ src: PLAUSIBLE_SRC, async: true }],
              initScript: 'window.plausibleInit = true',
            },
          ],
        },
      },
    },
    privacyPage,
  ],
} as const

/** No consent block at all: the opt-out era, with its control on the privacy page. */
const unaskedBakery = {
  name: 'lumen-bakery',
  analytics: true,
  pages: [
    homePage,
    {
      ...privacyPage,
      components: [
        ...privacyPage.components,
        { type: 'consent-choice', purpose: 'analytics', label: 'Measure my visits' },
      ],
    },
  ],
} as const

/**
 * The one-purpose bakery, restyled app-wide through `design.components`: a
 * square card with a heavier border, a serif title, and every banner button
 * set in capitals (APP-PAGES-CONSENT-BANNER-017).
 */
const themedBakery = {
  ...measuredBakery,
  design: {
    components: {
      'consent-banner': {
        parts: {
          root: 'rounded-none border-2',
          title: 'font-serif',
          description: 'italic',
          action: 'uppercase tracking-wide',
        },
      },
    },
  },
} as const

/**
 * The bakery laid out as a window-high shell: a menu column beside a story
 * that scrolls on its own, so the document itself never scrolls and the
 * contact link closes the scrolling column (APP-PAGES-CONSENT-BANNER-019).
 */
const shellBakery = {
  ...measuredBakery,
  pages: [
    {
      ...homePage,
      components: [
        {
          type: 'container',
          props: { className: 'flex h-screen overflow-hidden' },
          children: [
            {
              type: 'container',
              element: 'aside',
              props: { className: 'flex w-56 flex-none flex-col border-r p-4' },
              children: [{ type: 'text', element: 'p', content: 'Breads, pastries, orders' }],
            },
            {
              type: 'container',
              props: {
                id: 'story-column',
                className: 'flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-6',
              },
              children: homePage.components,
            },
          ],
        },
      ],
    },
    privacyPage,
  ],
} as const

const isCollectBeacon = (request: Request): boolean =>
  request.method() === 'POST' && new URL(request.url()).pathname === '/api/analytics/collect'

/** Counts the page views a page sends from now on. */
const watchBeacons = (page: Page): { readonly collect: () => number } => {
  let collect = 0
  page.on('request', (request) => {
    if (isCollectBeacon(request)) collect += 1
  })
  return { collect: () => collect }
}

/**
 * Answers a third-party script locally and counts its fetches. On the PAGE: the
 * harness aborts external hosts with a page-level route, and the later one wins.
 */
const stubScript = async (
  page: Page,
  src: string,
  body: string
): Promise<{ readonly fetches: () => number }> => {
  let fetches = 0
  await page.route(src, (route) => {
    fetches += 1
    return route.fulfill({ status: 200, contentType: 'application/javascript', body })
  })
  return { fetches: () => fetches }
}

const stubChat = (page: Page) => stubScript(page, CHAT_SRC, 'window.chatWidgetLoaded = true')
const stubPlausible = (page: Page) =>
  stubScript(page, PLAUSIBLE_SRC, 'window.plausibleLoaded = true')

const today = (): string => new Date().toISOString().slice(0, 10)
const daysAgo = (days: number): string =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)

/**
 * A stored choice, written the way the banner writes it. Only while nothing is
 * stored: an init script runs on every navigation and must not overwrite a
 * choice the visitor makes during the test.
 */
const seedChoice = async (
  target: Page | BrowserContext,
  choice: {
    readonly configVersion: string
    readonly at: string
    readonly purposes: Readonly<Record<string, 'granted' | 'denied'>>
  }
): Promise<void> => {
  await target.addInitScript(
    ([key, value]) => {
      if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, value)
    },
    [CONSENT_KEY, JSON.stringify({ v: 1, ...choice })] as const
  )
}

const readStored = async (page: Page): Promise<Record<string, unknown> | null> =>
  JSON.parse(
    (await page.evaluate((key) => window.localStorage.getItem(key), CONSENT_KEY)) ?? 'null'
  ) as Record<string, unknown> | null

/** Whether two on-screen boxes share any area; a missing box fails the caller's expect. */
/** Whether the element is the document's active element. */
const hasFocus = (locator: Locator): Promise<boolean> =>
  locator.evaluate((element) => element === document.activeElement)

const boxesOverlap = async (first: Locator, second: Locator): Promise<boolean> => {
  const [a, b] = await Promise.all([first.boundingBox(), second.boundingBox()])
  expect(a).not.toBeNull()
  expect(b).not.toBeNull()
  return (
    a!.x < b!.x + b!.width &&
    b!.x < a!.x + a!.width &&
    a!.y < b!.y + b!.height &&
    b!.y < a!.y + a!.height
  )
}

/** The floating badge and the banner, side by side, at a desktop and at a phone width. */
const expectBannerClearOfBadge = async (page: Page): Promise<void> => {
  const badge = page.locator('[data-sovrium-badge="floating"]')
  await expect(badge).toBeVisible()
  await expect(banner(page)).toBeVisible()
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport)
    expect(await boxesOverlap(badge, banner(page)), `${viewport.width}px`).toBe(false)
  }
  await page.setViewportSize({ width: 1280, height: 720 })
}

const banner = (page: Page, copy: typeof EN = EN) => page.getByRole('region', { name: copy.title })

/** Run `sovrium validate` over a config literal and return its exit code and output. */
const validate = async (
  config: object
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path])
    return { exitCode, output: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

test.describe('US-PAGES-INTERACTIVITY-CONSENT-BANNER: Ask visitors before the scripts and measurement my site gates', () => {
  test(
    'APP-PAGES-CONSENT-BANNER-001: should show a region named by its heading with the policy link, the purpose and Refuse all then Accept all of the same kind, neither pressed nor focused',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app declaring one purpose
      await startServerWithSchema(measuredBakery)

      // WHEN: a first-time visitor opens a page
      await page.goto('/')

      // THEN: a region named by its level-2 heading is on screen, on the card anatomy
      const region = banner(page)
      await expect(region).toBeVisible()
      await expect(region.getByRole('heading', { level: 2, name: EN.title })).toBeVisible()
      await expect(page.locator('[data-consent-banner]')).toHaveCount(1)
      await expect(page.locator('[data-consent-banner] [data-slot="card"]')).toHaveCount(1)

      // AND: it says what is asked, links the policy page, and describes the one purpose
      await expect(region).toContainText(EN.description)
      await expect(region.getByRole('link', { name: EN.policyLink })).toHaveAttribute(
        'href',
        '/privacy'
      )
      await expect(region).toContainText(EN.analyticsDescription)
      await expect(region.getByRole('checkbox')).toHaveCount(0)

      // AND: Refuse all and Accept all are two buttons of the same kind, side by side, refuse first
      const refuse = region.getByRole('button', { name: EN.refuseAll, exact: true })
      const accept = region.getByRole('button', { name: EN.acceptAll, exact: true })
      await expect(refuse).toBeVisible()
      await expect(accept).toBeVisible()
      const layout = await refuse.evaluate((refuseButton, acceptLabel) => {
        const acceptButton = [...document.querySelectorAll('button')].find(
          (button) => button.textContent?.trim() === acceptLabel
        )!
        return {
          sameRow: refuseButton.parentElement === acceptButton.parentElement,
          refuseFirst: Boolean(
            refuseButton.compareDocumentPosition(acceptButton) & Node.DOCUMENT_POSITION_FOLLOWING
          ),
          sameKind: refuseButton.className === acceptButton.className,
          focused:
            document.activeElement === refuseButton || document.activeElement === acceptButton,
        }
      }, EN.acceptAll)
      expect(layout).toEqual({ sameRow: true, refuseFirst: true, sameKind: true, focused: false })

      // AND: neither choice is pre-selected
      await expect(refuse).not.toHaveAttribute('aria-pressed', 'true')
      await expect(accept).not.toHaveAttribute('aria-pressed', 'true')
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-002: should put no banner markup and no banner script on a page when the app declares no consent block',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app measuring its audience with no consent block
      await startServerWithSchema(unaskedBakery)
      const beacons = watchBeacons(page)

      // WHEN: a page is opened (positive control: the tracker runs, so the page is complete)
      await Promise.all([
        page.waitForRequest(isCollectBeacon, { timeout: 5000 }),
        page.goto('/privacy'),
      ])
      const html = await (await page.request.get('/privacy')).text()

      // THEN: neither the banner nor its script is on the page
      await expect(page.locator('[data-consent-banner]')).toHaveCount(0)
      expect(html).not.toContain('data-consent-banner')
      expect(beacons.collect()).toBe(1)
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-003: should send no page view before Accept all, then one from the same page without a reload, announce the outcome and hide',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an analytics purpose, and a first-time visitor on the home page
      await startServerWithSchema(measuredBakery)
      const beacons = watchBeacons(page)
      await page.goto('/')
      await expect(banner(page)).toBeVisible()
      await page.waitForTimeout(750)

      // THEN: nothing was measured yet
      expect(beacons.collect()).toBe(0)

      // WHEN: they press Accept all
      await Promise.all([
        page.waitForRequest(isCollectBeacon, { timeout: 5000 }),
        banner(page).getByRole('button', { name: EN.acceptAll }).click(),
      ])

      // THEN: the page view was sent from the same page, the outcome is announced, the banner hides
      await expect(page.locator('[role="status"]').filter({ hasText: EN.saved })).toHaveCount(1)
      await expect(banner(page)).toBeHidden()
      expect(page.url()).toMatch(/\/$/)

      // AND: the store holds the acceptance against the declared purpose set
      const stored = await readStored(page)
      expect(stored?.['configVersion']).toBe('purposes:analytics')
      expect(stored?.['purposes']).toEqual({ analytics: 'granted' })
      expect(stored?.['at']).toBe(today())
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-004: should send no page view after Refuse all, on later pages and reloads, and not ask again',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an analytics purpose, and the tracker on the page (control: it is there to hold)
      await startServerWithSchema(measuredBakery)
      const beacons = watchBeacons(page)
      await page.goto('/')
      expect(await page.content()).toContain('/api/analytics/collect')

      // WHEN: the visitor presses Refuse all, then reloads and opens another page
      await banner(page).getByRole('button', { name: EN.refuseAll }).click()
      await expect(banner(page)).toBeHidden()
      await page.reload()
      await page.goto('/privacy')
      await page.waitForTimeout(750)

      // THEN: nothing was ever sent, and the banner stays away
      expect(beacons.collect()).toBe(0)
      await expect(banner(page)).toBeHidden()
      expect((await readStored(page))?.['purposes']).toEqual({ analytics: 'denied' })
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-005: should not fetch a gated external script nor run a gated inline script before acceptance, and run both on the same page after',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a chat widget whose two scripts wait for the support-chat purpose
      await startServerWithSchema(chattyBakery)
      const chat = await stubChat(page)

      // WHEN: a first-time visitor opens the page
      await page.goto('/')
      await expect(banner(page)).toBeVisible()
      await page.waitForTimeout(750)

      // THEN: the widget's address was not fetched and the inline code has not run
      expect(chat.fetches()).toBe(0)
      expect(await page.evaluate(() => (window as any).chatWidgetLoaded)).toBeUndefined()
      expect(await page.evaluate(() => (window as any).chatGreeting)).toBeUndefined()

      // WHEN: they accept
      await banner(page).getByRole('button', { name: EN.acceptAll }).click()

      // THEN: both run on the same page
      await expect.poll(() => chat.fetches()).toBe(1)
      await expect.poll(() => page.evaluate(() => (window as any).chatWidgetLoaded)).toBe(true)
      await expect.poll(() => page.evaluate(() => (window as any).chatGreeting)).toBe('Hello')
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-006: should hold a page meta.analytics provider and its init script until the visitor accepts the analytics purpose',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a third-party analytics provider on a page, and an analytics purpose
      await startServerWithSchema(providerBakery)
      const plausible = await stubPlausible(page)

      // WHEN: a first-time visitor opens the page (the provider is declared on it)
      await page.goto('/')
      await expect(page.locator('[data-testid="analytics-plausible"]').first()).toBeAttached()
      await page.waitForTimeout(750)

      // THEN: the provider's script was not fetched and its init script has not run
      expect(plausible.fetches()).toBe(0)
      expect(await page.evaluate(() => (window as any).plausibleInit)).toBeUndefined()

      // WHEN: they accept
      await banner(page).getByRole('button', { name: EN.acceptAll }).click()

      // THEN: both run
      await expect.poll(() => plausible.fetches()).toBe(1)
      await expect.poll(() => page.evaluate(() => (window as any).plausibleInit)).toBe(true)
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-007: should offer one unticked checkbox per purpose and run only the purposes saved with Save my choices',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: two purposes
      await startServerWithSchema(chattyBakery)
      const chat = await stubChat(page)
      const beacons = watchBeacons(page)
      await page.goto('/')

      // THEN: each purpose has a checkbox named by its label, unticked
      const region = banner(page)
      const analytics = region.getByRole('checkbox', { name: EN.analyticsLabel })
      const support = region.getByRole('checkbox', { name: EN.chatLabel })
      await expect(analytics).not.toBeChecked()
      await expect(support).not.toBeChecked()
      await expect(region).toContainText(EN.chatDescription)

      // WHEN: the visitor ticks the chat only and saves
      await support.check()
      await region.getByRole('button', { name: EN.saveChoices }).click()

      // THEN: the chat runs and the measurement stays held
      await expect.poll(() => chat.fetches()).toBe(1)
      await page.waitForTimeout(750)
      expect(beacons.collect()).toBe(0)
      const purposes = (await readStored(page))?.['purposes'] as Record<string, string>
      expect(purposes['support-chat']).toBe('granted')
      expect(purposes['analytics']).not.toBe('granted')
      expect((await readStored(page))?.['configVersion']).toBe('purposes:analytics,support-chat')
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-008: should store nothing, run nothing gated and ask again when the visitor leaves the banner without choosing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the banner on screen
      await startServerWithSchema(chattyBakery)
      const chat = await stubChat(page)
      const beacons = watchBeacons(page)
      await page.goto('/')
      await expect(banner(page)).toBeVisible()

      // WHEN: the visitor presses Escape, reloads, and opens another page, never choosing
      await page.keyboard.press('Escape')
      await page.reload()
      await page.goto('/privacy')
      await page.waitForTimeout(750)

      // THEN: nothing is stored, nothing gated ran, and the banner asks again
      expect(await readStored(page)).toBeNull()
      expect(chat.fetches()).toBe(0)
      expect(beacons.collect()).toBe(0)
      await expect(banner(page)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-009: should ask a returning visitor again when the app adds a purpose, and never read an opt-out record as an acceptance',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ browser, page, startServerWithSchema }) => {
      // GIVEN: a visitor who accepted the analytics purpose (control: on the one-purpose app
      // their choice holds, so they are measured and not asked)
      await startServerWithSchema(measuredBakery)
      const accepted = {
        configVersion: 'purposes:analytics',
        at: today(),
        purposes: { analytics: 'granted' },
      } as const
      await seedChoice(page, accepted)
      await Promise.all([page.waitForRequest(isCollectBeacon, { timeout: 5000 }), page.goto('/')])
      await expect(banner(page)).toBeHidden()

      // AND: a visitor whose granted analytics was stored by the opt-out control
      const optOutEra = await browser.newContext()
      await seedChoice(optOutEra, {
        configVersion: 'analytics',
        at: today(),
        purposes: { analytics: 'granted' },
      })
      const optOutTab = await optOutEra.newPage()
      const optOutBeacons = watchBeacons(optOutTab)

      // WHEN: that second visitor comes to the site
      await optOutTab.goto(new URL('/', page.url()).toString())
      await optOutTab.waitForTimeout(750)

      // THEN: the banner asks, and nothing is measured
      await expect(banner(optOutTab)).toBeVisible()
      expect(optOutBeacons.collect()).toBe(0)
      await optOutEra.close()

      // WHEN: the app adds the support-chat purpose and the first visitor returns
      await startServerWithSchema(chattyBakery, { freshDatabase: true })
      const returning = await browser.newContext()
      await seedChoice(returning, accepted)
      const tab = await returning.newPage()
      const chat = await stubChat(tab)
      const beacons = watchBeacons(tab)
      await tab.goto(new URL('/', page.url()).toString())
      await tab.waitForTimeout(750)

      // THEN: the banner asks again, and nothing gated runs until they choose
      await expect(banner(tab)).toBeVisible()
      expect(beacons.collect()).toBe(0)
      expect(chat.fetches()).toBe(0)
      await returning.close()
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-010: should ask again once the acceptance is older than expiresAfterDays, 180 by default, and keep a younger one',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ browser, page, startServerWithSchema }) => {
      // GIVEN: an analytics purpose with the default expiry
      await startServerWithSchema(measuredBakery)
      const origin = (path: string) => new URL(path, page.url()).toString()
      await page.goto('/privacy')

      // WHEN: a visitor who accepted 179 days ago comes back
      const recent = await browser.newContext()
      await seedChoice(recent, {
        configVersion: 'purposes:analytics',
        at: daysAgo(179),
        purposes: { analytics: 'granted' },
      })
      const recentTab = await recent.newPage()

      // THEN: their choice holds (control): measured, not asked
      await Promise.all([
        recentTab.waitForRequest(isCollectBeacon, { timeout: 5000 }),
        recentTab.goto(origin('/')),
      ])
      await expect(banner(recentTab)).toBeHidden()
      await recent.close()

      // WHEN: a visitor who accepted 181 days ago comes back
      const stale = await browser.newContext()
      await seedChoice(stale, {
        configVersion: 'purposes:analytics',
        at: daysAgo(181),
        purposes: { analytics: 'granted' },
      })
      const staleTab = await stale.newPage()
      const beacons = watchBeacons(staleTab)
      await staleTab.goto(origin('/'))
      await staleTab.waitForTimeout(750)

      // THEN: the banner asks again and nothing is sent
      await expect(banner(staleTab)).toBeVisible()
      expect(beacons.collect()).toBe(0)
      await stale.close()
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-011: should send no page view under Global Privacy Control or Do Not Track after an acceptance, while another accepted purpose still runs',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ browser, page, startServerWithSchema }) => {
      // GIVEN: a visitor who accepted both purposes
      await startServerWithSchema(chattyBakery)
      const accepted = {
        configVersion: 'purposes:analytics,support-chat',
        at: today(),
        purposes: { analytics: 'granted', 'support-chat': 'granted' },
      } as const

      // AND: before any choice, the chat is held even under a signal (control: the gate is
      // the banner's, so the chat fetched below is the acceptance at work, not an ungated script)
      const unchosen = await browser.newContext()
      await unchosen.addInitScript(() =>
        Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true })
      )
      const unchosenTab = await unchosen.newPage()
      const heldChat = await stubChat(unchosenTab)
      await page.goto('/privacy')
      await unchosenTab.goto(new URL('/', page.url()).toString())
      await expect(banner(unchosenTab)).toBeVisible()
      expect(heldChat.fetches()).toBe(0)
      await unchosen.close()

      // AND: without a signal they are measured (positive control)
      await seedChoice(page, accepted)
      await stubChat(page)
      await Promise.all([page.waitForRequest(isCollectBeacon, { timeout: 5000 }), page.goto('/')])

      for (const [signal, script] of [
        [
          'Global Privacy Control',
          () =>
            Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true }),
        ],
        [
          'Do Not Track',
          () => Object.defineProperty(Navigator.prototype, 'doNotTrack', { get: () => '1' }),
        ],
      ] as const) {
        // WHEN: the same visitor's browser reports the signal
        const signalled = await browser.newContext()
        await signalled.addInitScript(script)
        await seedChoice(signalled, accepted)
        const tab = await signalled.newPage()
        const chat = await stubChat(tab)
        const beacons = watchBeacons(tab)
        await tab.goto(new URL('/', page.url()).toString())

        // THEN: the chat they accepted runs, and no page view is sent
        await expect.poll(() => chat.fetches(), signal).toBe(1)
        await tab.waitForTimeout(750)
        expect(beacons.collect(), signal).toBe(0)
        await expect(banner(tab), signal).toBeHidden()
        await signalled.close()
      }
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-012: should let a keyboard user reach Refuse all then Accept all with a visible focus, tab past the banner, keep the focused link uncovered, and stay clear of the floating badge',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a keyboard user on a long page showing the banner
      await startServerWithSchema(measuredBakery)
      await page.setViewportSize({ width: 1280, height: 720 })
      await page.goto('/')
      const region = banner(page)
      await expect(region).toBeVisible()
      const refuse = region.getByRole('button', { name: EN.refuseAll })
      const accept = region.getByRole('button', { name: EN.acceptAll })
      const isFocused = (locator: typeof refuse) =>
        locator.evaluate((element) => element === document.activeElement)

      // WHEN: they tab until Refuse all has focus
      for (let step = 0; step < 40 && !(await isFocused(refuse)); step += 1) {
        await page.keyboard.press('Tab')
      }

      // THEN: it has a visible focus, and the next Tab lands on Accept all
      await expect(refuse).toBeFocused()
      expect(await refuse.evaluate((element) => element.matches(':focus-visible'))).toBe(true)
      await page.keyboard.press('Tab')
      await expect(accept).toBeFocused()

      // AND: they can tab on out of the banner: focus is not trapped
      let left = false
      for (let step = 0; step < 40 && !left; step += 1) {
        await page.keyboard.press('Tab')
        left = await page.evaluate(
          () => !document.querySelector('[data-consent-banner]')?.contains(document.activeElement)
        )
      }
      expect(left).toBe(true)

      // WHEN: they tab to the contact link at the end of the page
      const contact = page.locator('#contact')
      for (let step = 0; step < 60 && !(await hasFocus(contact)); step += 1) {
        await page.keyboard.press('Tab')
      }
      await expect(contact).toBeFocused()

      // THEN: the banner is still there and does not cover the focused link
      await expect(region).toBeVisible()
      expect(await boxesOverlap(contact, region)).toBe(false)

      // AND: the floating badge stays clear of the banner, at a desktop and a phone width
      await expectBannerClearOfBadge(page)
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-013: should render with no layout shift and no request to another site before a choice',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page showing the banner, every request and layout shift recorded from the start
      await startServerWithSchema(measuredBakery)
      const requested: string[] = []
      page.on('request', (request) => requested.push(request.url()))
      await page.addInitScript(() => {
        ;(window as any).__shift = 0
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as any[]) {
            if (!entry.hadRecentInput) (window as any).__shift += entry.value
          }
        }).observe({ type: 'layout-shift', buffered: true })
      })

      // WHEN: it renders
      await page.goto('/')
      await expect(banner(page)).toBeVisible()
      await page.waitForTimeout(500)

      // THEN: nothing moved, and every request stayed on the site's own origin
      expect(await page.evaluate(() => (window as any).__shift)).toBe(0)
      const own = new URL(page.url()).origin
      expect(requested.length).toBeGreaterThan(0)
      expect(requested.filter((url) => new URL(url).origin !== own)).toEqual([])
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-014: should show the banner, its buttons and the purpose text in French on the French page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual app (control: the English page reads English)
      await startServerWithSchema(measuredBakery)
      await page.goto('/en/')
      await expect(banner(page, EN)).toBeVisible()

      // WHEN: a visitor opens the French page
      await page.goto('/fr/')

      // THEN: the banner reads French, from the author's translations
      const region = banner(page, FR)
      await expect(region).toBeVisible()
      await expect(region).toContainText(FR.description)
      await expect(region).toContainText(FR.analyticsDescription)
      await expect(region.getByRole('link', { name: FR.policyLink })).toBeVisible()
      await expect(region.getByRole('button', { name: FR.refuseAll })).toBeVisible()
      await expect(region.getByRole('button', { name: FR.acceptAll })).toBeVisible()
      await expect(region).not.toContainText('consent.purposes')

      // WHEN: they accept
      await region.getByRole('button', { name: FR.acceptAll }).click()

      // THEN: the outcome is announced in French
      await expect(page.locator('[role="status"]').filter({ hasText: FR.saved })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-015: should serve the same cached HTML to every visitor and decide the banner in each browser',
    { tag: ['@spec', '@domain:pages'] },
    async ({ browser, page, request, startServerWithSchema }) => {
      // GIVEN: the page cache on (a boot-latched setting, so this server is spawned)
      await startServerWithSchema(measuredBakery, {
        mode: 'spawn',
        env: { ECO_PAGE_CACHE: 'on' },
      })
      const first = await request.get('/')
      expect(first.headers()['x-render-cache']).toBe('miss')
      expect(first.headers()['cache-control']).toBe('public, max-age=300')

      // WHEN: one visitor accepts
      await page.goto('/')
      await banner(page).getByRole('button', { name: EN.acceptAll }).click()
      await expect(banner(page)).toBeHidden()

      // THEN: the next anonymous request is a cache hit carrying the same HTML
      const second = await request.get('/')
      expect(second.headers()['x-render-cache']).toBe('hit')
      expect(await second.text()).toBe(await first.text())

      // AND: the visitor who accepted is measured and not asked on that cached page
      await Promise.all([page.waitForRequest(isCollectBeacon, { timeout: 5000 }), page.reload()])
      await expect(banner(page)).toBeHidden()

      // AND: another visitor gets the banner and is not measured
      const other = await browser.newContext()
      const tab = await other.newPage()
      const beacons = watchBeacons(tab)
      await tab.goto(new URL('/', page.url()).toString())
      await expect(banner(tab)).toBeVisible()
      await tab.waitForTimeout(750)
      expect(beacons.collect()).toBe(0)
      await other.close()
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-016: should refuse a reference to an undeclared purpose, and providers without an analytics purpose, naming the fix',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a valid app (control: it validates)
      expect((await validate(chattyBakery)).exitCode).toBe(0)

      // WHEN: a script names a purpose the app does not declare
      const undeclaredScript = await validate({
        ...measuredBakery,
        pages: [chattyBakery.pages[0], privacyPage],
      })

      // THEN: it is refused, naming the script and the purpose
      expect(undeclaredScript.exitCode).not.toBe(0)
      expect(undeclaredScript.output).toContain('externalScripts[0].consent')
      expect(undeclaredScript.output).toContain('support-chat')

      // WHEN: a consent-choice names a purpose the app does not declare
      const undeclaredChoice = await validate({
        ...measuredBakery,
        pages: [
          homePage,
          {
            ...privacyPage,
            components: [{ type: 'consent-choice', purpose: 'support-chat', label: 'Chat' }],
          },
        ],
      })

      // THEN: it is refused, naming the purpose
      expect(undeclaredChoice.exitCode).not.toBe(0)
      expect(undeclaredChoice.output).toContain('support-chat')

      // WHEN: providers sit beside consent with no analytics purpose
      const providersUnheld = await validate({
        ...providerBakery,
        consent: { purposes: [chatPurpose], policyHref: '/privacy' },
      })

      // THEN: it is refused, saying how to fix it
      expect(providersUnheld.exitCode).not.toBe(0)
      expect(providersUnheld.output).toContain('Declare a purpose with id "analytics"')
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-017: should take the classes design.components consent-banner sets on its card, title, description and every button alike, so Refuse all and Accept all keep the same look',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app restyling the consent banner app-wide through design.components
      await startServerWithSchema(themedBakery)

      // WHEN: a first-time visitor opens the home page
      await page.goto('/')
      const region = banner(page)
      await expect(region).toBeVisible()

      // THEN: the card is square with the heavier border the operator asked for
      const card = page.locator('[data-consent-banner] [data-slot="card"]')
      await expect(card).toHaveClass(/(^|\s)rounded-none(\s|$)/)
      await expect(card).toHaveClass(/(^|\s)border-2(\s|$)/)
      expect(await card.evaluate((element) => getComputedStyle(element).borderTopLeftRadius)).toBe(
        '0px'
      )

      // AND: the title and the description carry their own classes
      const title = region.getByRole('heading', { level: 2, name: EN.title })
      await expect(title).toHaveClass(/(^|\s)font-serif(\s|$)/)
      await expect(
        page.locator('[data-consent-banner] [data-slot="card-description"]')
      ).toHaveClass(/(^|\s)italic(\s|$)/)

      // AND: Refuse all and Accept all both take the button classes, and still look alike
      const refuse = region.getByRole('button', { name: EN.refuseAll, exact: true })
      const accept = region.getByRole('button', { name: EN.acceptAll, exact: true })
      for (const button of [refuse, accept]) {
        await expect(button).toHaveClass(/(^|\s)uppercase(\s|$)/)
        expect(await button.evaluate((element) => getComputedStyle(element).textTransform)).toBe(
          'uppercase'
        )
      }
      await expect(refuse).toHaveAttribute('class', (await accept.getAttribute('class')) ?? '')

      // AND (control): the banner still works — Accept all hides it
      await accept.click()
      await expect(region).toBeHidden()
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-018: should move focus to a defined, visible element after a choice — back to where the visitor was, or to the main content — and announce the outcome once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ browser, page, startServerWithSchema }) => {
      // GIVEN: a keyboard user on the home page, the banner showing
      await startServerWithSchema(measuredBakery)
      await page.setViewportSize({ width: 1280, height: 720 })
      await page.goto('/')
      const region = banner(page)
      await expect(region).toBeVisible()
      const contact = page.locator('#contact')
      const accept = region.getByRole('button', { name: EN.acceptAll, exact: true })

      // WHEN: they tab to the contact link, then on into the banner to Accept all
      for (let step = 0; step < 40 && !(await hasFocus(contact)); step += 1) {
        await page.keyboard.press('Tab')
      }
      await expect(contact).toBeFocused()
      for (let step = 0; step < 10 && !(await hasFocus(accept)); step += 1) {
        await page.keyboard.press('Tab')
      }
      await expect(accept).toBeFocused()

      // AND: they press Enter
      await page.keyboard.press('Enter')

      // THEN: the banner hides and focus is back on the link they came from, on screen
      await expect(region).toBeHidden()
      await expect(contact).toBeFocused()
      await expect(contact).toBeInViewport()
      expect(await contact.evaluate((element) => element.matches(':focus-visible'))).toBe(true)

      // AND: the outcome is announced once, by the one status line
      await expect(page.locator('[role="status"]').filter({ hasText: EN.saved })).toHaveCount(1)
      await expect(page.locator('[data-consent-outcome]')).toHaveText(EN.saved)

      // WHEN: another visitor reaches Refuse all straight away, with nothing focused before
      const context = await browser.newContext()
      const tab = await context.newPage()
      await tab.goto(page.url())
      const refuse = banner(tab).getByRole('button', { name: EN.refuseAll, exact: true })
      await refuse.focus()
      await tab.keyboard.press('Enter')

      // THEN: focus lands on the page's main content, never on the bare document
      await expect(banner(tab)).toBeHidden()
      await expect(tab.getByRole('main')).toBeFocused()
      await expect(tab.getByRole('main')).toBeVisible()
      expect(await tab.evaluate(() => document.activeElement === document.body)).toBe(false)
      await context.close()
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-019: should never cover the end of a page laid out as a window-high shell whose content column scrolls on its own',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the bakery laid out as a window-high shell on a phone, the banner
      // spanning the width of the screen
      await startServerWithSchema(shellBakery)
      await page.setViewportSize({ width: 390, height: 700 })
      await page.goto('/')
      const region = banner(page)
      await expect(region).toBeVisible()
      const column = page.locator('#story-column')
      const contact = page.locator('#contact')

      // (control) the story column scrolls on its own
      expect(await column.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(
        true
      )

      // WHEN: the visitor scrolls the story column to its very end
      await column.evaluate((element) => {
        element.scrollTop = element.scrollHeight
      })

      // THEN: the contact link that closes it sits clear of the banner
      await expect(contact).toBeInViewport()
      expect(await boxesOverlap(contact, region)).toBe(false)

      // WHEN: the visitor scrolls back up and tabs to that link instead
      await column.evaluate((element) => {
        element.scrollTop = 0
      })
      const isFocused = () => contact.evaluate((element) => element === document.activeElement)
      for (let step = 0; step < 40 && !(await isFocused()); step += 1) {
        await page.keyboard.press('Tab')
      }

      // THEN: the focused link is scrolled into view clear of the banner too
      await expect(contact).toBeFocused()
      await expect(contact).toBeInViewport()
      expect(await boxesOverlap(contact, region)).toBe(false)
    }
  )

  test(
    'APP-PAGES-CONSENT-BANNER-REGRESSION: a developer declares consent, and the banner gates analytics, scripts and providers, re-asks when it should, honours the privacy signals, reads in two languages and works from the page cache',
    { tag: '@regression' },
    async ({ browser, page, request, startServerWithSchema }) => {
      const open = async (context: BrowserContext, path = '/') => {
        const tab = await context.newPage()
        return { tab, url: new URL(path, page.url()).toString() }
      }

      // 016 needs no server; one boot then serves the one-purpose steps 001, 012, 013,
      // 014, 004, 003, 010 and the opt-out half of 009.
      await test.step('APP-PAGES-CONSENT-BANNER-016: references to undeclared purposes are refused', async () => {
        expect((await validate(chattyBakery)).exitCode).toBe(0)
        const refused = await validate({
          ...providerBakery,
          consent: { purposes: [chatPurpose], policyHref: '/privacy' },
        })
        expect(refused.exitCode).not.toBe(0)
        expect(refused.output).toContain('Declare a purpose with id "analytics"')
      })

      await startServerWithSchema(measuredBakery)

      await test.step('APP-PAGES-CONSENT-BANNER-001: the banner is a named region with equal Refuse and Accept', async () => {
        await page.goto('/')
        const region = banner(page)
        await expect(region.getByRole('heading', { level: 2, name: EN.title })).toBeVisible()
        await expect(page.locator('[data-consent-banner] [data-slot="card"]')).toHaveCount(1)
        await expect(region.getByRole('link', { name: EN.policyLink })).toHaveAttribute(
          'href',
          '/privacy'
        )
        const refuse = region.getByRole('button', { name: EN.refuseAll, exact: true })
        const sameKind = await refuse.evaluate(
          (refuseButton, acceptLabel) =>
            refuseButton.className ===
            [...document.querySelectorAll('button')].find(
              (button) => button.textContent?.trim() === acceptLabel
            )?.className,
          EN.acceptAll
        )
        expect(sameKind).toBe(true)
      })

      await test.step('APP-PAGES-CONSENT-BANNER-012: the banner is reachable from the keyboard, traps nothing and clears the floating badge', async () => {
        await expectBannerClearOfBadge(page)
        const refuse = banner(page).getByRole('button', { name: EN.refuseAll })
        for (
          let step = 0;
          step < 40 && !(await refuse.evaluate((element) => element === document.activeElement));
          step += 1
        ) {
          await page.keyboard.press('Tab')
        }
        await expect(refuse).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(banner(page).getByRole('button', { name: EN.acceptAll })).toBeFocused()
        let left = false
        for (let step = 0; step < 40 && !left; step += 1) {
          await page.keyboard.press('Tab')
          left = await page.evaluate(
            () => !document.querySelector('[data-consent-banner]')?.contains(document.activeElement)
          )
        }
        expect(left).toBe(true)
      })

      await test.step('APP-PAGES-CONSENT-BANNER-018: after a choice, focus goes back where the visitor was, or to the main content', async () => {
        const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
        const { tab, url } = await open(context)
        await tab.goto(url)
        const region = banner(tab)
        await expect(region).toBeVisible()
        const contact = tab.locator('#contact')
        const accept = region.getByRole('button', { name: EN.acceptAll, exact: true })
        for (let step = 0; step < 40 && !(await hasFocus(contact)); step += 1) {
          await tab.keyboard.press('Tab')
        }
        await expect(contact).toBeFocused()
        for (let step = 0; step < 10 && !(await hasFocus(accept)); step += 1) {
          await tab.keyboard.press('Tab')
        }
        await expect(accept).toBeFocused()
        await tab.keyboard.press('Enter')
        await expect(region).toBeHidden()
        await expect(contact).toBeFocused()
        await expect(contact).toBeInViewport()
        expect(await contact.evaluate((element) => element.matches(':focus-visible'))).toBe(true)
        await expect(tab.locator('[role="status"]').filter({ hasText: EN.saved })).toHaveCount(1)
        await expect(tab.locator('[data-consent-outcome]')).toHaveText(EN.saved)
        await context.close()

        const fresh = await browser.newContext()
        const { tab: other } = await open(fresh)
        await other.goto(url)
        await banner(other).getByRole('button', { name: EN.refuseAll, exact: true }).focus()
        await other.keyboard.press('Enter')
        await expect(banner(other)).toBeHidden()
        await expect(other.getByRole('main')).toBeFocused()
        await expect(other.getByRole('main')).toBeVisible()
        expect(await other.evaluate(() => document.activeElement === document.body)).toBe(false)
        await fresh.close()
      })

      await test.step('APP-PAGES-CONSENT-BANNER-013: no layout shift and no third-party request', async () => {
        const context = await browser.newContext()
        const { tab, url } = await open(context)
        const requested: string[] = []
        tab.on('request', (sent) => requested.push(sent.url()))
        await tab.goto(url)
        await expect(banner(tab)).toBeVisible()
        const own = new URL(url).origin
        expect(requested.filter((sent) => new URL(sent).origin !== own)).toEqual([])
        await context.close()
      })

      await test.step('APP-PAGES-CONSENT-BANNER-014: the French page reads French', async () => {
        const context = await browser.newContext()
        const { tab, url } = await open(context, '/fr/')
        await tab.goto(url)
        await expect(banner(tab, FR).getByRole('button', { name: FR.acceptAll })).toBeVisible()
        await expect(banner(tab, FR)).toContainText(FR.analyticsDescription)
        await context.close()
      })

      await test.step('APP-PAGES-CONSENT-BANNER-004: Refuse all sends nothing, now or later', async () => {
        const context = await browser.newContext()
        const { tab, url } = await open(context)
        const beacons = watchBeacons(tab)
        await tab.goto(url)
        await banner(tab).getByRole('button', { name: EN.refuseAll }).click()
        await tab.reload()
        await tab.waitForTimeout(750)
        expect(beacons.collect()).toBe(0)
        await expect(banner(tab)).toBeHidden()
        await context.close()
      })

      await test.step('APP-PAGES-CONSENT-BANNER-003: Accept all starts measurement on the same page', async () => {
        const context = await browser.newContext()
        const { tab, url } = await open(context)
        const beacons = watchBeacons(tab)
        await tab.goto(url)
        await tab.waitForTimeout(750)
        expect(beacons.collect()).toBe(0)
        await Promise.all([
          tab.waitForRequest(isCollectBeacon, { timeout: 5000 }),
          banner(tab).getByRole('button', { name: EN.acceptAll }).click(),
        ])
        await expect(tab.locator('[role="status"]').filter({ hasText: EN.saved })).toHaveCount(1)
        await expect(banner(tab)).toBeHidden()
        expect((await readStored(tab))?.['configVersion']).toBe('purposes:analytics')
        await context.close()
      })

      await test.step('APP-PAGES-CONSENT-BANNER-010: an acceptance past expiresAfterDays is asked again', async () => {
        const context = await browser.newContext()
        await seedChoice(context, {
          configVersion: 'purposes:analytics',
          at: daysAgo(181),
          purposes: { analytics: 'granted' },
        })
        const { tab, url } = await open(context)
        const beacons = watchBeacons(tab)
        await tab.goto(url)
        await expect(banner(tab)).toBeVisible()
        await tab.waitForTimeout(750)
        expect(beacons.collect()).toBe(0)
        await context.close()
      })

      await test.step('APP-PAGES-CONSENT-BANNER-009: an opt-out record is never an acceptance', async () => {
        const context = await browser.newContext()
        await seedChoice(context, {
          configVersion: 'analytics',
          at: today(),
          purposes: { analytics: 'granted' },
        })
        const { tab, url } = await open(context)
        const beacons = watchBeacons(tab)
        await tab.goto(url)
        await expect(banner(tab)).toBeVisible()
        await tab.waitForTimeout(750)
        expect(beacons.collect()).toBe(0)
        await context.close()
      })

      // Reboot: two purposes and a gated chat (005, 007, 008, 009, 011).
      await startServerWithSchema(chattyBakery, { freshDatabase: true })

      await test.step('APP-PAGES-CONSENT-BANNER-008: leaving without a choice stores and runs nothing', async () => {
        const context = await browser.newContext()
        const { tab, url } = await open(context)
        const chat = await stubChat(tab)
        await tab.goto(url)
        await tab.keyboard.press('Escape')
        await tab.reload()
        await tab.waitForTimeout(750)
        expect(await readStored(tab)).toBeNull()
        expect(chat.fetches()).toBe(0)
        await expect(banner(tab)).toBeVisible()
        await context.close()
      })

      await test.step('APP-PAGES-CONSENT-BANNER-005: gated scripts wait, then run on acceptance', async () => {
        const context = await browser.newContext()
        const { tab, url } = await open(context)
        const chat = await stubChat(tab)
        await tab.goto(url)
        await tab.waitForTimeout(750)
        expect(chat.fetches()).toBe(0)
        expect(await tab.evaluate(() => (window as any).chatGreeting)).toBeUndefined()
        await banner(tab).getByRole('button', { name: EN.acceptAll }).click()
        await expect.poll(() => chat.fetches()).toBe(1)
        await expect.poll(() => tab.evaluate(() => (window as any).chatGreeting)).toBe('Hello')
        await context.close()
      })

      await test.step('APP-PAGES-CONSENT-BANNER-007: Save my choices runs only the ticked purpose', async () => {
        const context = await browser.newContext()
        const { tab, url } = await open(context)
        const chat = await stubChat(tab)
        const beacons = watchBeacons(tab)
        await tab.goto(url)
        const region = banner(tab)
        await expect(region.getByRole('checkbox', { name: EN.analyticsLabel })).not.toBeChecked()
        await region.getByRole('checkbox', { name: EN.chatLabel }).check()
        await region.getByRole('button', { name: EN.saveChoices }).click()
        await expect.poll(() => chat.fetches()).toBe(1)
        await tab.waitForTimeout(750)
        expect(beacons.collect()).toBe(0)
        await context.close()
      })

      await test.step('APP-PAGES-CONSENT-BANNER-009: adding a purpose asks a returning visitor again', async () => {
        const context = await browser.newContext()
        await seedChoice(context, {
          configVersion: 'purposes:analytics',
          at: today(),
          purposes: { analytics: 'granted' },
        })
        const { tab, url } = await open(context)
        const beacons = watchBeacons(tab)
        await tab.goto(url)
        await expect(banner(tab)).toBeVisible()
        await tab.waitForTimeout(750)
        expect(beacons.collect()).toBe(0)
        await context.close()
      })

      await test.step('APP-PAGES-CONSENT-BANNER-011: Global Privacy Control beats an acceptance for analytics only', async () => {
        const context = await browser.newContext()
        await context.addInitScript(() =>
          Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true })
        )
        await seedChoice(context, {
          configVersion: 'purposes:analytics,support-chat',
          at: today(),
          purposes: { analytics: 'granted', 'support-chat': 'granted' },
        })
        const { tab, url } = await open(context)
        const chat = await stubChat(tab)
        const beacons = watchBeacons(tab)
        await tab.goto(url)
        await expect.poll(() => chat.fetches()).toBe(1)
        await tab.waitForTimeout(750)
        expect(beacons.collect()).toBe(0)
        await expect(banner(tab)).toBeHidden()
        await context.close()
      })

      // Reboot: a third-party analytics provider held by the analytics purpose.
      await startServerWithSchema(providerBakery, { freshDatabase: true })

      await test.step('APP-PAGES-CONSENT-BANNER-006: a meta.analytics provider waits for the analytics purpose', async () => {
        const context = await browser.newContext()
        const { tab, url } = await open(context)
        const plausible = await stubPlausible(tab)
        await tab.goto(url)
        await tab.waitForTimeout(750)
        expect(plausible.fetches()).toBe(0)
        await banner(tab).getByRole('button', { name: EN.acceptAll }).click()
        await expect.poll(() => plausible.fetches()).toBe(1)
        await expect.poll(() => tab.evaluate(() => (window as any).plausibleInit)).toBe(true)
        await context.close()
      })

      // Reboot: no consent block at all.
      await startServerWithSchema(unaskedBakery, { freshDatabase: true })

      await test.step('APP-PAGES-CONSENT-BANNER-002: no consent block, no banner', async () => {
        await Promise.all([
          page.waitForRequest(isCollectBeacon, { timeout: 5000 }),
          page.goto('/privacy'),
        ])
        expect(await (await page.request.get('/privacy')).text()).not.toContain(
          'data-consent-banner'
        )
      })

      // Reboot: the banner restyled app-wide through design.components.
      await startServerWithSchema(themedBakery, { freshDatabase: true })

      await test.step('APP-PAGES-CONSENT-BANNER-017: design.components restyles the card, its text and every button alike', async () => {
        await page.goto('/')
        const region = banner(page)
        await expect(region).toBeVisible()
        const card = page.locator('[data-consent-banner] [data-slot="card"]')
        await expect(card).toHaveClass(/(^|\s)rounded-none(\s|$)/)
        await expect(card).toHaveClass(/(^|\s)border-2(\s|$)/)
        expect(
          await card.evaluate((element) => getComputedStyle(element).borderTopLeftRadius)
        ).toBe('0px')
        await expect(region.getByRole('heading', { level: 2, name: EN.title })).toHaveClass(
          /(^|\s)font-serif(\s|$)/
        )
        await expect(
          page.locator('[data-consent-banner] [data-slot="card-description"]')
        ).toHaveClass(/(^|\s)italic(\s|$)/)
        const refuse = region.getByRole('button', { name: EN.refuseAll, exact: true })
        const accept = region.getByRole('button', { name: EN.acceptAll, exact: true })
        for (const button of [refuse, accept]) {
          await expect(button).toHaveClass(/(^|\s)uppercase(\s|$)/)
          expect(await button.evaluate((element) => getComputedStyle(element).textTransform)).toBe(
            'uppercase'
          )
        }
        await expect(refuse).toHaveAttribute('class', (await accept.getAttribute('class')) ?? '')
        await accept.click()
        await expect(region).toBeHidden()
      })

      // Reboot: the bakery laid out as a window-high shell whose story column scrolls.
      await startServerWithSchema(shellBakery, { freshDatabase: true })

      await test.step('APP-PAGES-CONSENT-BANNER-019: the banner never covers the end of a column that scrolls on its own', async () => {
        await page.goto('/privacy')
        const context = await browser.newContext({ viewport: { width: 390, height: 700 } })
        const { tab, url } = await open(context)
        await tab.goto(url)
        const region = banner(tab)
        await expect(region).toBeVisible()
        const column = tab.locator('#story-column')
        const contact = tab.locator('#contact')
        expect(
          await column.evaluate((element) => element.scrollHeight > element.clientHeight)
        ).toBe(true)
        await column.evaluate((element) => {
          element.scrollTop = element.scrollHeight
        })
        await expect(contact).toBeInViewport()
        expect(await boxesOverlap(contact, region)).toBe(false)
        await column.evaluate((element) => {
          element.scrollTop = 0
        })
        const isFocused = () => contact.evaluate((element) => element === document.activeElement)
        for (let step = 0; step < 40 && !(await isFocused()); step += 1) {
          await tab.keyboard.press('Tab')
        }
        await expect(contact).toBeFocused()
        await expect(contact).toBeInViewport()
        expect(await boxesOverlap(contact, region)).toBe(false)
        await context.close()
      })

      // Reboot: the page cache on, a boot-latched setting, so this server is spawned.
      await startServerWithSchema(measuredBakery, {
        mode: 'spawn',
        freshDatabase: true,
        env: { ECO_PAGE_CACHE: 'on' },
      })

      await test.step('APP-PAGES-CONSENT-BANNER-015: the cached page decides the banner in each browser', async () => {
        const first = await request.get('/')
        expect(first.headers()['cache-control']).toBe('public, max-age=300')
        const context = await browser.newContext()
        const { tab, url } = await open(context)
        await tab.goto(url)
        await banner(tab).getByRole('button', { name: EN.acceptAll }).click()
        const second = await request.get('/')
        expect(second.headers()['x-render-cache']).toBe('hit')
        expect(await second.text()).toBe(await first.text())
        await Promise.all([tab.waitForRequest(isCollectBeacon, { timeout: 5000 }), tab.reload()])
        await expect(banner(tab)).toBeHidden()
        await context.close()
      })
    }
  )

  test.fixme(
    'APP-PAGES-CONSENT-BANNER-020: while the consent notice waits for an answer, an open dialog is the topmost layer: its button is not covered, is reached by keyboard and can be pressed, and the notice is still there to answer afterwards',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the bakery's measured site, whose order page opens a long dialog on a narrow phone
      await startServerWithSchema({
        ...measuredBakery,
        pages: [
          {
            id: '3',
            name: 'order',
            path: '/order',
            components: [
              {
                type: 'button',
                props: {
                  id: 'open-order',
                  label: 'Review the order',
                  interactions: { click: { modal: 'order-dialog' } },
                },
              },
              {
                type: 'dialog',
                props: { id: 'order-dialog', title: 'Your order' },
                children: [
                  ...Array.from({ length: 6 }, (_, index) => ({
                    type: 'text',
                    element: 'p',
                    content: `Loaf ${index + 1}: country sourdough, baked this morning, sliced on request.`,
                  })),
                  {
                    type: 'button',
                    props: {
                      id: 'confirm-order',
                      label: 'Confirm the order',
                      interactions: { click: { navigate: '/privacy' } },
                    },
                  },
                ],
              },
            ],
          },
          privacyPage,
        ],
      })
      await page.setViewportSize({ width: 390, height: 640 })
      await page.goto('/order')
      const notice = page.getByRole('region', { name: EN.title })
      await expect(notice).toBeVisible()

      // WHEN: she opens the dialog without answering the notice
      await page.locator('#open-order').click()
      const dialog = page.getByRole('dialog', { name: 'Your order' })
      const confirm = dialog.getByRole('button', { name: 'Confirm the order' })
      await confirm.scrollIntoViewIfNeeded()

      // THEN: the element at the centre of the dialog's button is that button
      const onTop = await confirm.evaluate((button) => {
        const box = button.getBoundingClientRect()
        const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        return at !== null && button.contains(at)
      })
      expect(onTop).toBe(true)

      // AND: it is reached by keyboard, and its focus ring is not covered by the notice
      for (
        let step = 0;
        step < 20 && !(await confirm.evaluate((b) => b === document.activeElement));
        step++
      ) {
        await page.keyboard.press('Tab')
      }
      await expect(confirm).toBeFocused()
      const covered = await confirm.evaluate((button) => {
        const box = button.getBoundingClientRect()
        const corners = [
          [box.left + 1, box.top + 1],
          [box.right - 1, box.top + 1],
          [box.left + 1, box.bottom - 1],
          [box.right - 1, box.bottom - 1],
        ]
        return corners.some(([x, y]) => {
          const at = document.elementFromPoint(x as number, y as number)
          return at !== null && !button.contains(at)
        })
      })
      expect(covered).toBe(false)

      // AND: the page, the dialog open and the notice waiting, passes axe at WCAG 2.1 A and AA
      const audit = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
      expect(
        audit.violations.map(
          (violation) =>
            `${violation.id} at ${violation.nodes.map((node) => String(node.target)).join(', ')}`
        )
      ).toEqual([])

      // AND: it can be pressed, which takes her to the policy page
      await confirm.click()
      await expect(page).toHaveURL(/\/privacy$/)

      // THEN: the notice is still there, waiting for her answer
      await expect(notice).toBeVisible()
      await notice.getByRole('button', { name: EN.acceptAll }).click()
      await expect(notice).toBeHidden()
    }
  )

  test.fixme(
    'APP-PAGES-CONSENT-BANNER-021: the consent notice is drawn only on a page where something it asks about is counted or loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the measured bakery, whose team pages are left out of the measurement
      await startServerWithSchema({
        ...measuredBakery,
        analytics: { excludedPaths: ['/team/*'] },
        pages: [
          homePage,
          privacyPage,
          {
            id: '4',
            name: 'team-rota',
            path: '/team/rota',
            components: [{ type: 'text', element: 'h1', content: 'Bakers on duty this week' }],
          },
        ],
      })

      // WHEN: a visitor opens the home page, which is counted
      await page.goto('/')

      // THEN: the notice asks her
      await expect(page.getByRole('region', { name: EN.title })).toBeVisible()

      // WHEN: she opens the team rota, where nothing is counted or loaded
      await page.goto('/team/rota')
      await expect(page.getByRole('heading', { name: 'Bakers on duty this week' })).toBeVisible()

      // THEN: no notice is drawn there
      await expect(page.getByRole('region', { name: EN.title })).toHaveCount(0)
    }
  )

  test.fixme(
    'APP-PAGES-CONSENT-BANNER-022: at 320 and 390 pixels wide, the waiting consent notice leaves the end of the page in view: its last link is not covered and can be followed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the measured bakery, its contact link at the very end of a long home page
      await startServerWithSchema(measuredBakery)

      for (const width of [320, 390]) {
        // WHEN: a visitor on a phone this wide scrolls to the end without answering the notice
        await page.setViewportSize({ width, height: 640 })
        await page.goto('/')
        await expect(page.getByRole('region', { name: EN.title })).toBeVisible()
        const contact = page.getByRole('link', { name: 'Contact the bakery' })
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))

        // THEN: the element at the centre of the contact link is that link
        const onTop = await contact.evaluate((link) => {
          const box = link.getBoundingClientRect()
          const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
          return at !== null && link.contains(at)
        })
        expect(onTop, `${width} px`).toBe(true)
      }

      // AND: it can be followed
      await page.getByRole('link', { name: 'Contact the bakery' }).click()
      await expect(page).toHaveURL(/\/privacy$/)
    }
  )

  test.fixme(
    "APP-PAGES-CONSENT-BANNER-023: once the visitor answers the consent notice with a tap or a click, the focus goes to the start of the page's content, never to the bare document",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the measured bakery's home page, its notice waiting
      await startServerWithSchema(measuredBakery)
      await page.goto('/')
      const notice = page.getByRole('region', { name: EN.title })
      await expect(notice).toBeVisible()

      // WHEN: she refuses all with a click, the way a phone user taps it
      await notice.getByRole('button', { name: EN.refuseAll }).click()

      // THEN: the notice is gone, and the focus is at the start of the page's content,
      // so the next Tab starts from the content instead of from the top of the document
      await expect(notice).toBeHidden()
      const focusedInMain = await page.evaluate(() => {
        const main = document.querySelector('main')
        const active = document.activeElement
        return main !== null && active !== null && (active === main || main.contains(active))
      })
      expect(focusedInMain).toBe(true)
    }
  )
})
