/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the visitor's analytics opt-out
 *
 * Source story: docs/user-stories/as-end-user/pages/interactivity/analytics-opt-out.md
 * Schema: src/domain/models/app/pages/components/component-types/interactive/consent-choice.ts
 *
 * Every absence here sits beside a positive control on the same boot and the
 * same page: a beacon is observed BEFORE the opt-out, so "nothing was sent"
 * after it cannot pass because the tracker never ran in the first place.
 */

/** The one browser-storage key every consent control and the tracker share. */
const CONSENT_KEY = 'sovrium.consent'

const LABEL = 'Measure my visits'
const MEASURED = 'Your visits to this site are measured.'
const NOT_MEASURED = 'Your visits to this site are not measured.'
const SIGNAL = 'Your browser asks sites not to measure visits, so this site does not.'

/** A small shop with a privacy page carrying the choice, a pricing page, and a partner link. */
const shopApp = {
  name: 'lumen-bakery',
  analytics: true,
  pages: [
    {
      id: '1',
      name: 'privacy',
      path: '/privacy',
      components: [
        { type: 'text', element: 'h1', content: 'Privacy at Lumen Bakery' },
        {
          type: 'consent-choice',
          purpose: 'analytics',
          label: LABEL,
          grantedText: MEASURED,
          deniedText: NOT_MEASURED,
          signalText: SIGNAL,
          noScriptText: 'JavaScript is off in this browser, so none of your visits are measured.',
        },
        {
          type: 'customHTML',
          content: '<a id="partner" href="https://flour-mill.example/organic">Our flour mill</a>',
        },
      ],
    },
    {
      id: '2',
      name: 'pricing',
      path: '/pricing',
      components: [{ type: 'text', element: 'h1', content: 'Sourdough subscriptions' }],
    },
  ],
} as const

const isCollectBeacon = (request: Request): boolean =>
  request.method() === 'POST' && new URL(request.url()).pathname === '/api/analytics/collect'

const isClickBeacon = (request: Request): boolean =>
  request.method() === 'POST' && new URL(request.url()).pathname === '/api/analytics/click'

/** Counts the analytics requests a page sends from now on, by kind. */
const watchBeacons = (
  page: Page
): { readonly collect: () => number; readonly click: () => number } => {
  let collect = 0
  let click = 0
  page.on('request', (request) => {
    if (isCollectBeacon(request)) collect += 1
    if (isClickBeacon(request)) click += 1
  })
  return { collect: () => collect, click: () => click }
}

/**
 * The partner site the outgoing link points at, answered locally so the click never leaves the test.
 * On the PAGE: the harness aborts external hosts with a page-level route, which runs before any
 * context-level one.
 */
const stubPartnerSite = async (page: Page): Promise<void> => {
  await page.route('https://flour-mill.example/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Flour mill</h1>' })
  )
}

/**
 * A stored choice, written the way the control writes it, for criteria that start from one.
 * Written only while nothing is stored: an init script runs on every navigation, and must not
 * overwrite a choice the visitor makes during the test.
 */
const seedChoice = async (page: Page, analytics: 'granted' | 'denied'): Promise<void> => {
  await page.addInitScript(
    ([key, value]) => {
      if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, value)
    },
    [
      CONSENT_KEY,
      JSON.stringify({
        v: 1,
        configVersion: 'analytics',
        at: new Date().toISOString().slice(0, 10),
        purposes: { analytics },
      }),
    ] as const
  )
}

/** The same shop once it declares an analytics purpose: measuring now waits for an acceptance. */
const consentingShopApp = {
  ...shopApp,
  consent: {
    purposes: [
      {
        id: 'analytics',
        label: 'Audience measurement',
        description: 'Counts visits to see which pages help our customers.',
      },
    ],
    policyHref: '/privacy',
  },
} as const

/** The banner's Accept all, renamed by the author so the spec pins the key, not the default copy. */
const ACCEPT_ALL = 'Accept all'
const consentingShopWithStrings = {
  ...consentingShopApp,
  languages: {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
    translations: { en: { 'sovrium.consent.banner.acceptAll': ACCEPT_ALL } },
  },
} as const

test.describe('US-PAGES-INTERACTIVITY-ANALYTICS-OPT-OUT: Turn the measurement of my visits off and on', () => {
  test(
    'APP-ANALYTICS-OPT-OUT-001: should stop page views on pushState navigation and outgoing-click reports on the same page once the visitor opts out',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a site measuring its audience, and a visitor on its privacy page
      await startServerWithSchema(shopApp)
      await stubPartnerSite(page)
      const beacons = watchBeacons(page)

      // AND: their page view is sent (positive control: the tracker runs here)
      await Promise.all([
        page.waitForRequest(isCollectBeacon, { timeout: 5000 }),
        page.goto('/privacy'),
      ])

      // AND: an outgoing click is reported (positive control: the click
      // delegate runs, so the zero below is a real absence)
      await Promise.all([
        page.waitForRequest(isClickBeacon, { timeout: 5000 }),
        page.locator('#partner').click(),
      ])
      await page.goto('/privacy')
      const clickBefore = beacons.click()

      // WHEN: they press the control
      const choice = page.getByRole('button', { name: LABEL })
      await expect(choice).toHaveAttribute('aria-pressed', 'true')
      await choice.click()
      await expect(choice).toHaveAttribute('aria-pressed', 'false')
      const collectBefore = beacons.collect()

      // AND: the page moves on with pushState, the way a client-side router does
      await page.evaluate(() => history.pushState({}, '', '/pricing'))
      await page.evaluate(() => history.pushState({}, '', '/privacy'))

      // AND: they follow the outgoing link to the partner
      await page.locator('#partner').click()
      await expect(page.getByRole('heading', { name: 'Flour mill' })).toBeVisible()
      await page.waitForTimeout(750)

      // THEN: neither navigation nor the click reached the analytics endpoints
      expect(beacons.collect() - collectBefore).toBe(0)
      expect(beacons.click() - clickBefore).toBe(0)
    }
  )

  test(
    'APP-ANALYTICS-OPT-OUT-002: should keep the opt-out after a reload, on another page and in a new tab, and show the off state on load',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a visitor who opened the privacy page (positive control: measured)
      await startServerWithSchema(shopApp)
      const beacons = watchBeacons(page)
      await Promise.all([
        page.waitForRequest(isCollectBeacon, { timeout: 5000 }),
        page.goto('/privacy'),
      ])

      // AND: who opted out
      await page.getByRole('button', { name: LABEL }).click()
      const before = beacons.collect()

      // WHEN: they reload, then open another page of the site
      await page.reload()
      await page.goto('/pricing')

      // AND: they come back later in a new tab of the same browser
      const later = await page.context().newPage()
      const laterBeacons = watchBeacons(later)
      await later.goto(new URL('/privacy', page.url()).toString())
      await page.waitForTimeout(750)

      // THEN: no page view was sent from any of them
      expect(beacons.collect() - before).toBe(0)
      expect(laterBeacons.collect()).toBe(0)

      // AND: the control shows the off state from the first paint of the script
      await expect(later.getByRole('button', { name: LABEL })).toHaveAttribute(
        'aria-pressed',
        'false'
      )
      await expect(later.getByRole('status').filter({ hasText: NOT_MEASURED })).toBeVisible()
    }
  )

  test(
    'APP-ANALYTICS-OPT-OUT-003: should show the on state and send the next page view again once the visitor presses the control again',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a visitor who opted out earlier
      await startServerWithSchema(shopApp)
      await seedChoice(page, 'denied')
      const beacons = watchBeacons(page)
      await page.goto('/privacy')
      const choice = page.getByRole('button', { name: LABEL })
      await expect(choice).toHaveAttribute('aria-pressed', 'false')
      await page.waitForTimeout(750)
      expect(beacons.collect()).toBe(0)

      // WHEN: they press the control again
      await choice.click()

      // THEN: the control shows the on state and the measured status
      await expect(choice).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByRole('status').filter({ hasText: MEASURED })).toBeVisible()

      // AND: their next page view is sent again
      await Promise.all([
        page.waitForRequest(isCollectBeacon, { timeout: 5000 }),
        page.goto('/pricing'),
      ])
    }
  )

  test(
    'APP-ANALYTICS-OPT-OUT-004: should store the choice under one key as a version, the purposes version, the day and the purpose mapped to granted or denied',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a first-time visitor, with nothing stored yet
      await startServerWithSchema(shopApp)
      await page.goto('/privacy')
      expect(await page.evaluate((key) => window.localStorage.getItem(key), CONSENT_KEY)).toBeNull()

      const readStored = async (): Promise<Record<string, unknown>> =>
        JSON.parse(
          (await page.evaluate((key) => window.localStorage.getItem(key), CONSENT_KEY)) ?? 'null'
        ) as Record<string, unknown>
      const today = async (): Promise<string> =>
        page.evaluate(() => new Date().toISOString().slice(0, 10))

      // WHEN: they opt out
      const dayBefore = await today()
      await page.getByRole('button', { name: LABEL }).click()
      const dayAfter = await today()

      // THEN: one key holds exactly the four documented fields
      const denied = await readStored()
      expect(Object.keys(denied).sort()).toEqual(['at', 'configVersion', 'purposes', 'v'])
      expect(denied['v']).toBe(1)
      expect(typeof denied['configVersion']).toBe('string')
      expect((denied['configVersion'] as string).length).toBeGreaterThan(0)
      // A day, never a timestamp
      expect(denied['at']).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect([dayBefore, dayAfter]).toContain(denied['at'])
      expect(denied['purposes']).toEqual({ analytics: 'denied' })

      // AND: nothing else the site stores names the purpose
      const otherKeys = await page.evaluate(
        (key) => Object.keys(window.localStorage).filter((name) => name !== key),
        CONSENT_KEY
      )
      expect(otherKeys.filter((name) => /consent|analytics|opt/i.test(name))).toEqual([])

      // WHEN: they opt back in
      await page.getByRole('button', { name: LABEL }).click()

      // THEN: the same key now maps the purpose to granted
      const granted = await readStored()
      expect(granted['purposes']).toEqual({ analytics: 'granted' })
      expect(granted['v']).toBe(1)
    }
  )

  test(
    'APP-ANALYTICS-OPT-OUT-005: should send nothing while Global Privacy Control or Do Not Track is set, whatever the stored choice, and say so on the control',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a site measuring its audience, and a visitor who opted back in
      await startServerWithSchema(shopApp)
      await seedChoice(page, 'granted')
      const beacons = watchBeacons(page)

      // AND: their page view is sent while their browser reports no signal
      // (positive control: the stored "granted" is honoured)
      await Promise.all([
        page.waitForRequest(isCollectBeacon, { timeout: 5000 }),
        page.goto('/privacy'),
      ])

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
        // WHEN: the same visitor opens the page from a browser reporting the signal
        const signalled = await page.context().browser()!.newContext()
        const tab = await signalled.newPage()
        await tab.addInitScript(script)
        await tab.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [
          CONSENT_KEY,
          JSON.stringify({
            v: 1,
            configVersion: 'analytics',
            at: new Date().toISOString().slice(0, 10),
            purposes: { analytics: 'granted' },
          }),
        ] as const)
        const signalBeacons = watchBeacons(tab)
        await tab.goto(new URL('/privacy', page.url()).toString())
        await tab.evaluate(() => history.pushState({}, '', '/pricing'))
        await tab.waitForTimeout(750)

        // THEN: nothing is sent
        expect(signalBeacons.collect(), signal).toBe(0)

        // AND: the control is disabled, not pressed, and its status names the signal
        const choice = tab.getByRole('button', { name: LABEL })
        await expect(choice, signal).toBeDisabled()
        await expect(choice, signal).toHaveAttribute('aria-pressed', 'false')
        await expect(tab.getByRole('status').filter({ hasText: SIGNAL }), signal).toBeVisible()
        await signalled.close()
      }
      expect(beacons.collect()).toBe(1)
    }
  )

  test(
    'APP-ANALYTICS-OPT-OUT-006: should be operable from the keyboard with a visible focus, a stable name and an announced state',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a keyboard user on the privacy page
      await startServerWithSchema(shopApp)
      await page.goto('/privacy')
      const choice = page.getByRole('button', { name: LABEL })
      const status = page.getByRole('status').filter({ hasText: /measured/ })
      await expect(status).toHaveAttribute('aria-live', 'polite')

      // WHEN: they tab to the control
      for (let step = 0; step < 20; step += 1) {
        if (await choice.evaluate((element) => element === document.activeElement)) break
        await page.keyboard.press('Tab')
      }

      // THEN: it has focus, and the browser draws a focus indicator for it
      await expect(choice).toBeFocused()
      expect(await choice.evaluate((element) => element.matches(':focus-visible'))).toBe(true)
      const outline = await choice.evaluate((element) => {
        const style = getComputedStyle(element)
        return { width: style.outlineWidth, style: style.outlineStyle, ring: style.boxShadow }
      })
      expect((outline.style !== 'none' && outline.width !== '0px') || outline.ring !== 'none').toBe(
        true
      )

      // WHEN: they press Space
      await page.keyboard.press('Space')

      // THEN: the pressed state flips, the name stays, and the status says the new state
      await expect(choice).toHaveAttribute('aria-pressed', 'false')
      await expect(page.getByRole('button', { name: LABEL })).toHaveCount(1)
      await expect(status).toHaveText(NOT_MEASURED)

      // WHEN: they press Enter
      await page.keyboard.press('Enter')

      // THEN: it flips back
      await expect(choice).toHaveAttribute('aria-pressed', 'true')
      await expect(status).toHaveText(MEASURED)
    }
  )

  test(
    'APP-ANALYTICS-OPT-OUT-007: should show the control not pressed and send nothing when a site declares an analytics purpose, show the on state once the visitor accepts on the banner, and send no further page view when they press it',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a site declaring an analytics purpose, and a first-time visitor on its privacy page
      await startServerWithSchema(consentingShopWithStrings)
      const beacons = watchBeacons(page)
      await page.goto('/privacy')
      const choice = page.getByRole('button', { name: LABEL })
      await page.waitForTimeout(750)

      // THEN: the control is not pressed and nothing is sent, because consent now comes first
      await expect(choice).toHaveAttribute('aria-pressed', 'false')
      expect(beacons.collect()).toBe(0)

      // WHEN: they accept on the banner (positive control: a page view is then sent)
      await Promise.all([
        page.waitForRequest(isCollectBeacon, { timeout: 5000 }),
        page.getByRole('button', { name: ACCEPT_ALL }).click(),
      ])

      // THEN: the control shows the on state
      await expect(choice).toHaveAttribute('aria-pressed', 'true')

      // WHEN: they press the control to withdraw
      await choice.click()
      await expect(choice).toHaveAttribute('aria-pressed', 'false')
      const before = beacons.collect()
      await page.evaluate(() => history.pushState({}, '', '/pricing'))
      await page.goto('/pricing')
      await page.waitForTimeout(750)

      // THEN: no further page view is sent, on this page or the next
      expect(beacons.collect() - before).toBe(0)
    }
  )

  test(
    'APP-ANALYTICS-OPT-OUT-REGRESSION: a visitor opts out, stays opted out across pages and reloads, sees a privacy signal win, opts back in, and withdraws an acceptance given on the banner',
    { tag: '@regression' },
    async ({ page, startServerWithSchema }) => {
      await startServerWithSchema(shopApp)
      await stubPartnerSite(page)
      const beacons = watchBeacons(page)
      const choice = page.getByRole('button', { name: LABEL })

      await test.step('APP-ANALYTICS-OPT-OUT-001: opting out stops pushState page views and outgoing clicks', async () => {
        await Promise.all([
          page.waitForRequest(isCollectBeacon, { timeout: 5000 }),
          page.goto('/privacy'),
        ])
        await Promise.all([
          page.waitForRequest(isClickBeacon, { timeout: 5000 }),
          page.locator('#partner').click(),
        ])
        await page.goto('/privacy')
        const clickBefore = beacons.click()
        await expect(choice).toHaveAttribute('aria-pressed', 'true')
        await choice.click()
        await expect(choice).toHaveAttribute('aria-pressed', 'false')
        const before = beacons.collect()
        await page.evaluate(() => history.pushState({}, '', '/pricing'))
        await page.evaluate(() => history.pushState({}, '', '/privacy'))
        await page.locator('#partner').click()
        await expect(page.getByRole('heading', { name: 'Flour mill' })).toBeVisible()
        await page.waitForTimeout(750)
        expect(beacons.collect() - before).toBe(0)
        expect(beacons.click() - clickBefore).toBe(0)
      })

      await test.step('APP-ANALYTICS-OPT-OUT-002: the opt-out holds after a reload and on another page', async () => {
        const before = beacons.collect()
        await page.goto('/privacy')
        await page.reload()
        await page.goto('/pricing')
        await page.goto('/privacy')
        await page.waitForTimeout(750)
        expect(beacons.collect() - before).toBe(0)
        await expect(choice).toHaveAttribute('aria-pressed', 'false')
        await expect(page.getByRole('status').filter({ hasText: NOT_MEASURED })).toBeVisible()
      })

      await test.step('APP-ANALYTICS-OPT-OUT-004: the stored choice has the documented shape', async () => {
        const stored = JSON.parse(
          (await page.evaluate((key) => window.localStorage.getItem(key), CONSENT_KEY)) ?? 'null'
        ) as Record<string, unknown>
        expect(Object.keys(stored).sort()).toEqual(['at', 'configVersion', 'purposes', 'v'])
        expect(stored['at']).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        expect(stored['purposes']).toEqual({ analytics: 'denied' })
      })

      await test.step('APP-ANALYTICS-OPT-OUT-006: the control works from the keyboard', async () => {
        await choice.focus()
        await page.keyboard.press('Space')
        await expect(choice).toHaveAttribute('aria-pressed', 'true')
        await page.keyboard.press('Enter')
        await expect(choice).toHaveAttribute('aria-pressed', 'false')
        await expect(page.getByRole('button', { name: LABEL })).toHaveCount(1)
      })

      await test.step('APP-ANALYTICS-OPT-OUT-003: opting back in resumes measuring', async () => {
        await choice.click()
        await expect(choice).toHaveAttribute('aria-pressed', 'true')
        await expect(page.getByRole('status').filter({ hasText: MEASURED })).toBeVisible()
        await Promise.all([
          page.waitForRequest(isCollectBeacon, { timeout: 5000 }),
          page.goto('/pricing'),
        ])
      })

      await test.step('APP-ANALYTICS-OPT-OUT-005: Global Privacy Control wins over a stored opt-in', async () => {
        const signalled = await page.context().browser()!.newContext()
        const tab = await signalled.newPage()
        await tab.addInitScript(() =>
          Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true })
        )
        const signalBeacons = watchBeacons(tab)
        await tab.goto(new URL('/privacy', page.url()).toString())
        await tab.waitForTimeout(750)
        expect(signalBeacons.collect()).toBe(0)
        await expect(tab.getByRole('button', { name: LABEL })).toBeDisabled()
        await expect(tab.getByRole('status').filter({ hasText: SIGNAL })).toBeVisible()
        await signalled.close()
      })

      await test.step('APP-ANALYTICS-OPT-OUT-007: with an analytics purpose the control withdraws an acceptance', async () => {
        await startServerWithSchema(consentingShopWithStrings, { freshDatabase: true })
        const consenting = watchBeacons(page)
        await page.goto('/privacy')
        await expect(choice).toHaveAttribute('aria-pressed', 'false')
        await Promise.all([
          page.waitForRequest(isCollectBeacon, { timeout: 5000 }),
          page.getByRole('button', { name: ACCEPT_ALL }).click(),
        ])
        await expect(choice).toHaveAttribute('aria-pressed', 'true')
        await choice.click()
        const before = consenting.collect()
        await page.goto('/pricing')
        await page.waitForTimeout(750)
        expect(consenting.collect() - before).toBe(0)
      })
    }
  )
})
