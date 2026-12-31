/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { recordAnimationStarts, startedAnimations } from '@/specs/fixtures/animation-events'
import {
  expectAtRest,
  expectInFlight,
  holdRequests as holdCountedRequests,
} from '@/specs/fixtures/in-flight'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { BrowserContext, Frame, Page, Route } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * The two `openUrl` scenarios (CLICK-005 same tab, CLICK-006 new tab) NAVIGATE
 * the browser to `https://example.com` — a PUBLIC third-party host.
 *
 * The hermetic safety net in `specs/fixtures.ts` (`page.route('**\/*')`, abort
 * every non-local request) is registered on the FIXTURE PAGE, and a `page.route`
 * covers only that one Page. Without this stub:
 *
 *  - same tab — the navigation is ABORTED, so the tab holds an EMPTY document. `toHaveURL` still
 *   passes, because Chromium keeps the requested URL on the frame.
 *  - new tab   — `window.open` creates a NEW Page, which inherits NO page routes,
 *    so the popup reaches the real internet. Whenever that outbound leg is slow, throttled or
 *    blocked, Chromium commits an error page and the
 *    assertion fails with `chrome-error://chromewebdata/`.
 *
 * Serving the destination locally on BOTH channels removes the network from the
 * measurement. What these steps pin is the URL the implementation OPENED and in
 * which tab it opened it; whether example.com answers is not part of that
 * contract. A `context.route` is the only channel a popup consults, and the
 * `page.route` is registered here (after the fixture's catch-all) so it wins —
 * Playwright evaluates page routes last-registered-first.
 */
const EXTERNAL_DESTINATION_HOST = 'example.com'

const isExternalDestination = (url: URL): boolean => url.hostname === EXTERNAL_DESTINATION_HOST

const fulfillExternalDestination = (route: Route): Promise<void> =>
  route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>Example Domain</title></head><body>Example Domain</body></html>',
  })

/**
 * Stub the external `openUrl` destination. Pass `context` whenever the scenario
 * opens a NEW TAB — that popup is a separate Page and consults context routes
 * only.
 */
const stubExternalDestination = async (page: Page, context?: BrowserContext): Promise<void> => {
  await page.route(isExternalDestination, fulfillExternalDestination)
  if (context) await context.route(isExternalDestination, fulfillExternalDestination)
}

/**
 * A form submitted by a button OUTSIDE it (`click.submitForm`) must wait for the
 * form's script exactly as the form's own submit does (APP-PAGES-INTERACTION-
 * CLICK-013, -014). The engine draws a JSON-only form's submit disabled until
 * its script has wired it; `form.requestSubmit()` — what `submitForm` calls —
 * ignores a disabled submit, so without its own check the button would post the
 * form's values, a password included, to the page's own address and land the
 * reader on an error page.
 *
 * The click script that implements `submitForm` is inline in the page, so it
 * runs even while the page's asset scripts have not: these specs model that
 * window by keeping the assets from arriving, then prove the button is a wait,
 * not a lock, by pressing it again once they arrive.
 */
const NEWSLETTER_ENDPOINT_PATTERN = /\/api\/mock\/subscribe/

/** Every script the page serves — aborting them models a page whose scripts have not run yet. */
const PAGE_SCRIPT_PATTERN = /\/assets\/.*\.js(\?|$)/

/** The sign-in form's own island chunk — held back after the page runtime has run. */
const AUTH_FORM_ISLAND_PATTERN = /\/assets\/islands\/(?:chunks\/)?auth-form-island-[^/]*\.js(\?|$)/

/**
 * Hold every request matching `pattern` in flight until `release()` — a chunk
 * that has not arrived YET.
 *
 * Held, never aborted. Once the page runtime is running, an island chunk whose
 * fetch FAILS is read as a stale deploy and the runtime reloads the page once
 * to fetch the current one (`stale-chunk-reload.ts`). An aborted chunk
 * therefore produces a document load of its own, which these specs would then
 * blame on the button, and how soon it lands decides whether they see it. A
 * request still pending has failed at nothing, so the page stays exactly in the
 * window the specs mean to model.
 */
async function holdRequests(page: Page, pattern: RegExp): Promise<() => Promise<void>> {
  const held: Route[] = []
  await page.route(pattern, (route) => {
    held.push(route)
  })
  return async () => {
    await page.unroute(pattern)
    // The page these requests belonged to may already be gone, which
    // cancels them; only a still-live one needs letting through.
    await Promise.all(held.map((route) => route.continue().catch(() => undefined)))
  }
}

/** A newsletter form bound to a custom JSON endpoint, submitted from a button in the page header. */
const NEWSLETTER_FROM_HEADER_APP = {
  name: 'test-app',
  pages: [
    {
      name: 'Newsletter',
      path: '/newsletter',
      meta: { lang: 'en-US', title: 'Newsletter' },
      components: [
        {
          type: 'button',
          props: { 'data-testid': 'header-subscribe' },
          interactions: { click: { submitForm: '#newsletter-form' } },
          children: ['Subscribe from the header'],
        },
        {
          type: 'form',
          props: { id: 'newsletter-form' },
          endpoint: { url: '/api/mock/subscribe', method: 'POST', submitLabel: 'Subscribe' },
          fields: [{ field: 'email', control: 'email', label: 'Email address' }],
        },
      ],
    },
  ],
} as const

/** A sign-in form submitted from a separate "Sign in" button, landing on a page only a signed-in reader may open. */
const SIGN_IN_FROM_BUTTON_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      name: 'login',
      path: '/login',
      meta: { lang: 'en-US', title: 'Login' },
      components: [
        {
          type: 'form',
          props: { id: 'login-form' },
          action: {
            type: 'auth',
            method: 'login',
            strategy: 'email',
            onSuccess: { navigate: '/dashboard' },
          },
        },
        {
          type: 'button',
          props: { 'data-testid': 'outside-sign-in' },
          interactions: { click: { submitForm: '#login-form' } },
          children: ['Sign in from here'],
        },
      ],
    },
    {
      name: 'dashboard',
      path: '/dashboard',
      access: 'authenticated',
      meta: { lang: 'en-US', title: 'Dashboard' },
      components: [{ type: 'text', element: 'h1', content: 'Welcome to Dashboard' }],
    },
  ],
} as const

/**
 * Every request, from now on, that could carry a form's values away from the
 * page: one whose URL names `needle`, and every non-GET request at all — a
 * native submit posts its values in the body, where no URL shows them.
 */
function outgoingSubmits(page: Page, needle: string): () => readonly string[] {
  const seen: string[] = []
  page.on('request', (request) => {
    if (request.url().includes(needle) || request.method() !== 'GET') {
      seen.push(`${request.method()} ${request.url()}`)
    }
  })
  return () => seen
}

/** Every document the main frame loads from now on — a submit that leaves the page loads one. */
function documentLoads(page: Page): () => readonly string[] {
  const loads: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() === 'document' && request.frame() === page.mainFrame()) {
      loads.push(`${request.method()} ${request.url()}`)
    }
  })
  return () => loads
}

/**
 * Give a submit the moment it needs to leave the page, if it is going to. A
 * click does not wait for the navigation it starts, so a read straight after it
 * would read the page before a leaking submit lands — an absence that proves
 * nothing.
 */
async function settleAfterPress(page: Page): Promise<void> {
  await page
    .waitForEvent('framenavigated', {
      predicate: (frame) => frame === page.mainFrame(),
      timeout: 2000,
    })
    .catch(() => undefined)
  await page.waitForLoadState('load')
}

/**
 * E2E Tests for User-Triggered Interactions (Click + Hover)
 *
 * Source: src/domain/models/app/pages/components/component-types/modules/interaction.ts
 *
 * Test Organization:
 * 1. @spec tests - One per AC (24 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE hand-written multi-server test covering every @spec
 */

// ── An endpoint form sent from outside, while its request is on its way ──────
//
// The submit-by-selector button reaches the same in-flight guard as the
// form's own submit: the form's submit shows it is working, a second press of
// the outside button sends nothing more, and the answer gives the submit back.
// The guard only ever releases what it locked: a button its author declared
// disabled, which the page script never enabled, stays disabled throughout.

/** The newsletter page, plus an unsubscribe button its author keeps disabled. */
const NEWSLETTER_WITH_CLOSED_BUTTON_APP = {
  ...NEWSLETTER_FROM_HEADER_APP,
  pages: [
    {
      ...NEWSLETTER_FROM_HEADER_APP.pages[0],
      components: [
        ...NEWSLETTER_FROM_HEADER_APP.pages[0].components,
        {
          type: 'button',
          content: 'Unsubscribe',
          props: { id: 'unsubscribe-btn', disabled: true },
          action: { type: 'fetch', url: '/api/mock/unsubscribe', method: 'POST' },
        },
      ],
    },
  ],
} as const

/** A French phone menu: a button toggling a hidden navigation drawer. */
const DISCLOSURE_TOGGLE_APP = {
  name: 'repro-toggle-a11y',
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'fr-FR', title: 'Menu' },
      components: [
        {
          type: 'button',
          content: 'Menu',
          interactions: { click: { toggleElement: '#tiroir' } },
        },
        {
          type: 'container',
          element: 'nav',
          props: { id: 'tiroir', 'aria-label': 'Menu', style: { display: 'none' } },
          children: [
            { type: 'link', props: { href: '/a' }, content: 'Premier lien' },
            { type: 'link', props: { href: '/b' }, content: 'Second lien' },
          ],
        },
      ],
    },
  ],
} as const

/** A filters panel drawn as a non-modal dialog, opened by a button. */
const DIALOG_TOGGLE_APP = {
  name: 'toggle-dialog-panel',
  pages: [
    {
      name: 'catalogue',
      path: '/',
      meta: { lang: 'en-US', title: 'Catalogue' },
      components: [
        {
          type: 'button',
          content: 'Filters',
          interactions: { click: { toggleElement: '#filters' } },
        },
        {
          type: 'container',
          props: {
            id: 'filters',
            role: 'dialog',
            'aria-label': 'Filters',
            style: { display: 'none' },
          },
          children: [
            { type: 'link', props: { href: '/?in-stock=1' }, content: 'In stock only' },
            { type: 'link', props: { href: '/?sale=1' }, content: 'On sale' },
          ],
        },
        { type: 'text', element: 'h1', content: 'Catalogue' },
      ],
    },
  ],
} as const

/**
 * APP-PAGES-INTERACTION-CLICK-019 and -020: an orders dashboard whose three
 * summaries lead to the orders page, each written a documented way (a card's
 * `interactions.click.navigate`, an item's `action: navigate`, an item's
 * `interactions.click.navigate`), beside a button with the same navigation.
 */
const clickableSummariesApp = {
  name: 'order-desk',
  pages: [
    {
      name: 'dashboard',
      path: '/',
      meta: { lang: 'en-GB', title: 'Dashboard', description: 'Recent orders' },
      components: [
        {
          type: 'card',
          title: 'Order 1043',
          description: 'Ada Lovelace, 120 EUR',
          interactions: { click: { navigate: '/orders' } },
        },
        {
          type: 'item',
          title: 'Order 1044',
          description: 'Ada Lovelace, 80 EUR',
          action: { type: 'navigate', path: '/orders' },
        },
        {
          type: 'item',
          title: 'Order 1045',
          description: 'Ada Lovelace, 60 EUR',
          interactions: { click: { navigate: '/orders' } },
        },
        {
          type: 'button',
          label: 'All orders',
          interactions: { click: { navigate: '/orders' } },
        },
      ],
    },
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Every order' },
      components: [{ type: 'text', element: 'h1', content: 'Orders' }],
    },
  ],
} as const

/**
 * APP-PAGES-INTERACTION-CLICK-021: an orders dashboard whose Order 1043 card
 * leads to the orders page and holds its own controls (a Refund button with
 * its own navigation, a Help link, a note field), beside an untitled card that
 * leads there too and holds a Refund button.
 */
const cardWithControlsApp = {
  name: 'order-desk',
  pages: [
    {
      name: 'dashboard',
      path: '/',
      meta: { lang: 'en-GB', title: 'Dashboard', description: 'Recent orders' },
      components: [
        {
          type: 'card',
          title: 'Order 1043',
          description: 'Ada Lovelace, 120 EUR',
          interactions: { click: { navigate: '/orders' } },
          children: [
            { type: 'button', label: 'Refund', interactions: { click: { navigate: '/refunds' } } },
            { type: 'link', props: { href: '/help' }, content: 'Help' },
            { type: 'input', props: { name: 'note', 'aria-label': 'Note for the packer' } },
          ],
        },
        {
          type: 'card',
          interactions: { click: { navigate: '/orders' } },
          children: [
            { type: 'text', element: 'p', content: 'Grace Hopper, 80 EUR' },
            {
              type: 'button',
              label: 'Refund Grace',
              interactions: { click: { navigate: '/refunds' } },
            },
          ],
        },
      ],
    },
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Every order' },
      components: [{ type: 'text', element: 'h1', content: 'Orders' }],
    },
    {
      name: 'refunds',
      path: '/refunds',
      meta: { lang: 'en-GB', title: 'Refunds', description: 'Refunds' },
      components: [{ type: 'text', element: 'h1', content: 'Refunds' }],
    },
    {
      name: 'help',
      path: '/help',
      meta: { lang: 'en-GB', title: 'Help', description: 'Help' },
      components: [{ type: 'text', element: 'h1', content: 'Help' }],
    },
  ],
} as const

/**
 * APP-PAGES-INTERACTION-CLICK-022: a pricing page whose cards and items lead
 * everywhere a button's navigation may lead: another site in a new tab, a mail
 * and a phone address, a section of the page, the page with a query, a page of
 * the app in a new tab, and one that names a script address.
 */
const farDestinationsApp = {
  name: 'corner-shop',
  pages: [
    {
      name: 'pricing',
      path: '/pricing',
      meta: { lang: 'en-GB', title: 'Pricing', description: 'Our plans' },
      components: [
        {
          type: 'card',
          title: 'Partner help',
          interactions: {
            click: { navigate: 'https://partners.example.org/help', openInNewTab: true },
          },
        },
        {
          type: 'item',
          title: 'Write to sales',
          action: { type: 'navigate', path: 'mailto:sales@example.com' },
        },
        {
          type: 'item',
          title: 'Call the shop',
          interactions: { click: { navigate: 'tel:+33199004567' } },
        },
        { type: 'card', title: 'Compare plans', interactions: { click: { navigate: '#plans' } } },
        {
          type: 'card',
          title: 'Annual billing',
          interactions: { click: { navigate: '?billing=annual' } },
        },
        {
          type: 'item',
          title: 'Order archive',
          action: { type: 'navigate', path: '/orders', openInNewTab: true },
        },
        {
          type: 'card',
          title: 'Run a script',
          interactions: { click: { navigate: 'javascript:alert(1)' } },
        },
        { type: 'text', element: 'h2', content: 'Plans', props: { id: 'plans' } },
      ],
    },
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Every order' },
      components: [{ type: 'text', element: 'h1', content: 'Orders' }],
    },
  ],
} as const

/**
 * APP-PAGES-INTERACTION-CLICK-023: a list of two orders, the first of which
 * leads to the orders page.
 */
const orderListApp = {
  name: 'order-desk',
  pages: [
    {
      name: 'dashboard',
      path: '/',
      meta: { lang: 'en-GB', title: 'Dashboard', description: 'Recent orders' },
      components: [
        {
          type: 'list',
          children: [
            {
              type: 'item',
              title: 'Order 1043',
              action: { type: 'navigate', path: '/orders' },
            },
            { type: 'item', title: 'Order 1044' },
          ],
        },
      ],
    },
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Every order' },
      components: [{ type: 'text', element: 'h1', content: 'Orders' }],
    },
  ],
} as const

/** One lap of the tab order from the top of the page: each stop as `role:name`. */
async function tabLap(page: Page): Promise<string[]> {
  await page.locator('body').focus()
  const reached: string[] = []
  for (let press = 0; press < 30; press++) {
    await page.keyboard.press('Tab')
    const stop = await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null
      if (active === null || active === document.body) return ''
      if (active.dataset['tabLap'] === 'met') return 'lap'
      active.dataset['tabLap'] = 'met'
      const name = active.getAttribute('aria-label') ?? (active.textContent ?? '').trim()
      return `${active.tagName.toLowerCase()}:${name}`
    })
    if (stop === 'lap') break
    if (stop !== '') reached.push(stop)
  }
  return reached
}

/** An `<a>` whose content, before it closes, opens another link or a control. */
const LINK_HOLDING_A_CONTROL =
  /<a\b[^>]*>(?:(?!<\/a>)[\s\S])*?<(?:a|button|input|select|textarea)\b/

/** The served markup without its inline scripts, whose code (`j<a.length`) is not markup. */
const markupOf = (html: string): string => html.replace(/<script\b[\s\S]*?<\/script>/gi, '')

/**
 * APP-PAGES-INTERACTION-CLICK-024: a pottery studio's cards that lead to a
 * page and hold media with controls, an embedded page, or custom markup
 * carrying a link of its own.
 */
const cardsWithMediaApp = {
  name: 'clay-studio',
  pages: [
    {
      name: 'studio',
      path: '/',
      meta: { lang: 'en-GB', title: 'Studio', description: 'The studio' },
      components: [
        {
          type: 'card',
          title: 'Kiln tour',
          interactions: { click: { navigate: '/tours' } },
          children: [{ type: 'video', props: { src: '/videos/kiln-tour.mp4', controls: true } }],
        },
        {
          type: 'card',
          title: 'Glaze notes',
          interactions: { click: { navigate: '/glazes' } },
          children: [
            {
              type: 'customHTML',
              content: '<p>Start with the <a href="/glazes/celadon">celadon recipe</a>.</p>',
            },
          ],
        },
        {
          type: 'card',
          title: 'Studio radio',
          interactions: { click: { navigate: '/radio' } },
          children: [{ type: 'audio', props: { src: '/audio/studio-radio.mp3', controls: true } }],
        },
      ],
    },
  ],
} as const

/** An `<a>` whose content, before it closes, opens a link, a control, media or an embedded page. */
const LINK_HOLDING_MEDIA =
  /<a\b[^>]*>(?:(?!<\/a>)[\s\S])*?<(?:a|button|input|select|textarea|video|audio|iframe)\b/

test.describe('US-PAGES-INTERACTIVITY-INTERACTIONS-001: User-Triggered Interactions', () => {
  // The openUrl interaction tests navigate the browser to `https://example.com`.
  // The hermetic E2E fixture (specs/fixtures.ts) aborts non-local requests,
  // which would abort that same-tab navigation before it commits. Fulfill
  // example.com with a stub HTML response so the navigation commits and the
  // openUrl URL assertions still verify the behaviour — without a real fetch.
  test.beforeEach(async ({ page }) => {
    await page.route('**/example.com/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html></html>',
      })
    )
  })

  // ============================================================================
  // SPECIFICATION TESTS (@spec) — Click sub-group
  // ============================================================================

  test(
    'APP-PAGES-INTERACTION-CLICK-001: should play a pulse animation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button with click animation 'pulse'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { click: { animation: 'pulse' } },
                children: ['Click Me'],
              },
            ],
          },
        ],
      })

      // WHEN: user clicks the button
      await page.goto('/')
      const button = page.locator('button')
      await recordAnimationStarts(button)
      await button.click()

      // THEN: it should play a pulse animation
      await expect.poll(() => startedAnimations(page)).toContain('sv-click-pulse')
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-002: should play a ripple animation from the click point',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button with click animation 'ripple'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { click: { animation: 'ripple' } },
                children: ['Click Me'],
              },
            ],
          },
        ],
      })

      // WHEN: user clicks the button
      await page.goto('/')
      const button = page.locator('button')
      await recordAnimationStarts(button)
      await button.click()

      // THEN: it should play a ripple animation from the click point
      await expect.poll(() => startedAnimations(page)).toContain('sv-click-ripple')
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-003: should navigate to the contact page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button with navigate to '/contact'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { click: { navigate: '/contact' } },
                children: ['Contact Us'],
              },
            ],
          },
          {
            name: 'Contact',
            path: '/contact',
            meta: { lang: 'en-US', title: 'Contact' },
            components: [],
          },
        ],
      })

      // WHEN: user clicks the button
      await page.goto('/')
      const button = page.locator('button')
      await button.click()

      // THEN: it should navigate to the contact page
      await expect(page).toHaveURL('/contact')
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-004: should navigate to the pricing section on the same page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button with navigate to anchor '#pricing-section'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { click: { navigate: '#pricing-section' } },
                children: ['See Pricing'],
              },
              {
                type: 'container',
                props: { id: 'pricing-section' },
                children: ['Pricing Content'],
              },
            ],
          },
        ],
      })

      // WHEN: user clicks the button
      await page.goto('/')
      const button = page.locator('button')
      await button.click()

      // THEN: it should navigate to the pricing section on the same page
      await expect(page).toHaveURL('/#pricing-section')
      const section = page.locator('#pricing-section')
      await expect(section).toBeInViewport()
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-005: should open the URL in the same tab',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button with openUrl to external site
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { click: { openUrl: 'https://example.com' } },
                children: ['Visit Example'],
              },
            ],
          },
        ],
      })

      // The destination is a public host — serve it locally (see
      // `stubExternalDestination`). Same tab, so no popup channel is needed.
      await stubExternalDestination(page)

      // WHEN: user clicks the button
      await page.goto('/')
      const button = page.locator('button')

      // THEN: it should open the URL in the same tab
      const navigationPromise = page.waitForURL('https://example.com')
      await button.click()
      await navigationPromise
      // THEN: assertion
      await expect(page).toHaveURL('https://example.com')
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-006: should open the URL in a new tab',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, context }) => {
      // GIVEN: a button with openUrl and openInNewTab true
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { click: { openUrl: 'https://example.com', openInNewTab: true } },
                children: ['Visit Example'],
              },
            ],
          },
        ],
      })

      // The destination is a public host and this scenario opens a NEW TAB —
      // the popup is a separate Page, so the context channel is required.
      await stubExternalDestination(page, context)

      // WHEN: user clicks the button
      await page.goto('/')
      const button = page.locator('button')

      // THEN: it should open the URL in a new tab
      const newPagePromise = context.waitForEvent('page')
      await button.click()
      const newPage = await newPagePromise
      // THEN: assertion
      await expect(newPage).toHaveURL('https://example.com')
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-007: should smoothly scroll to the hero section',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button with scrollTo '#hero-section'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { click: { scrollTo: '#hero-section' } },
                children: ['Scroll to Hero'],
              },
              {
                type: 'container',
                props: { id: 'hero-section', style: 'margin-top: 2000px' },
                children: ['Hero Content'],
              },
            ],
          },
        ],
      })

      // WHEN: user clicks the button
      await page.goto('/')
      const button = page.locator('button')
      await button.click()

      // THEN: it should smoothly scroll to the hero section
      const section = page.locator('#hero-section')
      await expect(section).toBeInViewport()
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-008: should show the mobile menu if hidden, or hide it if shown',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button with toggleElement '#mobile-menu'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { click: { toggleElement: '#mobile-menu' } },
                children: ['Toggle Menu'],
              },
              {
                type: 'container',
                element: 'nav',
                props: { id: 'mobile-menu', style: 'display: none' },
                children: ['Menu Items'],
              },
            ],
          },
        ],
      })

      // WHEN: user clicks the button
      await page.goto('/')
      const button = page.locator('button')
      const menu = page.locator('#mobile-menu')

      // THEN: it should show the mobile menu if hidden, or hide it if shown
      await expect(menu).toBeHidden()
      await button.click()
      await expect(menu).toBeVisible()
      await button.click()
      // THEN: assertion
      await expect(menu).toBeHidden()
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-009: should submit the contact form',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button with submitForm '#contact-form'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'form',
                props: { id: 'contact-form', action: '/submit', method: 'POST' },
                children: [
                  { type: 'input', props: { name: 'email' } },
                  {
                    type: 'button',
                    props: {},
                    interactions: { click: { submitForm: '#contact-form' } },
                    children: ['Submit'],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user clicks the button
      await page.goto('/')
      const button = page.locator('button')

      // THEN: it should submit the contact form
      const submitPromise = page.waitForRequest((request) => request.url().includes('/submit'))
      await button.click()
      const submittedRequest = await submitPromise
      expect(submittedRequest.url()).toContain('/submit')
      expect(submittedRequest.method()).toBe('POST')
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-010: should play pulse animation then navigate to signup page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button with animation 'pulse' and navigate '/signup'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { click: { animation: 'pulse', navigate: '/signup' } },
                children: ['Sign Up'],
              },
            ],
          },
          {
            name: 'Signup',
            path: '/signup',
            meta: { lang: 'en-US', title: 'Signup' },
            components: [],
          },
        ],
      })

      // WHEN: user clicks the button
      await page.goto('/')
      const button = page.locator('button')
      await recordAnimationStarts(button)
      await button.click()

      // THEN: it should play pulse animation then navigate to signup page
      await expect.poll(() => startedAnimations(page)).toContain('sv-click-pulse')
      await expect(page).toHaveURL('/signup')
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-011: should play a bounce animation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button with animation 'bounce'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { click: { animation: 'bounce' } },
                children: ['Bounce'],
              },
            ],
          },
        ],
      })

      // WHEN: user clicks the button
      await page.goto('/')
      const button = page.locator('button')
      await recordAnimationStarts(button)
      await button.click()

      // THEN: it should play a bounce animation
      await expect.poll(() => startedAnimations(page)).toContain('sv-click-bounce')
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-012: should not play any animation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button with animation 'none'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { click: { animation: 'none' } },
                children: ['No Animation'],
              },
            ],
          },
        ],
      })

      // WHEN: user clicks the button
      await page.goto('/')
      const button = page.locator('button')
      await recordAnimationStarts(button)
      await button.click()

      // THEN: it should not play any animation
      await page.waitForTimeout(400)
      expect(await startedAnimations(page)).toEqual([])
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-013: a button that submits an endpoint form by selector does nothing before the page scripts have run, and sends the form once they have',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a newsletter form bound to a JSON endpoint, and a header button
      // that submits it by selector — opened by a browser that has the page but
      // has not run its scripts yet (a slow connection, a blocked asset). The
      // form's own submit is disabled until its script wires it; the header
      // button must wait the same way.
      await startServerWithSchema(NEWSLETTER_FROM_HEADER_APP)
      await page.route(NEWSLETTER_ENDPOINT_PATTERN, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
      )
      const submits = outgoingSubmits(page, 'reader')
      await page.route(PAGE_SCRIPT_PATTERN, (route) => route.abort())
      await page.goto('/newsletter')
      const loads = documentLoads(page)

      const email = page.getByLabel('Email address')
      const ownSubmit = page.locator('#newsletter-form button[type="submit"]')
      await email.fill('reader@example.com')
      await expect(ownSubmit).toBeDisabled()

      // WHEN: the reader presses the header button
      await page.getByTestId('header-subscribe').click()
      await settleAfterPress(page)

      // THEN: nothing left the page — no document was loaded, no request of any
      // method carried the form, and the address is the one the reader opened
      expect(loads()).toEqual([])
      expect(submits()).toEqual([])
      expect(new URL(page.url()).pathname).toBe('/newsletter')
      expect(new URL(page.url()).search).toBe('')

      // AND: the reader keeps what they typed, and the form still says it is
      // not ready
      await expect(email).toHaveValue('reader@example.com')
      await expect(ownSubmit).toBeDisabled()

      // WHEN (control): the scripts arrive and the reader presses the header
      // button again
      await page.unroute(PAGE_SCRIPT_PATTERN)
      await page.goto('/newsletter')
      await expect(ownSubmit).toBeEnabled()
      await email.fill('reader@example.com')
      const sent = page.waitForRequest(
        (request) => NEWSLETTER_ENDPOINT_PATTERN.test(request.url()) && request.method() === 'POST'
      )
      await page.getByTestId('header-subscribe').click()

      // THEN: the form is sent to its endpoint as JSON — the guard above is a
      // wait, not a lock
      expect((await sent).postDataJSON()).toMatchObject({ email: 'reader@example.com' })
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-014: a button that submits a sign-in form by selector sends nothing while the form is still being set up, and signs the reader in once it is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: a sign-in form, a "Sign in from here" button that submits it by
      // selector, and a registered reader. The page's runtime has run, but the
      // sign-in form's own script has not arrived yet — the window between the
      // page becoming interactive and the form being taken over. Until then
      // the form's submit is disabled, and the button must not go around it:
      // a native submit would post the email and the password to the page's
      // own address.
      await startServerWithSchema(SIGN_IN_FROM_BUTTON_APP)
      await signUp({ email: 'reader@example.com', password: 'ReaderPass123!', name: 'Reader' })
      await page.context().clearCookies()
      const submits = outgoingSubmits(page, 'ReaderPass123')
      const releaseAuthForm = await holdRequests(page, AUTH_FORM_ISLAND_PATTERN)
      const runtimeServed = page.waitForResponse(
        (response) => /\/assets\/client\.js(\?|$)/.test(response.url()) && response.ok()
      )
      await page.goto('/login')
      await runtimeServed
      await page.waitForLoadState('load')
      const loads = documentLoads(page)

      const ownSubmit = page.locator('#login-form button[type="submit"]')
      await page.locator('#login-form input[type="email"]').fill('reader@example.com')
      await page.locator('#login-form input[type="password"]').fill('ReaderPass123!')
      await expect(ownSubmit).toBeDisabled()

      // WHEN: the reader presses the button outside the form
      await page.getByTestId('outside-sign-in').click()
      await settleAfterPress(page)

      // THEN: nothing left the page — no document was loaded, no request of any
      // method carried the password, and the address is still the sign-in page
      expect(loads()).toEqual([])
      expect(submits()).toEqual([])
      expect(new URL(page.url()).pathname).toBe('/login')
      expect(new URL(page.url()).search).toBe('')

      // AND: no session was opened behind the reader's back
      const cookies = await page.context().cookies()
      expect(cookies.filter((cookie) => /session/i.test(cookie.name))).toEqual([])

      // WHEN (control): the form's script arrives and the reader presses the
      // same button again
      await releaseAuthForm()
      await page.goto('/login')
      await waitForIslandReady(page)
      await expect(ownSubmit).toBeEnabled()
      await page.locator('#login-form input[type="email"]').fill('reader@example.com')
      await page.locator('#login-form input[type="password"]').fill('ReaderPass123!')
      await page.getByTestId('outside-sign-in').click()

      // THEN: the reader is signed in and lands on the page only a signed-in
      // reader may open — the guard above is a wait, not a lock
      await expect(page).toHaveURL(/\/dashboard/)
      await expect(page.locator('h1')).toContainText('Welcome to Dashboard')
    }
  )

  // ============================================================================
  // SPECIFICATION TESTS (@spec) — Hover sub-group
  // ============================================================================

  test(
    'APP-PAGES-INTERACTION-CLICK-016: a toggleElement button is a disclosure: aria-controls names its target, aria-expanded follows it, and Escape closes it with the focus back on the button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a French phone menu: a button toggling a hidden navigation drawer
      await startServerWithSchema(DISCLOSURE_TOGGLE_APP)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/')
      const button = page.getByRole('button', { name: 'Menu' })
      const drawer = page.locator('#tiroir')

      // THEN: before any press, the button names its target and reads collapsed
      await expect(button).toHaveAttribute('aria-controls', 'tiroir')
      await expect(button).toHaveAttribute('aria-expanded', 'false')

      // WHEN: a keyboard user presses it
      await button.focus()
      await page.keyboard.press('Enter')

      // THEN: the drawer shows, the button reads expanded and keeps the focus
      await expect(drawer).toBeVisible()
      await expect(button).toHaveAttribute('aria-expanded', 'true')
      await expect(button).toBeFocused()

      // WHEN: she tabs into the drawer, then presses Escape
      await page.keyboard.press('Tab')
      await expect(page.getByRole('link', { name: 'Premier lien' })).toBeFocused()
      await page.keyboard.press('Escape')

      // THEN: the drawer closes, the button reads collapsed and has the focus back
      await expect(drawer).toBeHidden()
      await expect(button).toHaveAttribute('aria-expanded', 'false')
      await expect(button).toBeFocused()

      // WHEN: it is opened again and closed by a second press
      await page.keyboard.press('Enter')
      await expect(button).toHaveAttribute('aria-expanded', 'true')
      await page.keyboard.press('Enter')

      // THEN: the button reads collapsed again
      await expect(drawer).toBeHidden()
      await expect(button).toHaveAttribute('aria-expanded', 'false')
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-017: a toggleElement target that is a non-modal dialog takes the focus when it opens and gives it back to its button when Escape closes it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a filters panel drawn as a non-modal dialog, opened by a button
      await startServerWithSchema(DIALOG_TOGGLE_APP)
      await page.goto('/')
      const button = page.getByRole('button', { name: 'Filters' })

      // WHEN: the reader opens the panel from the keyboard
      await button.focus()
      await page.keyboard.press('Enter')

      // THEN: the panel shows and the focus moves to its first control
      await expect(page.getByRole('dialog', { name: 'Filters' })).toBeVisible()
      await expect(button).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByRole('link', { name: 'In stock only' })).toBeFocused()

      // WHEN: she presses Escape
      await page.keyboard.press('Escape')

      // THEN: the panel closes and the focus is back on its button
      await expect(page.getByRole('dialog', { name: 'Filters' })).toBeHidden()
      await expect(button).toHaveAttribute('aria-expanded', 'false')
      await expect(button).toBeFocused()
    }
  )

  /**
   * `-018` — the click handler leads only to an address a reader can be sent to.
   *
   * Every click destination on a page ends in one handler, whoever wrote it: the
   * author's literal, an app value, a record a drawer copy filled
   * (`APP-PAGES-RECORD-DRAWER-REPEAT-013`). So the handler holds the destination
   * itself rather than trusting each writer to: it follows a path on this site,
   * a reference within this page (`#pricing-section`, held by `-004`), a web
   * address (`-005`, `-006`), and the `mailto:` and `tel:` addresses a config
   * writes; anything else is not followed.
   *
   * `about:blank#…` is the benign marker for "anything else": followed, it only
   * blanks the tab, which is what makes "nothing happened" observable.
   */
  test(
    'APP-PAGES-INTERACTION-CLICK-018: a navigate or openUrl destination on no web scheme is not followed, and the page stays where it is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with a button that navigates and one that opens a URL,
      // both written with an address on no web scheme, beside a contact button
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { click: { navigate: 'about:blank#guide' } },
                children: ['Read the guide'],
              },
              {
                type: 'button',
                props: {},
                interactions: { click: { openUrl: 'about:blank#notes' } },
                children: ['Open the notes'],
              },
              {
                type: 'button',
                props: {},
                interactions: { click: { navigate: '/contact' } },
                children: ['Contact Us'],
              },
            ],
          },
          {
            name: 'Contact',
            path: '/contact',
            meta: { lang: 'en-US', title: 'Contact' },
            components: [],
          },
        ],
      })
      await page.goto('/')
      const visited: string[] = []
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) visited.push(frame.url())
      })

      // WHEN: the reader presses the two buttons whose address is on no web scheme
      await page.getByRole('button', { name: 'Read the guide' }).click()
      await page.getByRole('button', { name: 'Open the notes' }).click()

      // THEN: the page is still there — the contact button still answers, and
      // leads where it says (the control: the handler runs at all)
      await page.getByRole('button', { name: 'Contact Us' }).click()
      await expect(page).toHaveURL('/contact')

      // AND: the tab was never sent to either address
      expect(visited.some((url) => url.startsWith('about:'))).toBe(false)
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-019: a card or an item with a click navigation sends the reader to its page, as a button with the same navigation does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an orders dashboard whose card, item with a navigate action and
      // item with a click navigation each lead to the orders page, beside a
      // button with the same navigation
      await startServerWithSchema(clickableSummariesApp)

      // WHEN: the reader presses the control button
      await page.goto('/')
      await page.getByRole('button', { name: 'All orders' }).click()

      // THEN: the orders page opens (the control: click navigation works at all)
      await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible()

      // WHEN: the reader clicks each of the three summaries in turn
      for (const title of ['Order 1043', 'Order 1044', 'Order 1045']) {
        await page.goto('/')
        await page.getByText(title, { exact: true }).click()

        // THEN: each opens the orders page
        await expect(page, `${title} leads to the orders page`).toHaveURL('/orders')
        await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible()
      }
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-020: a card or an item with a click navigation is a link to its page in the served page, takes the focus once and opens on Enter',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: the same orders dashboard
      await startServerWithSchema(clickableSummariesApp)

      // WHEN: the page is read as served, before any script
      const html = await (await request.get('/')).text()

      // THEN: the control button is there, and each of the three summaries
      // holds a link to the orders page
      expect(html).toContain('All orders')
      expect(html.match(/<a[^>]*href="\/orders"/g) ?? []).toHaveLength(3)

      // WHEN: a reader opens the page
      await page.goto('/')

      // THEN: each summary is announced as a link named by its title
      for (const title of ['Order 1043', 'Order 1044', 'Order 1045']) {
        await expect(page.getByRole('link', { name: title })).toHaveAttribute('href', '/orders')
      }

      // WHEN: the reader moves through the page with Tab
      await page.locator('body').focus()
      const reached: string[] = []
      // One lap of the tab order: stop once the focus comes back to a stop already met
      for (let press = 0; press < 20; press++) {
        await page.keyboard.press('Tab')
        const stop = await page.evaluate(() => {
          const active = document.activeElement as HTMLElement | null
          if (active === null || active === document.body) return ''
          if (active.dataset['tabLap'] === 'met') return 'lap'
          active.dataset['tabLap'] = 'met'
          return `${active.getAttribute('role') ?? active.tagName.toLowerCase()}:${(active.textContent ?? '').trim()}`
        })
        if (stop === 'lap') break
        reached.push(stop)
      }

      // THEN: the control button is a tab stop (the walk reaches the page's controls)
      expect(reached.filter((stop) => stop.includes('All orders'))).toHaveLength(1)

      // THEN: each summary takes the focus exactly once
      for (const title of ['Order 1043', 'Order 1044', 'Order 1045']) {
        expect(
          reached.filter((stop) => stop.includes(title)),
          `${title} takes one tab stop`
        ).toHaveLength(1)
      }

      // WHEN: the reader presses Enter on the card
      await page.getByRole('link', { name: 'Order 1043' }).focus()
      await page.keyboard.press('Enter')

      // THEN: the orders page opens
      await expect(page).toHaveURL('/orders')
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-021: a card that leads to a page and holds its own controls is linked by its title, and each control keeps its own click, focus and typing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: an Order 1043 card leading to the orders page, holding a Refund
      // button, a Help link and a note field, beside an untitled card leading
      // there too and holding a Refund Grace button
      await startServerWithSchema(cardWithControlsApp)

      // WHEN: the page is read as served, before any script
      const html = await (await request.get('/')).text()

      // THEN: both cards and their controls are served (the control)
      expect(html).toContain('Refund Grace')
      expect(html).toContain('href="/help"')

      // THEN: no link holds another link or a control
      expect(markupOf(html)).not.toMatch(LINK_HOLDING_A_CONTROL)

      // THEN: the titled card is one link to the orders page, named by its title
      await page.goto('/')
      const cardLink = page.getByRole('link', { name: 'Order 1043', exact: true })
      await expect(cardLink).toHaveAttribute('href', '/orders')
      await expect(page.locator('a[href="/orders"]')).toHaveCount(1)

      // WHEN: the reader types a note in the card's field
      await page.getByRole('textbox', { name: 'Note for the packer' }).fill('Gift wrap')

      // THEN: the note is typed and the reader is still on the dashboard
      await expect(page.getByRole('textbox', { name: 'Note for the packer' })).toHaveValue(
        'Gift wrap'
      )
      await expect(page).toHaveURL('/')

      // WHEN: the reader presses the card's Refund button
      await page.getByRole('button', { name: 'Refund', exact: true }).click()

      // THEN: the button's own page opens, not the card's
      await expect(page.getByRole('heading', { name: 'Refunds' })).toBeVisible()

      // WHEN: the reader follows the card's Help link
      await page.goto('/')
      await page.getByRole('link', { name: 'Help', exact: true }).click()

      // THEN: the help page opens
      await expect(page.getByRole('heading', { name: 'Help' })).toBeVisible()

      // WHEN: the reader clicks the card's description, outside its controls
      await page.goto('/')
      await page.getByText('Ada Lovelace, 120 EUR', { exact: true }).click()

      // THEN: the card's page opens
      await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible()

      // WHEN: the reader clicks the untitled card's text, then its button
      await page.goto('/')
      await page.getByText('Grace Hopper, 80 EUR', { exact: true }).click()
      await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible()
      await page.goto('/')
      await page.getByRole('button', { name: 'Refund Grace' }).click()

      // THEN: the text opened the card's page, and the button its own
      await expect(page.getByRole('heading', { name: 'Refunds' })).toBeVisible()

      // WHEN: the reader moves through the dashboard with Tab
      await page.goto('/')
      const reached = await tabLap(page)

      // THEN: the card's link comes first, then each of its controls once, in order
      const order = ['a:Order 1043', 'button:Refund', 'a:Help', 'input:Note for the packer']
      const positions = order.map((stop) => reached.indexOf(stop))
      expect(positions, `tab order ${JSON.stringify(reached)}`).not.toContain(-1)
      expect([...positions].sort((left, right) => left - right)).toEqual(positions)
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-022: a card or an item leads wherever a button with the same navigation leads: another site in a new tab, a mail or phone address, a section or a query of the page, never a script address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a pricing page whose cards and items lead to another site, a mail
      // and a phone address, a section, a query, a page in a new tab, and a script address
      await startServerWithSchema(farDestinationsApp)

      // WHEN: the page is read as served
      const html = await (await request.get('/pricing')).text()

      // THEN: every summary is served (the control)
      expect(html).toContain('Run a script')

      // THEN: the partner card opens the other site in a new tab, with no handle on this one
      expect(html).toMatch(
        /<a\b(?=[^>]*href="https:\/\/partners\.example\.org\/help")(?=[^>]*target="_blank")(?=[^>]*rel="[^"]*noopener)[^>]*>/
      )

      // THEN: the mail and phone items are mail and phone links
      expect(html).toContain('href="mailto:sales@example.com"')
      expect(html).toContain('href="tel:+33199004567"')

      // THEN: the section and query cards are links within the page
      expect(html).toContain('href="#plans"')
      expect(html).toContain('href="?billing=annual"')

      // THEN: the archive item opens its page in a new tab
      expect(html).toMatch(/<a\b(?=[^>]*href="\/orders")(?=[^>]*target="_blank")[^>]*>/)

      // THEN: no link leads to a script address
      expect(html).not.toMatch(/href="\s*javascript:/i)

      // WHEN: a reader opens the page
      const dialogs: string[] = []
      page.on('dialog', async (dialog) => {
        dialogs.push(dialog.message())
        await dialog.dismiss()
      })
      await page.goto('/pricing')

      // THEN: each summary that leads somewhere is a link, the script one is not
      for (const title of [
        'Partner help',
        'Write to sales',
        'Call the shop',
        'Compare plans',
        'Annual billing',
        'Order archive',
      ]) {
        await expect(page.getByRole('link', { name: title }), `${title} is a link`).toHaveCount(1)
      }
      await expect(page.getByText('Run a script', { exact: true })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Run a script' })).toHaveCount(0)

      // WHEN: the reader clicks the script card
      await page.getByText('Run a script', { exact: true }).click()

      // THEN: nothing runs and the page stays
      await expect(page).toHaveURL('/pricing')
      expect(dialogs).toEqual([])

      // WHEN: the reader clicks the section card, then the query card
      await page.getByRole('link', { name: 'Compare plans' }).click()

      // THEN: the page moves to its section, then reloads with the query
      await expect(page).toHaveURL('/pricing#plans')
      await page.getByRole('link', { name: 'Annual billing' }).click()
      await expect(page).toHaveURL('/pricing?billing=annual')
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-023: an item that leads to a page inside a list stays a list item holding its link, with the row look on the link',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a list of two orders, the first leading to the orders page
      await startServerWithSchema(orderListApp)

      // WHEN: a reader opens the dashboard
      await page.goto('/')
      const list = page.getByRole('list')

      // THEN: the list holds two list items and nothing else
      await expect(list.getByRole('listitem')).toHaveCount(2)
      const tags = await page
        .locator('ul[data-component-type="list"] > *')
        .evaluateAll((children) => children.map((child) => child.tagName))
      expect(tags).toEqual(['LI', 'LI'])

      // THEN: the first item holds the link to the orders page, which carries the row
      const row = list.getByRole('listitem').filter({ hasText: 'Order 1043' })
      const link = row.getByRole('link', { name: 'Order 1043' })
      await expect(link).toHaveAttribute('href', '/orders')
      await expect(link).toHaveAttribute('data-slot', 'item')
      await expect(row).not.toHaveAttribute('data-slot', 'item')

      // THEN: the second item is a plain row (the control)
      await expect(
        list.getByRole('listitem').filter({ hasText: 'Order 1044' }).getByRole('link')
      ).toHaveCount(0)

      // WHEN: the reader clicks the first order
      await link.click()

      // THEN: the orders page opens
      await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-INTERACTION-CLICK-024: a card that leads to a page and holds media with controls or custom markup is linked by its title, never wrapping them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a studio page whose cards hold a video with controls, custom
      // markup with its own link, and an audio player with controls
      await startServerWithSchema(cardsWithMediaApp)

      // WHEN: the page is read as served, its inline scripts aside
      const markup = markupOf(await (await request.get('/')).text())

      // THEN: the media and the custom link are served (the control)
      expect(markup).toContain('<video')
      expect(markup).toContain('<audio')
      expect(markup).toContain('href="/glazes/celadon"')

      // THEN: no link holds a link, a control or media
      expect(markup).not.toMatch(LINK_HOLDING_MEDIA)

      // THEN: each card is linked by its title
      await page.goto('/')
      for (const [title, href] of [
        ['Kiln tour', '/tours'],
        ['Glaze notes', '/glazes'],
        ['Studio radio', '/radio'],
      ] as const) {
        await expect(page.getByRole('link', { name: title, exact: true })).toHaveAttribute(
          'href',
          href
        )
      }

      // THEN: the custom markup's own link keeps its destination
      await expect(page.getByRole('link', { name: 'celadon recipe' })).toHaveAttribute(
        'href',
        '/glazes/celadon'
      )
    }
  )

  test(
    'APP-PAGES-INTERACTION-HOVER-001: should smoothly scale up by 5%',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with hover transform scale(1.05)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { hover: { transform: 'scale(1.05)' } },
                children: ['Hover Me'],
              },
            ],
          },
        ],
      })

      // WHEN: user hovers over the component
      await page.goto('/')
      const button = page.locator('button')
      await button.hover()

      // THEN: it should smoothly scale up by 5%
      // Note: Browsers compute scale(1.05) to matrix(1.05, 0, 0, 1.05, 0, 0)
      await expect(button).toHaveCSS('transform', /matrix\(1\.05,.*\)/)
    }
  )

  test(
    'APP-PAGES-INTERACTION-HOVER-002: should fade to 80% opacity',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with hover opacity 0.8
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { hover: { opacity: 0.8 } },
                children: ['Hover Me'],
              },
            ],
          },
        ],
      })

      // WHEN: user hovers over the component
      await page.goto('/')
      const button = page.locator('button')
      await button.hover()

      // THEN: it should fade to 80% opacity
      await expect(button).toHaveCSS('opacity', '0.8')
    }
  )

  test(
    'APP-PAGES-INTERACTION-HOVER-003: should change background and text colors',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with hover backgroundColor and color
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { hover: { backgroundColor: '#007bff', color: '#ffffff' } },
                children: ['Hover Me'],
              },
            ],
          },
        ],
      })

      // WHEN: user hovers over the component
      await page.goto('/')
      const button = page.locator('button')
      await button.hover()

      // THEN: it should change background and text colors
      await expect(button).toHaveCSS('background-color', 'rgb(0, 123, 255)')
      await expect(button).toHaveCSS('color', 'rgb(255, 255, 255)')
    }
  )

  test(
    'APP-PAGES-INTERACTION-HOVER-004: should apply box shadow effect',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with hover shadow
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { hover: { shadow: '0 10px 25px rgba(0,0,0,0.1)' } },
                children: ['Hover Me'],
              },
            ],
          },
        ],
      })

      // WHEN: user hovers over the component
      await page.goto('/')
      const button = page.locator('button')
      await button.hover()

      // THEN: it should apply box shadow effect
      await expect(button).toHaveCSS('box-shadow', /rgba/)
    }
  )

  test(
    'APP-PAGES-INTERACTION-HOVER-005: should transition using specified duration and easing function',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with custom duration and easing
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: {
                  hover: { transform: 'scale(1.1)', duration: '500ms', easing: 'ease-in-out' },
                },
                children: ['Hover Me'],
              },
            ],
          },
        ],
      })

      // WHEN: user hovers over the component
      await page.goto('/')
      const button = page.locator('button')
      await button.hover()

      // THEN: it should transition using specified duration and easing function
      // Note: Browsers may normalize 500ms to 0.5s
      await expect(button).toHaveCSS('transition-duration', /0\.5s|500ms/)
      await expect(button).toHaveCSS('transition-timing-function', /ease-in-out/)
    }
  )

  test(
    'APP-PAGES-INTERACTION-HOVER-006: all effects should apply simultaneously with coordinated timing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with multiple hover effects (transform, shadow, duration)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: {
                  hover: {
                    transform: 'scale(1.05)',
                    shadow: '0 10px 25px rgba(0,0,0,0.15)',
                    duration: '300ms',
                  },
                },
                children: ['Hover Me'],
              },
            ],
          },
        ],
      })

      // WHEN: user hovers over the component
      await page.goto('/')
      const button = page.locator('button')
      await button.hover()

      // THEN: all effects should apply simultaneously with coordinated timing
      // Note: Browsers compute scale(1.05) to matrix(1.05, 0, 0, 1.05, 0, 0)
      await expect(button).toHaveCSS('transform', /matrix\(1\.05,.*\)/)
      await expect(button).toHaveCSS('box-shadow', /rgba/)
      await expect(button).toHaveCSS('transition-duration', /300ms|0\.3s/)
    }
  )

  test(
    'APP-PAGES-INTERACTION-HOVER-007: should change border color smoothly',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with hover borderColor
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: { style: 'border: 2px solid #ccc' },
                interactions: { hover: { borderColor: '#007bff' } },
                children: ['Hover Me'],
              },
            ],
          },
        ],
      })

      // WHEN: user hovers over the component
      await page.goto('/')
      const button = page.locator('button')
      await button.hover()

      // THEN: it should change border color smoothly
      await expect(button).toHaveCSS('border-color', 'rgb(0, 123, 255)')
    }
  )

  test(
    'APP-PAGES-INTERACTION-HOVER-008: should apply effects instantly without transition',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with hover duration set to 0ms
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { hover: { transform: 'scale(1.1)', duration: '0ms' } },
                children: ['Hover Me'],
              },
            ],
          },
        ],
      })

      // WHEN: user hovers over the component
      await page.goto('/')
      const button = page.locator('button')
      await button.hover()

      // THEN: it should apply effects instantly without transition
      await expect(button).toHaveCSS('transition-duration', '0s')
      // Note: Browsers compute scale(1.1) to matrix(1.1, 0, 0, 1.1, 0, 0)
      await expect(button).toHaveCSS('transform', /matrix\(1\.1,.*\)/)
    }
  )

  test(
    'APP-PAGES-INTERACTION-HOVER-009: should display at full opacity',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with hover opacity set to maximum (1.0)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: { style: 'opacity: 0.5' },
                interactions: { hover: { opacity: 1.0 } },
                children: ['Hover Me'],
              },
            ],
          },
        ],
      })

      // WHEN: user hovers over the component
      await page.goto('/')
      const button = page.locator('button')
      await button.hover()

      // THEN: it should display at full opacity
      await expect(button).toHaveCSS('opacity', '1')
    }
  )

  test(
    'APP-PAGES-INTERACTION-HOVER-010: should become completely transparent',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with hover opacity set to minimum (0.0)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { hover: { opacity: 0.0 } },
                children: ['Hover Me'],
              },
            ],
          },
        ],
      })

      // WHEN: user hovers over the component
      await page.goto('/')
      const button = page.locator('button')
      await button.hover()

      // THEN: it should become completely transparent
      await expect(button).toHaveCSS('opacity', '0')
    }
  )

  // ============================================================================
  // REGRESSION (hand-written; multi-server, per-step resetPublicSchema)
  //
  // Click + hover share no global state, but the regression spans 24 ACs across
  // two interaction families. Each click sub-test that navigates (CLICK-005, -006)
  // permanently changes the current Playwright page URL, so we partition into
  // server-restart groups. We reset the public schema between groups to ensure
  // clean state across server restarts (as in
  // collection-pages.spec.ts).
  // ============================================================================

  test(
    'APP-PAGES-INTERACTION-USER-TRIGGERED-REGRESSION: full click + hover workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, context, executeQuery, signUp }) => {
      test.setTimeout(240_000)

      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ------------------------------------------------------------------
      // Group 1: Click animations + same-page navigation (001-004, 007-011)
      // All buttons share one page; data-testid distinguishes them.
      // ------------------------------------------------------------------

      await test.step('Setup: click animations + same-page nav configuration', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'Home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home' },
              components: [
                {
                  type: 'button',
                  props: { 'data-testid': 'btn-pulse' },
                  interactions: { click: { animation: 'pulse' } },
                  children: ['Pulse'],
                },
                {
                  type: 'button',
                  props: { 'data-testid': 'btn-ripple' },
                  interactions: { click: { animation: 'ripple' } },
                  children: ['Ripple'],
                },
                {
                  type: 'button',
                  props: { 'data-testid': 'btn-bounce' },
                  interactions: { click: { animation: 'bounce' } },
                  children: ['Bounce'],
                },
                {
                  type: 'button',
                  props: { 'data-testid': 'btn-none' },
                  interactions: { click: { animation: 'none' } },
                  children: ['No Animation'],
                },
                {
                  type: 'button',
                  props: { 'data-testid': 'btn-anchor' },
                  interactions: { click: { navigate: '#pricing-section' } },
                  children: ['See Pricing'],
                },
                {
                  type: 'button',
                  props: { 'data-testid': 'btn-scroll' },
                  interactions: { click: { scrollTo: '#hero-section' } },
                  children: ['Scroll to Hero'],
                },
                {
                  type: 'button',
                  props: { 'data-testid': 'btn-toggle' },
                  interactions: { click: { toggleElement: '#mobile-menu' } },
                  children: ['Toggle Menu'],
                },
                {
                  type: 'container',
                  element: 'nav',
                  props: { id: 'mobile-menu', style: 'display: none' },
                  children: ['Menu Items'],
                },
                {
                  type: 'form',
                  props: { id: 'contact-form', action: '/submit' },
                  children: [
                    { type: 'input', props: { name: 'email' } },
                    {
                      type: 'button',
                      props: { 'data-testid': 'btn-submit' },
                      interactions: { click: { submitForm: '#contact-form' } },
                      children: ['Submit'],
                    },
                  ],
                },
                {
                  type: 'container',
                  props: { id: 'pricing-section' },
                  children: ['Pricing Content'],
                },
                {
                  type: 'container',
                  props: { id: 'hero-section', style: 'margin-top: 2000px' },
                  children: ['Hero Content'],
                },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-001: Play pulse animation', async () => {
        const button = page.locator('[data-testid="btn-pulse"]')
        await recordAnimationStarts(button)
        await button.click()
        await expect.poll(() => startedAnimations(page)).toContain('sv-click-pulse')
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-002: Play ripple animation', async () => {
        const button = page.locator('[data-testid="btn-ripple"]')
        await recordAnimationStarts(button)
        await button.click()
        await expect.poll(() => startedAnimations(page)).toContain('sv-click-ripple')
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-011: Play bounce animation', async () => {
        const button = page.locator('[data-testid="btn-bounce"]')
        await recordAnimationStarts(button)
        await button.click()
        await expect.poll(() => startedAnimations(page)).toContain('sv-click-bounce')
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-012: No animation with animation:none', async () => {
        const button = page.locator('[data-testid="btn-none"]')
        await recordAnimationStarts(button)
        await button.click()
        await page.waitForTimeout(400)
        expect(await startedAnimations(page)).toEqual([])
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-004: Navigate to anchor on same page', async () => {
        await page.goto('/')
        const button = page.locator('[data-testid="btn-anchor"]')
        await button.click()
        await expect(page).toHaveURL('/#pricing-section')
        await expect(page.locator('#pricing-section')).toBeInViewport()
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-007: Scroll smoothly to hero section', async () => {
        await page.goto('/')
        const button = page.locator('[data-testid="btn-scroll"]')
        await button.click()
        await expect(page.locator('#hero-section')).toBeInViewport()
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-008: Toggle mobile menu visibility', async () => {
        await page.goto('/')
        const button = page.locator('[data-testid="btn-toggle"]')
        const menu = page.locator('#mobile-menu')
        await expect(menu).toBeHidden()
        await button.click()
        await expect(menu).toBeVisible()
        await button.click()
        await expect(menu).toBeHidden()
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-009: Submit named form', async () => {
        await page.goto('/')
        const button = page.locator('[data-testid="btn-submit"]')
        // NB: assert only that the form submits to /submit (method depends on the form's default
        // attribute, which differs between mingled and isolated configurations). The strict POST
        // assertion lives in the @spec test above where the form is the sole component on its page.
        const submitPromise = page.waitForRequest((request) => request.url().includes('/submit'))
        await button.click()
        const submittedRequest = await submitPromise
        expect(submittedRequest.url()).toContain('/submit')
      })

      // ------------------------------------------------------------------
      // Group 2: Cross-page navigation (003, 010)
      // Needs target pages (/contact, /signup) in the schema.
      // ------------------------------------------------------------------

      await test.step('Setup: cross-page navigation configuration', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'Home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home' },
              components: [
                {
                  type: 'button',
                  props: { 'data-testid': 'btn-contact' },
                  interactions: { click: { navigate: '/contact' } },
                  children: ['Contact Us'],
                },
                {
                  type: 'button',
                  props: { 'data-testid': 'btn-signup' },
                  interactions: { click: { animation: 'pulse', navigate: '/signup' } },
                  children: ['Sign Up'],
                },
                {
                  type: 'button',
                  props: {},
                  interactions: { click: { navigate: 'about:blank#guide' } },
                  children: ['Read the guide'],
                },
                {
                  type: 'button',
                  props: {},
                  interactions: { click: { openUrl: 'about:blank#notes' } },
                  children: ['Open the notes'],
                },
              ],
            },
            {
              name: 'Contact',
              path: '/contact',
              meta: { lang: 'en-US', title: 'Contact' },
              components: [],
            },
            {
              name: 'Signup',
              path: '/signup',
              meta: { lang: 'en-US', title: 'Signup' },
              components: [],
            },
          ],
        })
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-003: Navigate to contact page', async () => {
        await page.goto('/')
        const button = page.locator('[data-testid="btn-contact"]')
        await button.click()
        await expect(page).toHaveURL('/contact')
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-010: Pulse animation then navigate to signup', async () => {
        await page.goto('/')
        const button = page.locator('[data-testid="btn-signup"]')
        await recordAnimationStarts(button)
        await button.click()
        await expect.poll(() => startedAnimations(page)).toContain('sv-click-pulse')
        await expect(page).toHaveURL('/signup')
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-018: A destination on no web scheme is not followed', async () => {
        await page.goto('/')
        const visited: string[] = []
        const onNavigated = (frame: Frame) => {
          if (frame === page.mainFrame()) visited.push(frame.url())
        }
        page.on('framenavigated', onNavigated)
        await page.getByRole('button', { name: 'Read the guide' }).click()
        await page.getByRole('button', { name: 'Open the notes' }).click()
        await page.locator('[data-testid="btn-contact"]').click()
        await expect(page).toHaveURL('/contact')
        page.off('framenavigated', onNavigated)
        expect(visited.some((url) => url.startsWith('about:'))).toBe(false)
      })

      // ------------------------------------------------------------------
      // Group 3: openUrl same tab (005) — navigates away from test app
      // ------------------------------------------------------------------

      await test.step('Setup: openUrl same tab configuration', async () => {
        // Groups 3 and 4 navigate to a public host; serve it locally on both the
        // page and the context channel (see `stubExternalDestination`) so the
        // new-tab leg does not depend on outbound internet access.
        await stubExternalDestination(page, context)
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'Test',
              path: '/',
              meta: { lang: 'en-US', title: 'Test' },
              components: [
                {
                  type: 'button',
                  props: {},
                  interactions: { click: { openUrl: 'https://example.com' } },
                  children: ['Visit Example'],
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-005: Open URL in same tab', async () => {
        await page.goto('/')
        const button = page.locator('button')
        const navigationPromise = page.waitForURL('https://example.com')
        await button.click()
        await navigationPromise
        await expect(page).toHaveURL('https://example.com')
      })

      // ------------------------------------------------------------------
      // Group 4: openUrl new tab (006) — needs context.waitForEvent('page')
      // ------------------------------------------------------------------

      await test.step('Setup: openUrl new tab configuration', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'Test',
              path: '/',
              meta: { lang: 'en-US', title: 'Test' },
              components: [
                {
                  type: 'button',
                  props: {},
                  interactions: { click: { openUrl: 'https://example.com', openInNewTab: true } },
                  children: ['Visit Example'],
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-006: Open URL in new tab', async () => {
        await page.goto('/')
        const button = page.locator('button')
        const newPagePromise = context.waitForEvent('page')
        await button.click()
        const newPage = await newPagePromise
        await expect(newPage).toHaveURL('https://example.com')
      })

      // ------------------------------------------------------------------
      // Group 5: Hover interactions (HOVER-001..010)
      // All 10 hover scenarios as separate pages on one server.
      // ------------------------------------------------------------------

      await test.step('Setup: hover scenarios on separate pages', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'Scale',
              path: '/hover-001',
              meta: { lang: 'en-US', title: 'Scale' },
              components: [
                {
                  type: 'button',
                  props: {},
                  interactions: { hover: { transform: 'scale(1.05)' } },
                  children: ['Hover Me'],
                },
              ],
            },
            {
              name: 'Opacity80',
              path: '/hover-002',
              meta: { lang: 'en-US', title: 'Opacity 80' },
              components: [
                {
                  type: 'button',
                  props: {},
                  interactions: { hover: { opacity: 0.8 } },
                  children: ['Hover Me'],
                },
              ],
            },
            {
              name: 'Colors',
              path: '/hover-003',
              meta: { lang: 'en-US', title: 'Colors' },
              components: [
                {
                  type: 'button',
                  props: {},
                  interactions: { hover: { backgroundColor: '#007bff', color: '#ffffff' } },
                  children: ['Hover Me'],
                },
              ],
            },
            {
              name: 'Shadow',
              path: '/hover-004',
              meta: { lang: 'en-US', title: 'Shadow' },
              components: [
                {
                  type: 'button',
                  props: {},
                  interactions: { hover: { shadow: '0 10px 25px rgba(0,0,0,0.1)' } },
                  children: ['Hover Me'],
                },
              ],
            },
            {
              name: 'Duration',
              path: '/hover-005',
              meta: { lang: 'en-US', title: 'Duration' },
              components: [
                {
                  type: 'button',
                  props: {},
                  interactions: {
                    hover: { transform: 'scale(1.1)', duration: '500ms', easing: 'ease-in-out' },
                  },
                  children: ['Hover Me'],
                },
              ],
            },
            {
              name: 'Combined',
              path: '/hover-006',
              meta: { lang: 'en-US', title: 'Combined' },
              components: [
                {
                  type: 'button',
                  props: {},
                  interactions: {
                    hover: {
                      transform: 'scale(1.05)',
                      shadow: '0 10px 25px rgba(0,0,0,0.15)',
                      duration: '300ms',
                    },
                  },
                  children: ['Hover Me'],
                },
              ],
            },
            {
              name: 'BorderColor',
              path: '/hover-007',
              meta: { lang: 'en-US', title: 'Border Color' },
              components: [
                {
                  type: 'button',
                  props: { style: 'border: 2px solid #ccc' },
                  interactions: { hover: { borderColor: '#007bff' } },
                  children: ['Hover Me'],
                },
              ],
            },
            {
              name: 'Instant',
              path: '/hover-008',
              meta: { lang: 'en-US', title: 'Instant' },
              components: [
                {
                  type: 'button',
                  props: {},
                  interactions: { hover: { transform: 'scale(1.1)', duration: '0ms' } },
                  children: ['Hover Me'],
                },
              ],
            },
            {
              name: 'FullOpacity',
              path: '/hover-009',
              meta: { lang: 'en-US', title: 'Full Opacity' },
              components: [
                {
                  type: 'button',
                  props: { style: 'opacity: 0.5' },
                  interactions: { hover: { opacity: 1.0 } },
                  children: ['Hover Me'],
                },
              ],
            },
            {
              name: 'Transparent',
              path: '/hover-010',
              meta: { lang: 'en-US', title: 'Transparent' },
              components: [
                {
                  type: 'button',
                  props: {},
                  interactions: { hover: { opacity: 0.0 } },
                  children: ['Hover Me'],
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-INTERACTION-HOVER-001: Scale up by 5%', async () => {
        await page.goto('/hover-001')
        const button = page.locator('button')
        await button.hover()
        await expect(button).toHaveCSS('transform', /matrix\(1\.05,.*\)/)
      })

      await test.step('APP-PAGES-INTERACTION-HOVER-002: Fade to 80% opacity', async () => {
        await page.goto('/hover-002')
        const button = page.locator('button')
        await button.hover()
        await expect(button).toHaveCSS('opacity', '0.8')
      })

      await test.step('APP-PAGES-INTERACTION-HOVER-003: Change background and text colors', async () => {
        await page.goto('/hover-003')
        const button = page.locator('button')
        await button.hover()
        await expect(button).toHaveCSS('background-color', 'rgb(0, 123, 255)')
        await expect(button).toHaveCSS('color', 'rgb(255, 255, 255)')
      })

      await test.step('APP-PAGES-INTERACTION-HOVER-004: Apply box shadow effect', async () => {
        await page.goto('/hover-004')
        const button = page.locator('button')
        await button.hover()
        await expect(button).toHaveCSS('box-shadow', /rgba/)
      })

      await test.step('APP-PAGES-INTERACTION-HOVER-005: Use specified duration and easing', async () => {
        await page.goto('/hover-005')
        const button = page.locator('button')
        await button.hover()
        await expect(button).toHaveCSS('transition-duration', /0\.5s|500ms/)
        await expect(button).toHaveCSS('transition-timing-function', /ease-in-out/)
      })

      await test.step('APP-PAGES-INTERACTION-HOVER-006: All hover effects apply simultaneously', async () => {
        await page.goto('/hover-006')
        const button = page.locator('button')
        await button.hover()
        await expect(button).toHaveCSS('transform', /matrix\(1\.05,.*\)/)
        await expect(button).toHaveCSS('box-shadow', /rgba/)
        await expect(button).toHaveCSS('transition-duration', /300ms|0\.3s/)
      })

      await test.step('APP-PAGES-INTERACTION-HOVER-007: Change border color smoothly', async () => {
        await page.goto('/hover-007')
        const button = page.locator('button')
        await button.hover()
        await expect(button).toHaveCSS('border-color', 'rgb(0, 123, 255)')
      })

      await test.step('APP-PAGES-INTERACTION-HOVER-008: Apply hover effects instantly with 0ms duration', async () => {
        await page.goto('/hover-008')
        const button = page.locator('button')
        await button.hover()
        await expect(button).toHaveCSS('transition-duration', '0s')
        await expect(button).toHaveCSS('transform', /matrix\(1\.1,.*\)/)
      })

      await test.step('APP-PAGES-INTERACTION-HOVER-009: Display at full opacity', async () => {
        await page.goto('/hover-009')
        const button = page.locator('button')
        await button.hover()
        await expect(button).toHaveCSS('opacity', '1')
      })

      await test.step('APP-PAGES-INTERACTION-HOVER-010: Become completely transparent', async () => {
        await page.goto('/hover-010')
        const button = page.locator('button')
        await button.hover()
        await expect(button).toHaveCSS('opacity', '0')
      })

      // ------------------------------------------------------------------
      // Group 6: `submitForm` waits for the form's script (CLICK-013, -014)
      // The endpoint form and the sign-in form share one server.
      // ------------------------------------------------------------------

      await test.step('Setup: forms submitted from a button outside them', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: SIGN_IN_FROM_BUTTON_APP.auth,
          pages: [...NEWSLETTER_FROM_HEADER_APP.pages, ...SIGN_IN_FROM_BUTTON_APP.pages],
        })
        await signUp({ email: 'reader@example.com', password: 'ReaderPass123!', name: 'Reader' })
        await page.context().clearCookies()
        await page.route(NEWSLETTER_ENDPOINT_PATTERN, (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
        )
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-013: Endpoint form submitted from outside waits for the page scripts', async () => {
        const submits = outgoingSubmits(page, 'reader')
        await page.route(PAGE_SCRIPT_PATTERN, (route) => route.abort())
        await page.goto('/newsletter')
        const loads = documentLoads(page)
        const email = page.getByLabel('Email address')
        await email.fill('reader@example.com')
        await expect(page.locator('#newsletter-form button[type="submit"]')).toBeDisabled()
        await page.getByTestId('header-subscribe').click()
        await settleAfterPress(page)
        expect(loads()).toEqual([])
        expect(submits()).toEqual([])
        expect(new URL(page.url()).pathname).toBe('/newsletter')
        await expect(email).toHaveValue('reader@example.com')

        await page.unroute(PAGE_SCRIPT_PATTERN)
        await page.goto('/newsletter')
        await expect(page.locator('#newsletter-form button[type="submit"]')).toBeEnabled()
        await email.fill('reader@example.com')
        const sent = page.waitForRequest(
          (request) =>
            NEWSLETTER_ENDPOINT_PATTERN.test(request.url()) && request.method() === 'POST'
        )
        await page.getByTestId('header-subscribe').click()
        expect((await sent).postDataJSON()).toMatchObject({ email: 'reader@example.com' })
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-014: Sign-in form submitted from outside waits for its own script', async () => {
        const submits = outgoingSubmits(page, 'ReaderPass123')
        const releaseAuthForm = await holdRequests(page, AUTH_FORM_ISLAND_PATTERN)
        const runtimeServed = page.waitForResponse(
          (response) => /\/assets\/client\.js(\?|$)/.test(response.url()) && response.ok()
        )
        await page.goto('/login')
        await runtimeServed
        await page.waitForLoadState('load')
        const loads = documentLoads(page)
        await page.locator('#login-form input[type="email"]').fill('reader@example.com')
        await page.locator('#login-form input[type="password"]').fill('ReaderPass123!')
        await expect(page.locator('#login-form button[type="submit"]')).toBeDisabled()
        await page.getByTestId('outside-sign-in').click()
        await settleAfterPress(page)
        expect(loads()).toEqual([])
        expect(submits()).toEqual([])
        expect(new URL(page.url()).pathname).toBe('/login')

        await releaseAuthForm()
        await page.goto('/login')
        await waitForIslandReady(page)
        await expect(page.locator('#login-form button[type="submit"]')).toBeEnabled()
        await page.locator('#login-form input[type="email"]').fill('reader@example.com')
        await page.locator('#login-form input[type="password"]').fill('ReaderPass123!')
        await page.getByTestId('outside-sign-in').click()
        await expect(page).toHaveURL(/\/dashboard/)
        await expect(page.locator('h1')).toContainText('Welcome to Dashboard')
      })

      {
        // APP-PAGES-INTERACTION-CLICK-PENDING-REGRESSION: the in-flight state, on its own app
        await test.step('APP-PAGES-INTERACTION-CLICK-PENDING-REGRESSION: boot the newsletter page', async () => {
          await startServerWithSchema(NEWSLETTER_WITH_CLOSED_BUTTON_APP, { freshDatabase: true })
        })

        await test.step('APP-PAGES-INTERACTION-CLICK-015: one request, the submit in flight, the closed button closed', async () => {
          const subscribe = await holdCountedRequests(page, '**/api/mock/subscribe', {
            answer: { status: 200, body: {} },
          })
          await page.goto('/newsletter')
          const ownSubmit = page.locator('#newsletter-form button[type="submit"]')
          await expect(ownSubmit).toBeEnabled()
          await page.getByLabel('Email address').fill('reader@example.com')
          await page.getByTestId('header-subscribe').click()
          await expectInFlight(ownSubmit, 'Sending…')
          await page.getByTestId('header-subscribe').click()
          expect(subscribe.count()).toBe(1)
          subscribe.release()
          await expectAtRest(ownSubmit, 'Subscribe')
          await expect(page.locator('#unsubscribe-btn')).toBeDisabled()
        })
      }

      await test.step('APP-PAGES-INTERACTION-CLICK-016: a toggleElement button is a disclosure', async () => {
        await startServerWithSchema(DISCLOSURE_TOGGLE_APP, { freshDatabase: true })
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/')
        const button = page.getByRole('button', { name: 'Menu' })
        const drawer = page.locator('#tiroir')
        await expect(button).toHaveAttribute('aria-controls', 'tiroir')
        await expect(button).toHaveAttribute('aria-expanded', 'false')
        await button.focus()
        await page.keyboard.press('Enter')
        await expect(drawer).toBeVisible()
        await expect(button).toHaveAttribute('aria-expanded', 'true')
        await page.keyboard.press('Tab')
        await expect(page.getByRole('link', { name: 'Premier lien' })).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(drawer).toBeHidden()
        await expect(button).toHaveAttribute('aria-expanded', 'false')
        await expect(button).toBeFocused()
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-017: a dialog target takes the focus and gives it back on Escape', async () => {
        await startServerWithSchema(DIALOG_TOGGLE_APP, { freshDatabase: true })
        await page.goto('/')
        const button = page.getByRole('button', { name: 'Filters' })
        await button.focus()
        await page.keyboard.press('Enter')
        await expect(page.getByRole('dialog', { name: 'Filters' })).toBeVisible()
        await expect(page.getByRole('link', { name: 'In stock only' })).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog', { name: 'Filters' })).toBeHidden()
        await expect(button).toBeFocused()
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-019: a card or an item with a click navigation opens its page on click', async () => {
        await startServerWithSchema(clickableSummariesApp, { freshDatabase: true })
        await page.goto('/')
        await page.getByRole('button', { name: 'All orders' }).click()
        await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible()
        for (const title of ['Order 1043', 'Order 1044', 'Order 1045']) {
          await page.goto('/')
          await page.getByText(title, { exact: true }).click()
          await expect(page, `${title} leads to the orders page`).toHaveURL('/orders')
          await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible()
        }
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-020: each is a served link, one tab stop, opened on Enter', async () => {
        const html = await (await request.get('/')).text()
        expect(html).toContain('All orders')
        expect(html.match(/<a[^>]*href="\/orders"/g) ?? []).toHaveLength(3)
        await page.goto('/')
        for (const title of ['Order 1043', 'Order 1044', 'Order 1045']) {
          await expect(page.getByRole('link', { name: title })).toHaveAttribute('href', '/orders')
        }
        await page.locator('body').focus()
        const reached: string[] = []
        for (let press = 0; press < 20; press++) {
          await page.keyboard.press('Tab')
          const stop = await page.evaluate(() => {
            const active = document.activeElement as HTMLElement | null
            if (active === null || active === document.body) return ''
            if (active.dataset['tabLap'] === 'met') return 'lap'
            active.dataset['tabLap'] = 'met'
            return `${active.getAttribute('role') ?? active.tagName.toLowerCase()}:${(active.textContent ?? '').trim()}`
          })
          if (stop === 'lap') break
          reached.push(stop)
        }
        expect(reached.filter((stop) => stop.includes('All orders'))).toHaveLength(1)
        for (const title of ['Order 1043', 'Order 1044', 'Order 1045']) {
          expect(
            reached.filter((stop) => stop.includes(title)),
            `${title} takes one tab stop`
          ).toHaveLength(1)
        }
        await page.getByRole('link', { name: 'Order 1043' }).focus()
        await page.keyboard.press('Enter')
        await expect(page).toHaveURL('/orders')
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-021: a card holding controls is linked by its title, and each control keeps its own', async () => {
        await startServerWithSchema(cardWithControlsApp, { freshDatabase: true })
        const html = await (await request.get('/')).text()
        expect(html).toContain('Refund Grace')
        expect(markupOf(html)).not.toMatch(LINK_HOLDING_A_CONTROL)
        await page.goto('/')
        await expect(page.getByRole('link', { name: 'Order 1043', exact: true })).toHaveAttribute(
          'href',
          '/orders'
        )
        await expect(page.locator('a[href="/orders"]')).toHaveCount(1)
        await page.getByRole('textbox', { name: 'Note for the packer' }).fill('Gift wrap')
        await expect(page).toHaveURL('/')
        await page.getByRole('button', { name: 'Refund', exact: true }).click()
        await expect(page.getByRole('heading', { name: 'Refunds' })).toBeVisible()
        await page.goto('/')
        await page.getByRole('link', { name: 'Help', exact: true }).click()
        await expect(page.getByRole('heading', { name: 'Help' })).toBeVisible()
        await page.goto('/')
        await page.getByText('Ada Lovelace, 120 EUR', { exact: true }).click()
        await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible()
        await page.goto('/')
        await page.getByText('Grace Hopper, 80 EUR', { exact: true }).click()
        await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible()
        await page.goto('/')
        const reached = await tabLap(page)
        const order = ['a:Order 1043', 'button:Refund', 'a:Help', 'input:Note for the packer']
        const positions = order.map((stop) => reached.indexOf(stop))
        expect(positions, `tab order ${JSON.stringify(reached)}`).not.toContain(-1)
        expect([...positions].sort((left, right) => left - right)).toEqual(positions)
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-022: a card or an item leads wherever a button leads, never to a script address', async () => {
        await startServerWithSchema(farDestinationsApp, { freshDatabase: true })
        const html = await (await request.get('/pricing')).text()
        expect(html).toMatch(
          /<a\b(?=[^>]*href="https:\/\/partners\.example\.org\/help")(?=[^>]*target="_blank")(?=[^>]*rel="[^"]*noopener)[^>]*>/
        )
        expect(html).toContain('href="mailto:sales@example.com"')
        expect(html).toContain('href="tel:+33199004567"')
        expect(html).toContain('href="#plans"')
        expect(html).toContain('href="?billing=annual"')
        expect(html).toMatch(/<a\b(?=[^>]*href="\/orders")(?=[^>]*target="_blank")[^>]*>/)
        expect(html).not.toMatch(/href="\s*javascript:/i)
        await page.goto('/pricing')
        await expect(page.getByRole('link', { name: 'Run a script' })).toHaveCount(0)
        await page.getByRole('link', { name: 'Compare plans' }).click()
        await expect(page).toHaveURL('/pricing#plans')
        await page.getByRole('link', { name: 'Annual billing' }).click()
        await expect(page).toHaveURL('/pricing?billing=annual')
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-023: an item leading to a page inside a list stays a list item holding its link', async () => {
        await startServerWithSchema(orderListApp, { freshDatabase: true })
        await page.goto('/')
        const tags = await page
          .locator('ul[data-component-type="list"] > *')
          .evaluateAll((children) => children.map((child) => child.tagName))
        expect(tags).toEqual(['LI', 'LI'])
        const link = page
          .getByRole('listitem')
          .filter({ hasText: 'Order 1043' })
          .getByRole('link', { name: 'Order 1043' })
        await expect(link).toHaveAttribute('data-slot', 'item')
        await link.click()
        await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible()
      })

      await test.step('APP-PAGES-INTERACTION-CLICK-024: a card holding media or custom markup is linked by its title, never wrapping them', async () => {
        await startServerWithSchema(cardsWithMediaApp, { freshDatabase: true })
        const markup = markupOf(await (await request.get('/')).text())
        expect(markup).toContain('<video')
        expect(markup).toContain('<audio')
        expect(markup).toContain('href="/glazes/celadon"')
        expect(markup).not.toMatch(LINK_HOLDING_MEDIA)
        await page.goto('/')
        for (const [title, href] of [
          ['Kiln tour', '/tours'],
          ['Glaze notes', '/glazes'],
          ['Studio radio', '/radio'],
        ] as const) {
          await expect(page.getByRole('link', { name: title, exact: true })).toHaveAttribute(
            'href',
            href
          )
        }
        await expect(page.getByRole('link', { name: 'celadon recipe' })).toHaveAttribute(
          'href',
          '/glazes/celadon'
        )
      })
    }
  )
})

test.describe('US-PAGES-INTERACTIVITY-INTERACTIONS-001: an endpoint form sent from outside while its request is on its way', () => {
  test(
    'APP-PAGES-INTERACTION-CLICK-015: an endpoint form sent from an outside button shows its in-flight state, a second press sends nothing, and an author-disabled button stays disabled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the newsletter page, its subscribe request held and then answered
      await startServerWithSchema(NEWSLETTER_WITH_CLOSED_BUTTON_APP)
      const subscribe = await holdCountedRequests(page, '**/api/mock/subscribe', {
        answer: { status: 200, body: {} },
      })
      await page.goto('/newsletter')
      const ownSubmit = page.locator('#newsletter-form button[type="submit"]')
      const unsubscribe = page.locator('#unsubscribe-btn')
      await expect(ownSubmit).toBeEnabled()
      await expect(unsubscribe).toBeDisabled()

      // WHEN: the reader subscribes from the header, then presses it again
      await page.getByLabel('Email address').fill('reader@example.com')
      await page.getByTestId('header-subscribe').click()
      await expectInFlight(ownSubmit, 'Sending…')
      await page.getByTestId('header-subscribe').click()

      // THEN: one request left the page, and the closed button is still closed
      expect(subscribe.count()).toBe(1)
      await expect(unsubscribe).toBeDisabled()

      // WHEN: the answer arrives
      subscribe.release()

      // THEN: the form's submit is given back, and the closed button stays closed
      await expectAtRest(ownSubmit, 'Subscribe')
      await expect(unsubscribe).toBeDisabled()
      expect(subscribe.count()).toBe(1)
    }
  )
})
