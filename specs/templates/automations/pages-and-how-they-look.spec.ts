/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ARI,
  LOU,
  dataGrid,
  expectDrawerToShow,
  openedDrawer,
  recordRows,
  scaffoldFile,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
} from './birch'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the automations template: pages and how they look (area APP)
 *
 * Source: docs/user-stories/template-apps/automations/stories.md (US-TEMPLATE-AUTOMATIONS-007)
 * Rows: docs/user-stories/template-apps/automations/stories.md, APP-01 to APP-07
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 */

/** The orders of the seed, per status, as the board must hold them. */
const ORDERS_BY_STATUS = [
  ['New', 4],
  ['Packed', 1],
  ['Shipped', 1],
] as const

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-AUTOMATIONS-054 — APP-01 */
async function expectOverviewOpensAnOrder(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()

  // An order listed to pack opens in the drawer, on the Overview itself
  await page.getByRole('region', { name: 'Orders to pack' }).getByText('BC-1041').click()
  await expectDrawerToShow(openedDrawer(page), 'BC-1041')
  await expect(page).toHaveURL(new RegExp(`^${url}/(\\?.*)?$`))
}

/** APP-TEMPLATE-AUTOMATIONS-055 — APP-02 */
async function expectGridAndBoardShowOrders(page: Page, url: string): Promise<void> {
  // The grid lists every order under its toolbar
  await page.goto(`${url}/orders`)
  await expect(recordRows(dataGrid(page))).toHaveCount(6)
  const controls = page.getByRole('group', { name: 'Order controls' })
  for (const button of ['Export CSV', 'Import CSV', 'New order']) {
    await expect(controls.getByRole('button', { name: button })).toBeVisible()
  }

  // The board holds the same orders, a column per status
  await page.goto(`${url}/orders/board`)
  await expect(page.getByRole('heading', { level: 1, name: 'Orders board' })).toBeVisible()
  const board = page.locator('[data-component-type="kanban"]')
  for (const [status, count] of ORDERS_BY_STATUS) {
    await expect(board.locator(`[data-column="${status}"] [data-card]`), status).toHaveCount(count)
  }
  // And a column for the wholesale orders an admin has still to take, empty in the seed
  await expect(board.locator('[data-column="Awaiting approval"]')).toHaveCount(1)
  await expect(board.locator('[data-column="Awaiting approval"] [data-card]')).toHaveCount(0)
}

/** APP-TEMPLATE-AUTOMATIONS-056 — APP-03 */
async function expectDensityAndColourScheme(page: Page, url: string): Promise<void> {
  // The pages run at the compact density the design declares
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(`${url}/orders`)
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact')
  const light = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)

  // And follow the system preference: the same page turns dark with it
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.reload()
  const dark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  expect(dark).not.toBe(light)
}

/** APP-TEMPLATE-AUTOMATIONS-057 — APP-07 */
async function expectBrandedSignIn(page: Page, url: string): Promise<void> {
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await expect(page).toHaveTitle('Sign in · Birch & Co')
  await expect(page.getByText('Birch & Co').first()).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
  await expect(page.locator('link[rel~="icon"]').first()).toHaveAttribute('href', /favicon/)

  // A visitor reads no vendor name and none of the workflow vocabulary
  const body = page.locator('main, body').first()
  await expect(body).not.toContainText('Zapier')
  await expect(body).not.toContainText(/workflow/i)
}

/**
 * The shop's own website, the one site the operator lets show the order form.
 * It is served by `page.route` on a host the app does not answer on, so to
 * the browser it is another site than the app, as the real shop is.
 */
const SHOP_SITE = 'http://localhost:4796'

/** APP-TEMPLATE-AUTOMATIONS-058 — APP-04 */
async function expectOrderFormEmbedded(page: Page, url: string): Promise<void> {
  expect(new URL(url).hostname).not.toBe(new URL(SHOP_SITE).hostname)
  // The order form may be framed by the shop's site, and the app serves the launcher
  const form = await page.request.get(`${url}/forms/order`)
  expect(form.status()).toBe(200)
  expect(form.headers()['content-security-policy'] ?? '').toContain(SHOP_SITE)
  const launcher = await page.request.get(`${url}/forms/embed.js`)
  expect(launcher.status()).toBe(200)
  expect(launcher.headers()['content-type']).toMatch(/javascript/)

  // On the shop's page, a button and the script open the form over the page
  await page.route(`${SHOP_SITE}/**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Birch &amp; Co shop</title></head>
<body><h1>Paper goods</h1>
<button data-sovrium-form="order">Order for your shop</button>
<script src="${url}/forms/embed.js"></script></body></html>`,
    })
  )
  try {
    await page.goto(`${SHOP_SITE}/wholesale`)
    await page.getByRole('button', { name: 'Order for your shop' }).click()
    const frame = page.locator('iframe[data-sovrium-embed-mode="popup"]')
    await expect(frame).toBeVisible()
    await expect(
      frame.contentFrame().getByRole('heading', { name: 'Place an order' })
    ).toBeVisible()
    await expect(frame.contentFrame().getByLabel('Your reference')).toBeVisible()
  } finally {
    await page.unroute(`${SHOP_SITE}/**`)
  }

  // And the notes tell how to frame the app's own pages too
  const notes = await scaffoldNotes()
  expect(notes).toContain('SOVRIUM_FRAME_ANCESTORS')
  // And the scaffold's environment names the variable that lets the shop's site show the form
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('SOVRIUM_FORM_EMBED_ORIGINS')
}

/** APP-TEMPLATE-AUTOMATIONS-059 — APP-05 */
async function expectOwnDomainExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('BASE_URL')
  expect(notes).toMatch(/own domain/i)
}

/** APP-TEMPLATE-AUTOMATIONS-060 — APP-06 */
async function expectNoVendorBadge(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
  await expect(page.getByTestId('sovrium-badge')).toHaveCount(0)
}

/** APP-TEMPLATE-AUTOMATIONS-092 — APP-02 */
async function expectOwnOrdersOnly(page: Page, url: string): Promise<void> {
  // Ari, a member, opens the orders the team gave him to follow up
  await page.context().clearCookies()
  await signIn(page, url, ARI)
  await page.goto(`${url}/`)
  await page
    .getByRole('navigation')
    .first()
    .getByRole('link', { name: /^My orders/ })
    .click()
  await expect(page).toHaveURL(`${url}/orders/mine`)
  await expect(page.getByRole('heading', { level: 1, name: 'My orders' })).toBeVisible()
  // The grid lists the orders whose owner is Ari, and none of Lou's
  const refs = recordRows(dataGrid(page)).locator('td[data-field="order_ref"]')
  for (const ref of ['BC-1034', 'BC-1043']) {
    await expect(refs.filter({ hasText: ref }), ref).toHaveCount(1)
  }
  await expect(refs.filter({ hasText: 'BC-1040' })).toHaveCount(0)
  await expect(refs).toHaveCount(2)
}

test.describe('US-TEMPLATE-AUTOMATIONS-007: Pages and how they look', () => {
  const app = useSeededTemplate({ SOVRIUM_FORM_EMBED_ORIGINS: SHOP_SITE })

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), LOU)
  })

  test(
    'APP-TEMPLATE-AUTOMATIONS-054: APP-01 · the Overview is the landing page, and an order it lists to pack opens in the drawer on the Overview itself',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Lou signed in
      // WHEN: she opens the Overview and clicks BC-1041 under Orders to pack
      // THEN: the order opens in the drawer and the address stays the Overview
      await expectOverviewOpensAnOrder(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-055: APP-02 · the orders show as a grid under its toolbar and as a board with a column per status, the same six records',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the six seeded orders
      // WHEN: Lou opens Orders, then the Orders board
      // THEN: the grid lists six under Export, Import and New, and the board holds 4 New, 1 Packed and 1 Shipped
      await expectGridAndBoardShowOrders(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-056: APP-03 · the pages run at the compact density and follow the system light or dark preference',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the design of the template
      // WHEN: Lou opens Orders with a light, then a dark system preference
      // THEN: the page is compact, and its background changes with the preference
      await expectDensityAndColourScheme(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-057: APP-07 · the sign-in page carries the Birch & Co name and icon, and names neither the vendor nor a workflow',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a visitor with no session
      // WHEN: they open the sign-in page
      // THEN: it is titled for Birch & Co, carries its icon, and reads no Zapier and no workflow
      await expectBrandedSignIn(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-058: APP-04 · the shop website opens the order form as a pop-up over its own page, from a button and the embed script, the notes tell how to frame a page, and .env.example names SOVRIUM_FORM_EMBED_ORIGINS',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the order form opted in to embedding, and the shop site named in SOVRIUM_FORM_EMBED_ORIGINS
      // WHEN: a visitor of the shop site presses its Order for your shop button, which loads /forms/embed.js
      // THEN: the order form opens in a pop-up over the shop page, the scaffold notes name SOVRIUM_FRAME_ANCESTORS and its .env.example SOVRIUM_FORM_EMBED_ORIGINS
      await expectOrderFormEmbedded(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-AUTOMATIONS-059: APP-05 · the template tells, in the scaffold notes, how to serve the app on its own domain with BASE_URL',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the domain note
      // WHEN: its notes are read
      // THEN: it names BASE_URL and the own domain
      await expectOwnDomainExplained()
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-060: APP-06 · the template hides the Built with Sovrium badge on its pages',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, whose badge is hidden
      // WHEN: Lou opens the Overview
      // THEN: no Built with Sovrium badge is on the page
      await expectNoVendorBadge(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-092: APP-02 · the template adds a My orders page that shows each person only the orders they follow up',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /orders/mine over a my_orders view filtered on the owner, and the seed gives orders to Ari and Lou
      // WHEN: Ari signs in and opens My orders from the sidebar
      // THEN: the grid lists BC-1034 and BC-1043, his two, and not BC-1040, which is Lou's
      await expectOwnOrdersOnly(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-APP-REGRESSION: the pages of the template show the records and carry the shop',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-AUTOMATIONS-060: hides the Built with Sovrium badge on its pages', async () => {
        await expectNoVendorBadge(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-054: the Overview opens an order', async () => {
        await expectOverviewOpensAnOrder(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-055: the grid and the board', async () => {
        await expectGridAndBoardShowOrders(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-056: density and colour scheme', async () => {
        await expectDensityAndColourScheme(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-057: a branded sign-in page', async () => {
        await expectBrandedSignIn(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-058: the shop website opens the order form as a pop-up', async () => {
        await expectOrderFormEmbedded(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-092: adds a My orders page that shows each person only the orders they follow up', async () => {
        await expectOwnOrdersOnly(page, url)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-AUTOMATIONS-059
    }
  )
})
