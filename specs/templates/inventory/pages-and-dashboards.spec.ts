/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateKeyPairSync } from 'node:crypto'
import { expect, test } from '@/specs/fixtures/hermetic'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { selfSignedCertificatePem } from '@/specs/fixtures/sso-saml-idp'
import {
  BELOW_REORDER,
  LENA,
  SAM,
  SEED_PASSWORD,
  dataGrid,
  expectDrawerToShow,
  openedDrawer,
  recordBy,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
} from './copperleaf'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the inventory template: pages and dashboards (area APP)
 *
 * Source: docs/user-stories/template-apps/inventory/stories.md (US-TEMPLATE-INVENTORY-007)
 * Rows: docs/user-stories/template-apps/inventory/stories.md, APP-01 to APP-15
 *
 * The pages are the template's own. Every criterion asserts what the template does, and the
 * regression replays them all.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-INVENTORY-062 — APP-01 */
async function expectDashboardLandsAndOpensInPlace(page: Page, url: string): Promise<void> {
  // The Dashboard is the landing page
  await page.goto(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible()

  // A product it lists opens in the sheet on the Dashboard itself
  await page
    .getByRole('region', { name: 'Below reorder level' })
    .getByText('Sencha 100 g')
    .first()
    .click()
  await expect(page).toHaveURL(/^[^?]*\/\?record=/)
  await expectDrawerToShow(openedDrawer(page), 'TEA-SEN-100')
}

/** APP-TEMPLATE-INVENTORY-063 — APP-02 */
async function expectLinkOpensProduct(page: Page, url: string): Promise<void> {
  // A link naming one product opens it in the sheet, over the products grid
  const sencha = await recordBy(page.request, url, 'products', ['sku', 'TEA-SEN-100'])
  await page.goto(`${url}/products?record=${sencha.id}`)
  await expectDrawerToShow(openedDrawer(page), 'Sencha 100 g')
  await expect(dataGrid(page)).toBeAttached()
}

/** APP-TEMPLATE-INVENTORY-064 — APP-03 */
async function expectDashboardBuiltFromNamedSections(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  // A heading, four figure cards and three named sections
  await expect(page.locator('[data-component-type="kpi"]')).toHaveCount(4)
  for (const section of ['Products by category', 'Below reorder level', 'Latest movements']) {
    await expect(page.getByRole('heading', { level: 2, name: section })).toBeVisible()
  }
  // The sidebar names the app beside its icon
  const name = page.locator('aside').getByText('Copperleaf Tea Co.', { exact: true }).first()
  await expect(name).toBeVisible()
  // The sidebar header holds the icon, the name and the bell, in that order
  await expect(name.locator('..').locator('svg').first()).toBeVisible()
}

/** APP-TEMPLATE-INVENTORY-065 — APP-04 */
async function expectDashboardLists(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  // The products to reorder, and only those
  const reorder = page.getByRole('region', { name: 'Below reorder level' })
  for (const name of BELOW_REORDER) await expect(reorder).toContainText(name)
  await expect(reorder).not.toContainText('Jasmine pearls')
  // The six latest movements
  await expect(
    page.getByRole('region', { name: 'Latest movements' }).getByRole('listitem')
  ).toHaveCount(6)
}

/** APP-TEMPLATE-INVENTORY-066 — APP-05 */
async function expectDeliveryFormControls(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/forms/record-delivery`)
  // Pickers for the product, the kind and the warehouse
  for (const label of [/^Product/, /^Kind/, /^Warehouse/]) {
    await expect(page.getByLabel(label).first(), String(label)).toHaveAttribute('role', 'combobox')
  }
  // A number, a date and a line of text
  await expect(page.getByLabel(/^Quantity/)).toHaveAttribute('type', 'number')
  await expect(page.getByLabel(/^Date/)).toHaveAttribute('data-component-type', 'date-picker')
  await expect(page.getByLabel(/^Note/)).toBeEditable()
}

/** APP-TEMPLATE-INVENTORY-067 — APP-06 */
async function expectCategoryChart(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  const chart = page
    .getByRole('region', { name: 'Products by category' })
    .locator('[data-component-type="chart"]')
  // A bar for each of the four categories
  await expect(chart.locator('.recharts-bar-rectangle')).toHaveCount(4)
  for (const category of ['Black tea', 'Green tea', 'Herbal', 'Accessories']) {
    await expect(chart).toContainText(category)
  }
}

/** APP-TEMPLATE-INVENTORY-068 — APP-07 */
async function expectButtonsAct(page: Page, url: string): Promise<void> {
  // New product opens an empty product in the sheet
  await page.goto(`${url}/products`)
  await page
    .getByRole('group', { name: 'Product controls' })
    .getByRole('button', { name: 'New product' })
    .click()
  await expect(openedDrawer(page).getByRole('textbox', { name: 'SKU' })).toHaveValue('')
  await page.keyboard.press('Escape')

  // Sign out ends the session and opens the sign-in page
  await page.goto(`${url}/`)
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(`${url}/sign-in`)
  const session = await page.request.get(`${url}/api/auth/get-session`)
  expect(await session.text()).not.toContain('sam.whitlow@copperleaf.example')
}

/** APP-TEMPLATE-INVENTORY-069 — APP-09 */
async function expectSignInAndClosedSignUp(page: Page, url: string): Promise<void> {
  // The team signs in on the app's own page
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByLabel(/email/i).fill(LENA)
  await page.getByLabel(/password/i).fill(SEED_PASSWORD)
  // The password form's own button, beside the other ways to sign in
  await page.getByRole('button', { name: 'Sign In', exact: true }).click()
  await expect(page).toHaveURL(`${url}/`)

  // A stranger cannot make an account
  const signUp = await fetch(`${url}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'stranger@example.org',
      password: 'Stranger-Password-1',
      name: 'A Stranger',
    }),
  })
  expect(signUp.ok).toBe(false)
}

/** APP-TEMPLATE-INVENTORY-070 — APP-13 */
async function expectOwnNameAndQuietBadge(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/products`)
  // The page carries the tea company's name and icon
  await expect(page).toHaveTitle('Products · Copperleaf Tea Co.')
  await expect(page.locator('link[rel="icon"]').first()).toHaveAttribute('href', /favicon\.svg/)
  // The vendor badge is one small link floating in the corner
  const badge = page.getByRole('link', { name: /Built with Sovrium/ })
  await expect(badge).toHaveCount(1)
  const position = await badge.evaluate((el) => {
    const fixed = (node: Element | null): boolean =>
      node !== null && (getComputedStyle(node).position === 'fixed' || fixed(node.parentElement))
    return fixed(el)
  })
  expect(position).toBe(true)
}

/** APP-TEMPLATE-INVENTORY-071 — APP-14 */
async function expectTeaGreenTheme(page: Page, url: string): Promise<void> {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(`${url}/products`)
  // The app's design sets its primary colour, the tea green, on every page
  const primary = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
  )
  expect(primary).toBe('oklch(0.47 0.09 160)')
  const button = page
    .getByRole('group', { name: 'Product controls' })
    .getByRole('button', { name: 'New product' })
  const background = await button.evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(background).not.toBe('rgba(0, 0, 0, 0)')
}

/** APP-TEMPLATE-INVENTORY-072 — APP-08 */
async function expectNewProductForAdminsOnly(page: Page, url: string): Promise<void> {
  const newProduct = (p: Page) =>
    p.getByRole('group', { name: 'Product controls' }).getByRole('button', { name: 'New product' })
  try {
    // Sam, an admin, finds New product above the products
    await signIn(page, url, SAM)
    await page.goto(`${url}/products`)
    await expect(newProduct(page)).toBeVisible()
    // Lena, a member, who may change products but not add one, does not
    await signIn(page, url, LENA)
    await page.goto(`${url}/products`)
    await expect(page.getByRole('group', { name: 'Product controls' })).toBeVisible()
    await expect(newProduct(page)).toHaveCount(0)
  } finally {
    await signIn(page, url, SAM)
  }
}

/** APP-TEMPLATE-INVENTORY-119 — APP-08 */
async function expectAdminOnlyElements(page: Page, url: string): Promise<void> {
  const reorderListButton = (p: Page) => p.getByRole('button', { name: 'Write a reorder list' })
  const kpi = (p: Page, label: string) =>
    p.locator('[data-component-type="kpi"]').filter({ hasText: label })
  const sidebarLink = (p: Page, name: string) =>
    p.locator('aside').getByRole('link', { name, exact: true })
  try {
    // Sam, an admin, finds the reorder-list button, the stock value and the admin-only tables
    await signIn(page, url, SAM)
    await page.goto(`${url}/`)
    await expect(reorderListButton(page)).toBeVisible()
    await expect(kpi(page, 'Stock value')).toBeVisible()
    await expect(sidebarLink(page, 'All suppliers')).toBeVisible()
    // The deleted movements sit in the Corrections group, folded until it is opened
    await page.locator('aside').getByRole('button', { name: 'Corrections' }).click()
    await expect(sidebarLink(page, 'Deleted movements')).toBeVisible()

    // Lena, a member, finds the rest of the Dashboard and the sidebar, but none of them
    await signIn(page, url, LENA)
    await page.goto(`${url}/`)
    await expect(kpi(page, 'Below reorder level')).toBeVisible()
    await expect(sidebarLink(page, 'All warehouses')).toBeVisible()
    await expect(reorderListButton(page)).toHaveCount(0)
    await expect(kpi(page, 'Stock value')).toHaveCount(0)
    await expect(sidebarLink(page, 'All suppliers')).toHaveCount(0)
    await expect(sidebarLink(page, 'Deleted movements')).toHaveCount(0)
  } finally {
    await signIn(page, url, SAM)
  }
}

/**
 * The company identity provider's signing certificate, as the operator puts it in
 * SSO_SAML_CERT: the `company` single sign-on of config/auth.yaml is drawn only once
 * it is set.
 */
const COMPANY_IDP_KEYS = generateKeyPairSync('rsa', { modulusLength: 2048 })
const SSO_SAML_CERT = selfSignedCertificatePem(
  COMPANY_IDP_KEYS.privateKey,
  COMPANY_IDP_KEYS.publicKey,
  'idp.copperleaf.example'
)

/** APP-TEMPLATE-INVENTORY-073 — APP-10 */
async function expectCompanyAccountSignIn(page: Page, url: string): Promise<void> {
  await page.context().clearCookies()
  // The company's identity provider is not reachable from the test: answer for it
  await page.route('https://idp.copperleaf.example/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Company sign-in</h1>' })
  )
  try {
    await page.goto(`${url}/sign-in`)
    await waitForIslandReady(page, '[data-island="auth-form"]')
    // A person of the team signs in with the account her company gave her, no password
    const button = page.getByRole('button', { name: 'Sign in with your company account' })
    await expect(button).toBeVisible()
    const toProvider = page.waitForRequest((r) =>
      r.url().startsWith('https://idp.copperleaf.example/sso/saml')
    )
    await button.click()
    // …and is sent to her company's sign-on page, carrying the app's SAML request
    expect(new URL((await toProvider).url()).searchParams.get('SAMLRequest')).toBeTruthy()
  } finally {
    await page.unroute('https://idp.copperleaf.example/**')
  }
}

/** APP-TEMPLATE-INVENTORY-126 — APP-10 */
async function expectNoGoogleButtonWithoutCredentials(page: Page, url: string): Promise<void> {
  // The template declares Google sign-in, but this server has no GOOGLE_CLIENT_ID
  // or GOOGLE_CLIENT_SECRET, so a Google button could not finish a sign-in
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  // The other ways in are drawn: the email form and the company account
  await expect(page.getByLabel(/email/i)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign In', exact: true })).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Sign in with your company account' })
  ).toBeVisible()
  // …and no Google button is
  await expect(page.getByRole('button', { name: /google/i })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /google/i })).toHaveCount(0)
}

/** APP-TEMPLATE-INVENTORY-074 — APP-11 */
async function expectPreviewExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('sovrium preview')
  expect(notes).toContain('sovrium deploy --from-preview')
}

/** APP-TEMPLATE-INVENTORY-075 — APP-12 */
async function expectOwnDomainExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('BASE_URL')
  expect(notes).toMatch(/own domain/i)
}

/** APP-TEMPLATE-INVENTORY-076 — APP-15 */
async function expectDashboardScript(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  // A script of the page says when the figures were read
  await expect(page.getByText(/^Figures read at \d{1,2}:\d{2}/)).toBeVisible()
}

// ── Sign out at every width ───────────────────────────────────────────────────

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1280, height: 900 }

/** Press Sign out, then the session is gone and the sign-in page is open. */
async function expectSignedOutBy(page: Page, url: string, signOut: Locator): Promise<void> {
  await signOut.click()
  await expect(page).toHaveURL(`${url}/sign-in`)
  const session = await page.request.get(`${url}/api/auth/get-session`)
  expect(await session.text()).not.toContain(SAM)
}

/** APP-TEMPLATE-INVENTORY-123 */
async function expectSignOutOnAPhone(page: Page, url: string): Promise<void> {
  // Sam on a phone, on the products grid
  await page.setViewportSize(PHONE)
  await page.goto(`${url}/products`)
  // The menu button opens the navigation, Sign out at its foot
  await page.getByRole('button', { name: 'Menu' }).click()
  const menu = page.getByRole('dialog', { name: 'Menu' })
  await expect(menu).toBeVisible()
  const signOut = menu.getByRole('button', { name: 'Sign out' })
  await expect(signOut).toBeVisible()
  // A target a finger can press, reached by the keyboard
  const box = await signOut.boundingBox()
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(24)
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(24)
  await signOut.focus()
  await expect(signOut).toBeFocused()
  await expectSignedOutBy(page, url, signOut)
}

/** APP-TEMPLATE-INVENTORY-124 */
async function expectSignOutInTheSidebarFooter(page: Page, url: string): Promise<void> {
  // Sam on a desktop: Sign out stands at the foot of the sidebar, inside it
  await page.setViewportSize(DESKTOP)
  await page.goto(`${url}/products`)
  const signOut = page.locator('[data-sidebar="footer"]').getByRole('button', { name: 'Sign out' })
  await expect(signOut).toBeVisible()
  await expectSignedOutBy(page, url, signOut)
}

test.describe('US-TEMPLATE-INVENTORY-007: Pages and dashboards', () => {
  const app = useSeededTemplate({ SSO_SAML_CERT })

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-INVENTORY-062: APP-01 · the Dashboard is the landing page, and a product it lists opens in the sheet on the Dashboard itself',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam, signed in
      // WHEN: he opens the app and clicks the Sencha under Below reorder level
      // THEN: the Dashboard is there, and the Sencha opens over it
      await expectDashboardLandsAndOpensInPlace(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-063: APP-02 · a link to a product opens it in the sheet over the products grid',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a link naming the Sencha
      // WHEN: Sam follows it
      // THEN: the Sencha opens in the sheet over the grid
      await expectLinkOpensProduct(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-064: APP-03 · the Dashboard is built from figure cards and named sections, and the sidebar names the app beside its icon',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the Dashboard
      // WHEN: it loads
      // THEN: four figure cards, three named sections, the app name and its icon in the sidebar
      await expectDashboardBuiltFromNamedSections(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-065: APP-04 · the Dashboard lists the products to reorder and the six latest movements, read from the tables',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the Dashboard
      // WHEN: it loads
      // THEN: the three products to reorder, and six movements
      await expectDashboardLists(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-066: APP-05 · the delivery form offers pickers for the product, the kind and the warehouse, a number, a date and a note',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on /forms/record-delivery
      // WHEN: he reads its controls
      // THEN: three pickers, a number, a date and a text field
      await expectDeliveryFormControls(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-067: APP-06 · the Dashboard charts the products with a bar for each category',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the Dashboard
      // WHEN: the chart draws
      // THEN: four bars, one per category
      await expectCategoryChart(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-068: APP-07 · New product opens an empty product in the sheet, and Sign out ends the session on the sign-in page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the products grid
      // WHEN: he presses New product, then Sign out
      // THEN: an empty product opens, then the sign-in page with no session
      await expectButtonsAct(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-069: APP-09 · the team signs in on the app sign-in page, and a stranger cannot make an account',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the sign-in page, and a stranger
      // WHEN: Lena signs in, and the stranger tries to sign up
      // THEN: Lena lands on the Dashboard, the stranger is refused
      await expectSignInAndClosedSignUp(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-070: APP-13 · each page carries the tea company name and icon, the vendor badge one small link floating in the corner',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the products grid
      // WHEN: the page loads
      // THEN: its title and favicon are the app's, and the badge floats
      await expectOwnNameAndQuietBadge(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-071: APP-14 · every page takes the tea green of the app design',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the products grid, in light mode
      // WHEN: the page loads
      // THEN: its primary colour is the design's green and the main button is filled
      await expectTeaGreenTheme(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-072: APP-08 · Sam, an admin, sees New product above the products, and Lena, a member, does not',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: products an admin may add and a member may only change
      // WHEN: Sam, then Lena, open Products
      // THEN: New product is drawn for Sam, and not for Lena
      await expectNewProductForAdminsOnly(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-119: APP-08 · the Dashboard shows the reorder-list button and the stock value to Sam, an admin, and the sidebar the suppliers and the deleted movements, and Lena, a member, sees none of them',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a Dashboard button and figure shown to admins only, and two sidebar entries kept for the admin console
      // WHEN: Sam, then Lena, open the Dashboard
      // THEN: Sam finds all four; Lena finds the rest of the Dashboard and the sidebar, but not them
      await expectAdminOnlyElements(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-073: APP-10 · the sign-in page offers the team their company account, and the button sends a person to the company sign-on page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, whose `company` SAML provider has its certificate in SSO_SAML_CERT
      // WHEN: a visitor opens the sign-in page and clicks the company account button
      // THEN: the button is offered, and the browser is sent to the company's sign-on URL with a SAML request
      await expectCompanyAccountSignIn(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-126: APP-10 · with no Google credentials on the server, the sign-in page shows no Google button, and still offers the email form and the company account',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares Google sign-in, booted with no GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET
      // WHEN: a visitor opens the sign-in page
      // THEN: the email form and the company account button are drawn, and no Google button is
      await expectNoGoogleButtonWithoutCredentials(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-074: APP-11 · the template tells, in the scaffold notes, how to try a change on a preview copy before publishing it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the preview note
      // WHEN: its notes are read
      // THEN: it names sovrium preview and sovrium deploy --from-preview
      await expectPreviewExplained()
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-075: APP-12 · the template tells, in the scaffold notes, how to serve the app on its own domain with BASE_URL',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the domain note
      // WHEN: its notes are read
      // THEN: it names BASE_URL and the app's own domain
      await expectOwnDomainExplained()
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-076: APP-15 · the template adds a script to the Dashboard that says when its figures were read',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the Dashboard declares a page script
      // WHEN: Sam opens the Dashboard
      // THEN: a line says the time the figures were read
      await expectDashboardScript(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-123: on a phone, the menu button opens the navigation with a Sign out a finger and a keyboard can press, which ends the session on the sign-in page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the products grid, on a phone 390 pixels wide
      // WHEN: he opens the menu and presses Sign out
      // THEN: Sign out is in the menu, and he is signed out on the sign-in page
      await expectSignOutOnAPhone(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-124: on a desktop, Sign out stands at the foot of the sidebar, inside the sidebar itself',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the products grid, on a desktop 1280 pixels wide
      // WHEN: he presses Sign out in the sidebar
      // THEN: he is signed out on the sign-in page
      await expectSignOutInTheSidebarFooter(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-APP-REGRESSION: the pages and the dashboard the template ships',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-INVENTORY-062: the Dashboard opens a product in place', async () => {
        await expectDashboardLandsAndOpensInPlace(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-063: a link opens a product', async () => {
        await expectLinkOpensProduct(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-064: cards and named sections', async () => {
        await expectDashboardBuiltFromNamedSections(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-065: the Dashboard lists', async () => {
        await expectDashboardLists(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-066: the delivery form controls', async () => {
        await expectDeliveryFormControls(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-067: the category chart', async () => {
        await expectCategoryChart(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-070: the name, the icon and the badge', async () => {
        await expectOwnNameAndQuietBadge(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-071: the tea green', async () => {
        await expectTeaGreenTheme(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-072: New product for admins only', async () => {
        await expectNewProductForAdminsOnly(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-119: admin-only elements on the Dashboard and the sidebar', async () => {
        await expectAdminOnlyElements(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-076: the dashboard script', async () => {
        await expectDashboardScript(page, url)
      })

      // Last two: they end Sam's session
      await test.step('APP-TEMPLATE-INVENTORY-068: buttons that act', async () => {
        await expectButtonsAct(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-069: sign-in, and no sign-up', async () => {
        await expectSignInAndClosedSignUp(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-073: the company account sign-in', async () => {
        await expectCompanyAccountSignIn(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-126: no Google button without its credentials', async () => {
        await expectNoGoogleButtonWithoutCredentials(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-074: the preview note', async () => {
        await expectPreviewExplained()
      })

      await test.step('APP-TEMPLATE-INVENTORY-075: the own-domain note', async () => {
        await expectOwnDomainExplained()
      })

      await test.step('APP-TEMPLATE-INVENTORY-123: Sign out on a phone', async () => {
        await signIn(page, url, SAM)
        await expectSignOutOnAPhone(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-124: Sign out at the foot of the sidebar', async () => {
        await signIn(page, url, SAM)
        await expectSignOutInTheSidebarFooter(page, url)
      })
    }
  )
})
