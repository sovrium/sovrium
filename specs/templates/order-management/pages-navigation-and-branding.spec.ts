/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  JO,
  MIA,
  NINA,
  ROSA,
  THEO,
  acceptInvitation,
  apiAs,
  approvalFor,
  dataGrid,
  fileRefund,
  linkedId,
  listRecords,
  openOrder,
  pageStatus,
  recordBy,
  recordRows,
  scaffoldNotes,
  scaffoldTemplate,
  signIn,
  useSeededTemplate,
  withdrawRefund,
} from './alder-pine'
import type { Page } from '@playwright/test'

const mailpit = new MailpitHelper()

/**
 * E2E Tests for the order-management template: pages, navigation and branding (area APP)
 *
 * Source: docs/user-stories/template-apps/order-management/stories.md (US-TEMPLATE-ORDER-MANAGEMENT-007)
 * Rows: docs/user-stories/template-apps/order-management/stories.md, APP-01 to APP-16
 *
 * Every criterion asserts what the template does, and the regression replays them all, one step
 * each.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** The sidebar of each role, in its order. */
const SIDEBARS = {
  admin: [
    'Overview',
    'Customers',
    'Orders',
    'Deliveries',
    'Stock',
    'Refund requests',
    'Approvals',
    'Assistant',
    'Team',
    'Settings',
    'Workflows',
    'Run history',
  ],
  team: [
    'Overview',
    'Customers',
    'Orders',
    'Deliveries',
    'Stock',
    'Refund requests',
    'Approvals',
    'Assistant',
    'Settings',
  ],
  viewer: ['Overview', 'Customers', 'Orders', 'Deliveries', 'Refund requests', 'Settings'],
} as const

/** APP-TEMPLATE-ORDER-MANAGEMENT-049 — APP-01 */
async function expectSidebarPerRole(page: Page, url: string): Promise<void> {
  for (const [email, entries] of [
    [ROSA, SIDEBARS.admin],
    [MIA, SIDEBARS.team],
    [THEO, SIDEBARS.team],
    [NINA, SIDEBARS.viewer],
  ] as const) {
    await signIn(page, url, email)
    await page.goto(`${url}/orders`)
    const aside = page.locator('aside').first()
    // Each role is offered the pages it may open, and those only, in its navigation
    const nav = aside.getByRole('navigation').first()
    for (const label of entries) {
      await expect(
        nav.getByRole('link', { name: label, exact: true }),
        `${email} ${label}`
      ).toBeVisible()
    }
    await expect(nav.getByRole('link'), email).toHaveCount(entries.length)
    // and, at the foot of the sidebar, Your account beside Sign out
    await expect(aside.getByRole('link', { name: 'Your account' }), email).toBeVisible()
    // The current page is marked
    await expect(nav.getByRole('link', { name: 'Orders', exact: true })).toHaveAttribute(
      'aria-current',
      'page'
    )
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-050 — APP-02 */
async function expectCustomerPageLayout(page: Page, url: string): Promise<void> {
  await signIn(page, url, THEO)
  const studio = await recordBy(await apiAs(url, ROSA), 'customers', [
    'name',
    'Alder & Pine Studio',
  ])
  await page.goto(`${url}/customers/${studio.id}`)
  const aside = page.getByRole('complementary', { name: 'Alder & Pine Studio' })
  await expect(aside.getByRole('region', { name: 'Spend by month' })).toBeVisible()
  await expect(aside.getByRole('region', { name: 'Latest orders' })).toBeVisible()
  // The list and the detail sit side by side on a wide screen
  const list = page.locator('[data-component-type="data-table"]').first()
  const [listBox, asideBox] = [await list.boundingBox(), await aside.boundingBox()]
  expect(listBox && asideBox && asideBox.x > listBox.x).toBe(true)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-051 — APP-03 */
async function expectToolbarButtons(page: Page, url: string): Promise<void> {
  await signIn(page, url, THEO)
  await page.goto(`${url}/customers`)
  for (const label of ['Export CSV', 'Import CSV', 'New customer']) {
    await expect(page.getByRole('button', { name: label })).toBeVisible()
  }
  await page.getByRole('button', { name: 'New customer' }).click()
  await expect(page.getByRole('dialog').last()).toBeVisible()
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-052 — APP-04 */
async function expectOrderDrawer(page: Page, url: string): Promise<void> {
  await signIn(page, url, THEO)
  const drawer = await openOrder(page, url, 'AP-1042')
  await expect(drawer.getByRole('region', { name: 'Refund requests' })).toBeVisible()
  await expect(page).toHaveURL(/[?&]record=/)
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-053 — APP-05 */
async function expectApprovalConfirmedAndToasted(page: Page, url: string): Promise<void> {
  const reason = 'Stool wobbles on one leg'
  const id = await fileRefund(url, THEO, { order: 'AP-1044', amount: 45, reason })
  try {
    await approvalFor(url, ROSA, reason)
    await signIn(page, url, ROSA)
    await page.goto(`${url}/approvals`)
    const row = page.getByRole('region', { name: 'Waiting for you' }).getByRole('row').filter({
      hasText: reason,
    })
    await row.getByRole('button', { name: 'Approve' }).click()
    // A confirmation first, then a toast
    const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog')).last()
    await expect(confirm).toContainText('Approve this refund?')
    await confirm.getByRole('button', { name: 'Approve' }).click()
    await expect(
      page
        .getByText('Approval recorded. A request you asked for yourself goes to another approver.')
        .first()
    ).toBeVisible()
  } finally {
    await withdrawRefund(url, { id, reason, order: 'AP-1044' }, 'Paid')
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-054 — APP-06 */
async function expectToolbarReused(page: Page, url: string): Promise<void> {
  await signIn(page, url, THEO)
  const studio = await recordBy(await apiAs(url, ROSA), 'customers', [
    'name',
    'Alder & Pine Studio',
  ])
  // The same toolbar block above the list on both customer pages
  for (const path of ['/customers', `/customers/${studio.id}`]) {
    await page.goto(`${url}${path}`)
    await expect(page.getByRole('searchbox', { name: 'Search customers' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'New customer' })).toBeVisible()
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-055 — APP-07 */
async function expectGreenTheme(page: Page, url: string): Promise<void> {
  await signIn(page, url, THEO)
  await page.goto(`${url}/customers`)
  const primary = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--primary')
  )
  expect(primary).toContain('0.44 0.08 162')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-114 — APP-07 */
async function expectBadgesRestyled(page: Page, url: string): Promise<void> {
  // The template restyles every badge of the app in its design, beside the theme colour
  const scaffold = await scaffoldTemplate({ demo: false })
  const design = await (async () => {
    try {
      return Bun.YAML.parse(
        await readFile(join(scaffold.dir, 'config', 'design.yaml'), 'utf8')
      ) as {
        readonly components?: { readonly badge?: { readonly parts?: { readonly root?: string } } }
      }
    } finally {
      await scaffold.cleanup()
    }
  })()
  const classes = (design.components?.badge?.parts?.root ?? '').split(/\s+/).filter(Boolean)
  expect(classes.length).toBeGreaterThan(0)
  // and each order status drawn as a badge wears those classes
  await signIn(page, url, THEO)
  await page.goto(`${url}/orders`)
  // A status chip of the orders grid, not the sidebar's count badge
  const badge = recordRows(dataGrid(page)).locator('td span[data-component-type="badge"]').first()
  await expect(badge).toBeVisible()
  const worn = ((await badge.getAttribute('class')) ?? '').split(/\s+/)
  for (const name of classes) expect(worn, name).toContain(name)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-056 — APP-08 */
async function expectBrandedSignIn(page: Page, url: string): Promise<void> {
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
  await expect(page.getByText('Alder & Pine Supply').first()).toBeVisible()
  await expect(page).toHaveTitle('Sign in · Alder & Pine Supply')
  await expect(page.locator('link[rel="icon"]').first()).toHaveAttribute('href', /favicon\.svg/)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-057 — APP-13 */
async function expectAddresses(page: Page, url: string): Promise<void> {
  await signIn(page, url, THEO)
  const birchline = await recordBy(await apiAs(url, ROSA), 'customers', [
    'name',
    'Birchline Interiors',
  ])
  await page.goto(`${url}/customers/${birchline.id}`)
  await expect(page.getByRole('complementary', { name: 'Birchline Interiors' })).toBeVisible()
  await page.goto(`${url}/?period=7d`)
  await expect(
    page.getByRole('navigation', { name: 'Period' }).getByRole('link', { name: '7 days' })
  ).toHaveAttribute('aria-current', 'true')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-058 — APP-14 */
async function expectCommandPalette(page: Page, url: string): Promise<void> {
  await signIn(page, url, ROSA)
  await page.goto(`${url}/_admin`)
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('combobox')).toBeFocused()
  await dialog.getByRole('combobox').fill('Orders')
  await expect(dialog.getByRole('option').first()).toBeVisible()
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-059 — APP-15 */
async function expectPhoneMenu(page: Page, url: string): Promise<void> {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, url, THEO)
  await page.goto(`${url}/orders`)
  const menu = page.getByRole('button', { name: 'Menu' })
  await expect(menu).toBeVisible()
  await menu.click()
  await expect(
    page.getByRole('link', { name: 'Approvals' }).filter({ visible: true })
  ).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 720 })
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-129 — APP-15 */
async function expectOrderActionsOnAPhone(page: Page, url: string): Promise<void> {
  const actions = [
    'Make invoice',
    'Check stock',
    'Track shipment',
    'Ask the carrier',
    'Print labels',
  ]
  const rosa = await apiAs(url, ROSA)
  const order = await recordBy(rosa, 'orders', ['reference', 'AP-1047'])
  await page.setViewportSize({ width: 390, height: 844 })
  try {
    // On a phone the grid draws no row menu, so Theo of ops opens the order and finds
    // Order actions in it
    await signIn(page, url, THEO)
    const drawer = await openOrder(page, url, 'AP-1047')
    await expect(drawer.getByRole('button', { name: 'Delivery signature' })).toBeVisible()
    await drawer.getByRole('button', { name: 'Order actions' }).click()
    // which opens the order's own actions page, every action of the row menu on it
    await expect(page).toHaveURL(new RegExp(`/orders/${String(order.id)}/actions$`))
    await expect(page.getByRole('heading', { level: 1, name: 'Order actions' })).toBeVisible()
    await expect(page.locator('main')).toContainText('AP-1047')
    for (const label of actions) {
      await expect(page.getByRole('button', { name: label, exact: true }), label).toBeVisible()
    }
    // and they work from there: Make invoice files the order as a PDF
    await page.getByRole('button', { name: 'Make invoice', exact: true }).click()
    await expect
      .poll(
        async () => (await recordBy(rosa, 'orders', ['reference', 'AP-1047'])).fields['invoice'],
        { timeout: 30_000 }
      )
      .toBeTruthy()
    // A finance lead opens the same order without them, and the actions page is not hers
    await signIn(page, url, MIA)
    const hers = await openOrder(page, url, 'AP-1047')
    for (const label of ['Order actions', ...actions]) {
      await expect(hers.getByRole('button', { name: label, exact: true }), label).toHaveCount(0)
    }
    expect(await pageStatus(url, `/orders/${String(order.id)}/actions`, MIA)).toBe(404)
  } finally {
    await page.setViewportSize({ width: 1280, height: 720 })
    await rosa.patch(`/api/tables/orders/records/${order.id}`, {
      data: { fields: { invoice: order.fields['invoice'] ?? null } },
    })
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-061 — APP-10 */
async function expectFramingOffered(): Promise<void> {
  // The scaffold's .env.example offers the origins allowed to frame the app's pages
  const { env } = await scaffoldNotes()
  expect(env).toMatch(/^# SOVRIUM_FRAME_ANCESTORS=https:\/\//m)
}

/** Whether `email`, signed in afresh, lists exactly the orders of `customer` and is refused another's. */
async function expectReadsOnlyItsCompany(
  url: string,
  email: string,
  customer: string
): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  const company = await recordBy(rosa, 'customers', ['name', customer])
  const all = await listRecords(rosa, 'orders')
  const its = all.filter((o) => linkedId(o.fields['customer']) === String(company.id))
  const another = all.find((o) => linkedId(o.fields['customer']) !== String(company.id))
  expect(its.length, customer).toBeGreaterThan(0)
  if (another === undefined) throw new Error(`every seeded order is ${customer}'s`)
  const contact = await apiAs(url, email)
  const listed = await listRecords(contact, 'orders')
  expect(listed.map((o) => String(o.id)).sort()).toEqual(its.map((o) => String(o.id)).sort())
  expect((await contact.get(`/api/tables/orders/records/${another.id}`)).status()).toBe(404)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-060 — APP-09 */
async function expectCustomerPortal(page: Page, url: string): Promise<void> {
  // Jo, Fjord Hotel Group's contact, reads her company's orders and no other
  await expectReadsOnlyItsCompany(url, JO, 'Fjord Hotel Group')
  await signIn(page, url, JO)
  const response = await page.goto(`${url}/portal`)
  expect(response?.status()).toBe(200)
  const fjord = await recordBy(await apiAs(url, ROSA), 'customers', ['name', 'Fjord Hotel Group'])
  for (const order of (await listRecords(await apiAs(url, ROSA), 'orders')).filter(
    (o) => linkedId(o.fields['customer']) === String(fjord.id)
  )) {
    await expect(page.getByText(String(order.fields['reference'])).first()).toBeVisible()
  }
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  // The back office stays closed to her
  expect(await pageStatus(url, '/orders', JO)).toBe(404)

  // An admin invites a contact for Dune Architects from Team
  const since = Date.now()
  const contact = `ines.duval.${Date.now().toString(36)}@dunearchitects.example`
  await signIn(page, url, ROSA)
  await page.goto(`${url}/team`)
  const invite = page.getByRole('region', { name: 'Invite a customer contact' })
  await invite.getByLabel('Name').fill('Inès Duval')
  await invite.getByLabel('Email').fill(contact)
  await invite.getByLabel('Company').fill('Dune Architects')
  await invite.getByRole('button', { name: 'Send the invitation' }).click()
  // The form says she is emailed once SMTP_HOST is set
  await expect(page.getByText(/Invitation made/)).toBeVisible()
  // She accepts the invitation sent to her, and holds the customer role
  await acceptInvitation(mailpit, url, contact, since)
  const people = (
    (await (await (await apiAs(url, ROSA)).get('/api/admin/users')).json()) as {
      users: readonly { email: string; role?: string }[]
    }
  ).users
  expect(people.find((u) => u.email === contact)?.role).toBe('customer')
  // and reads Dune Architects' orders only
  await expectReadsOnlyItsCompany(url, contact, 'Dune Architects')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-062 — APP-11 */
async function expectCarrierFrame(page: Page, url: string): Promise<void> {
  await signIn(page, url, THEO)
  const response = await page.goto(`${url}/deliveries`)
  expect(response?.status()).toBe(200)
  // The carrier's live status, framed from the carrier's own site
  const frame = page.locator('iframe[title="Carrier status"]')
  await expect(frame).toHaveCount(1)
  await expect(frame).toHaveAttribute('src', /^https:\/\//)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-063 — APP-12 */
async function expectFrench(page: Page, url: string): Promise<void> {
  await signIn(page, url, ROSA)
  const response = await page.goto(`${url}/fr/`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1, name: 'Aperçu' })).toBeVisible()
  // The whole sidebar reads in French
  const nav = page.getByRole('navigation').first()
  for (const entry of [
    'Aperçu',
    'Clients',
    'Commandes',
    'Livraisons',
    'Stock',
    'Demandes de remboursement',
    'Approbations',
    'Assistant',
    'Équipe',
    'Paramètres',
    'Automatisations',
    'Historique des exécutions',
  ]) {
    await expect(nav.getByRole('link', { name: entry, exact: true }), entry).toBeVisible()
  }
  // So does the orders page: its heading and every column, none left in English
  await page.goto(`${url}/fr/orders`)
  await expect(page.getByRole('heading', { level: 1, name: 'Commandes' })).toBeVisible()
  for (const header of [
    'Commande',
    'Client',
    'Statut',
    'Passée le',
    'Livraison',
    'Pièces',
    'Total',
    'Coût',
    'Marge',
    'Actions sur la commande',
  ]) {
    await expect(
      page.getByRole('columnheader', { name: header, exact: true }).first(),
      header
    ).toBeVisible()
  }
  for (const english of ['Order', 'Customer', 'Placed', 'Delivery', 'Pieces', 'Margin']) {
    await expect(
      page.getByRole('columnheader', { name: english, exact: true }),
      english
    ).toHaveCount(0)
  }
  // Its toolbar and its statuses too, none left in English
  const main = page.locator('main')
  for (const french of ['Exporter en CSV', 'Nouvelle commande']) {
    await expect(main.getByText(french, { exact: true }).first(), french).toBeVisible()
  }
  for (const english of ['Export CSV', 'New order']) {
    await expect(main.getByText(english, { exact: true }), english).toHaveCount(0)
  }
  const row = recordRows(dataGrid(page)).filter({ hasText: 'AP-1049' })
  await expect(row.locator('td[data-field="status"]')).toHaveText(/Payée/)
  await expect(row.locator('td[data-field="status"]')).not.toHaveText(/\bPaid\b/)
  // An order's row menu offers its actions in French
  await row.locator('td').last().getByRole('button').click()
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem', { name: 'Faire la facture' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: "Suivre l'envoi" })).toBeVisible()
  await expect(menu).not.toContainText('Make invoice')
  await expect(menu).not.toContainText('Track shipment')
  await page.keyboard.press('Escape')
  // and its drawer, its empty list too
  await row.locator('td[data-field="reference"]').click()
  const drawer = page.getByRole('dialog', { name: 'AP-1049' })
  await expect(drawer).toBeVisible()
  await expect(drawer).not.toContainText('No refund requested on this order.')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-064 — APP-16 */
async function expectOwnDomainOffered(): Promise<void> {
  // The scaffold's .env.example offers the public address the app answers on
  const { env } = await scaffoldNotes()
  expect(env).toMatch(/^# BASE_URL=https:\/\//m)
}

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-007: Pages, navigation and branding', () => {
  const app = useSeededTemplate(() =>
    mailpit.getSmtpEnv('support@alderpine.example', { fromName: 'Alder & Pine Supply' })
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-049: APP-01 · each role gets a sidebar of the pages it may open and those only, admin twelve, finance and ops nine, a viewer six, the current one marked',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Rosa, Mia, Theo and Nina
      // WHEN: each opens Orders
      // THEN: each sidebar lists exactly its role's pages, and Orders is marked current
      await expectSidebarPerRole(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-050: APP-02 · the customer page lays the list and the detail side by side, the detail in sections for its spend and its latest orders',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the page of Alder & Pine Studio on a wide screen
      // WHEN: Theo opens it
      // THEN: the detail sits right of the list, with Spend by month and Latest orders sections
      await expectCustomerPageLayout(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-051: APP-03 · the customer toolbar offers Export CSV, Import CSV and New customer, which opens the customer drawer',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Theo on Customers
      // WHEN: he clicks New customer
      // THEN: the three buttons are there and the drawer opens
      await expectToolbarButtons(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-052: APP-04 · an order opens in a drawer at its own address with its refund requests, and Escape closes it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Theo on Orders
      // WHEN: he opens AP-1042, then presses Escape
      // THEN: the drawer shows Refund requests, the address names the record, and it closes
      await expectOrderDrawer(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-053: APP-05 · Approve asks to confirm, then says in a toast that the approval is recorded',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a 45 EUR request waiting on Approvals
      // WHEN: Rosa clicks Approve and confirms
      // THEN: the confirmation reads Approve this refund? and a toast reads Approval recorded, a request of one's own going to another approver
      await expectApprovalConfirmedAndToasted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-054: APP-06 · one customer toolbar block serves both customer pages',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: /customers and /customers/<id>
      // WHEN: Theo opens each
      // THEN: the same search and New customer button sit above the list
      await expectToolbarReused(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-055: APP-07 · the pages wear the template green as their primary colour',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: any page of the app
      // WHEN: its primary colour token is read
      // THEN: it is the green the design declares
      await expectGreenTheme(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-056: APP-08 · the sign-in page carries the app mark, its name, its title and its favicon',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a signed-out visitor
      // WHEN: they open /sign-in
      // THEN: Sign in under Alder & Pine Supply, the page titled after the app, its favicon set
      await expectBrandedSignIn(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-057: APP-13 · a customer has an address of its own, and the overview period is part of its address',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Birchline Interiors and the overview
      // WHEN: Theo opens /customers/<id> and /?period=7d
      // THEN: that customer is shown, and 7 days is marked current
      await expectAddresses(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-058: APP-14 · the admin opens the console command palette with Ctrl K and finds a page by typing',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Rosa in the console
      // WHEN: she presses Ctrl K and types Orders
      // THEN: the palette takes the focus and offers a result
      await expectCommandPalette(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-059: APP-15 · on a phone the sidebar becomes a Menu button opening the same entries',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Theo on Orders, on a phone-sized screen
      // WHEN: he opens Menu
      // THEN: Approvals is offered
      await expectPhoneMenu(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-114: APP-07 · beside its green theme, the template restyles every badge of the app in its design, and each status badge wears those classes',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the badge restyle in the scaffolded design
      // WHEN: Theo opens Orders
      // THEN: a status badge wears every class the design gives badges
      await expectBadgesRestyled(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-129: APP-15 · on a phone, ops open Order actions from the order and run an action from its page, while a finance lead is offered neither and the page is not hers',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: AP-1047 on the orders page, a phone 390 pixels wide
      // WHEN: Theo of ops opens the order and follows Order actions, then Mia of finance opens it
      // THEN: Theo's order offers Order actions and Delivery signature, its actions page shows Make invoice, Check stock,
      // Track shipment, Ask the carrier and Print labels, Make invoice there files the PDF, and Mia's order offers none
      // of them while its actions page answers her 404
      await expectOrderActionsOnAPhone(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-060: APP-09 · Jo of Fjord Hotel Group reads her company orders only on the portal, and an admin invites a contact for Dune Architects from Team, who accepts and reads Dune orders only',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Jo, a customer contact of Fjord Hotel Group, and Rosa on Team
      // WHEN: Jo lists orders and opens /portal and /orders; Rosa invites Inès for Dune Architects, who accepts
      // THEN: Jo reads her company's orders, 404 for another's and for /orders, with Sign out; Inès holds the customer role and reads Dune's orders only
      await expectCustomerPortal(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-061: APP-10 · the scaffold .env.example offers SOVRIUM_FRAME_ANCESTORS, the origins allowed to frame the app pages in another tool',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded with sovrium init
      // WHEN: its .env.example is read
      // THEN: it offers SOVRIUM_FRAME_ANCESTORS with an https origin
      await expectFramingOffered()
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-062: APP-11 · Deliveries frames the carrier live status page from the carrier site',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template's Deliveries page
      // WHEN: Theo opens it
      // THEN: an iframe titled Carrier status loads an https page
      await expectCarrierFrame(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-063: APP-12 · the team pages read in French under /fr/, the sidebar, the orders heading, columns, toolbar and statuses, an order row menu and its drawer with its action and its empty list',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the French the template declares
      // WHEN: Rosa opens /fr/, then /fr/orders, the row menu and the drawer of AP-1049
      // THEN: every sidebar entry, the orders heading and columns, Exporter en CSV, Nouvelle commande, a Payée status,
      // Faire la facture and Suivre l'envoi read in French, with no English left there
      await expectFrench(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-064: APP-16 · the scaffold .env.example offers BASE_URL, the public address of the app on its own domain',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded with sovrium init
      // WHEN: its .env.example is read
      // THEN: it offers BASE_URL with an https address
      await expectOwnDomainOffered()
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-APP-REGRESSION: the pages, the navigation and the branding the template ships',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(240_000)

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-049: a sidebar per role', async () => {
        await expectSidebarPerRole(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-050: the customer page layout', async () => {
        await expectCustomerPageLayout(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-051: the toolbar buttons', async () => {
        await expectToolbarButtons(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-052: the order drawer', async () => {
        await expectOrderDrawer(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-053: confirm, then a toast', async () => {
        await expectApprovalConfirmedAndToasted(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-054: the toolbar block reused', async () => {
        await expectToolbarReused(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-055: the green theme', async () => {
        await expectGreenTheme(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-056: the branded sign-in', async () => {
        await expectBrandedSignIn(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-057: addresses', async () => {
        await expectAddresses(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-058: the command palette', async () => {
        await expectCommandPalette(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-059: the phone menu', async () => {
        await expectPhoneMenu(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-129: on a phone, ops open Order actions from the order and run an action from its page, while a finance lead is offered neither and the page is not hers', async () => {
        await expectOrderActionsOnAPhone(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-061: framing in another tool', async () => {
        await expectFramingOffered()
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-064: its own domain', async () => {
        await expectOwnDomainOffered()
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-060: Jo of Fjord Hotel Group reads her company orders only on the portal, and an admin invites a contact for Dune Architects from Team, who accepts and reads Dune orders only', async () => {
        await expectCustomerPortal(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-062: Deliveries frames the carrier live status page from the carrier site', async () => {
        await expectCarrierFrame(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-063: the team pages read in French under /fr/, the sidebar, the orders heading, columns, toolbar and statuses, an order row menu and its drawer with its action and its empty list', async () => {
        await expectFrench(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-114: beside its green theme, the template restyles every badge of the app in its design, and each status badge wears those classes', async () => {
        await expectBadgesRestyled(page, app.url())
      })
    }
  )
})
