/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the generic record drawer's create mode: the drawer opened
 * with no record bound.
 *
 * User Story: US-PAGES-OVERLAYS-RECORD-DRAWER-CREATE
 * Source: src/domain/models/app/pages/components/action-client.ts → OpenDrawerActionSchema
 *
 * No key is added for it. A row, a card, an event or a related row always
 * opens a sheet ON the record clicked, and an address always names one; a page
 * `button` whose action is `{ action: openSheet, component }` carries none.
 * That trigger is what "New quote" is, and `?record=new` is its address.
 *
 * A refused create keeps the drawer open with what was typed and draws each
 * message under its field — the contract the grid's create dialog keeps
 * (`specs/admin/console/dashboard/async-state.spec.ts`,
 * ADMIN-DASHBOARD-ASYNC-STATE-001/-003): `aria-invalid` on the refused
 * control, the message as its accessible description, one designed alert for
 * a failure about no field, and never the response body.
 */

const ADMIN = {
  email: 'camille@atelier-nord.example',
  password: 'CamilleNord1!',
  name: 'Camille Martin',
}

/**
 * Quotes: a numbered reference the engine assigns, a client and an amount the
 * planner must give, a status that starts as a draft, a validity that starts
 * at thirty days, and the stamps the engine writes.
 */
const quotesApp = {
  name: 'atelier-nord-quotes',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'quotes',
      label: 'Quote',
      labelPlural: 'Quotes',
      fields: [
        { id: 1, name: 'reference', type: 'autonumber' as const, label: 'Reference' },
        {
          id: 2,
          name: 'client',
          type: 'single-line-text' as const,
          label: 'Client',
          required: true,
        },
        { id: 3, name: 'amount', type: 'integer' as const, label: 'Amount', required: true },
        {
          id: 4,
          name: 'status',
          type: 'single-select' as const,
          label: 'Status',
          options: ['Draft', 'Sent', 'Signed'],
          default: 'Draft',
        },
        {
          id: 5,
          name: 'valid_days',
          type: 'integer' as const,
          label: 'Valid for (days)',
          default: 30,
        },
        { id: 6, name: 'notes', type: 'long-text' as const, label: 'Notes' },
        { id: 7, name: 'created_at', type: 'created-at' as const, label: 'Created' },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
  pages: [
    {
      name: 'quotes',
      path: '/quotes',
      meta: { lang: 'en-GB', title: 'Quotes', description: 'Kitchen quotes' },
      components: [
        {
          type: 'button' as const,
          content: 'New quote',
          action: { action: 'openSheet' as const, component: 'quote-drawer' },
        },
        {
          type: 'table' as const,
          props: { 'aria-label': 'Quotes' },
          dataSource: { table: 'quotes' },
          columns: [
            { field: 'client', label: 'Client' },
            { field: 'amount', label: 'Amount' },
          ],
          onRowClick: { action: 'openSheet' as const, component: 'quote-drawer' },
        },
        { type: 'sheet' as const, id: 'quote-drawer', dataSource: { table: 'quotes' } },
      ],
    },
  ],
}

/**
 * Contacts: a table that declares no `label`, so the only name the engine
 * holds for it is `contacts` — a plural. The heading must not be built from
 * it ("New contacts"), and the singular is never guessed from the plural.
 */
const contactsApp = {
  name: 'atelier-nord-contacts',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' as const, label: 'Full name' },
        { id: 2, name: 'email', type: 'email' as const, label: 'Email' },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
  pages: [
    {
      name: 'contacts',
      path: '/contacts',
      meta: { lang: 'en-GB', title: 'Contacts', description: 'Workshop contacts' },
      components: [
        {
          type: 'button' as const,
          content: 'Add a contact',
          action: { action: 'openSheet' as const, component: 'contact-drawer' },
        },
        { type: 'sheet' as const, id: 'contact-drawer', dataSource: { table: 'contacts' } },
      ],
    },
  ],
}

/**
 * Site visits: each visit is booked for one client, chosen from the clients
 * table — a required single-valued relationship, drawn as a record picker —
 * beside a purpose typed as text.
 */
const visitsApp = {
  name: 'atelier-nord-visits',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'clients',
      label: 'Client',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, label: 'Name', required: true },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
    {
      id: 2,
      name: 'site_visits',
      label: 'Site visit',
      fields: [
        {
          id: 1,
          name: 'purpose',
          type: 'single-line-text' as const,
          label: 'Purpose',
          required: true,
        },
        {
          id: 2,
          name: 'client',
          type: 'relationship' as const,
          label: 'Client',
          relatedTable: 'clients',
          relationType: 'many-to-one' as const,
          displayField: 'name',
          required: true,
        },
        { id: 3, name: 'notes', type: 'long-text' as const, label: 'Notes' },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
  pages: [
    {
      name: 'visits',
      path: '/visits',
      meta: { lang: 'en-GB', title: 'Site visits', description: 'Kitchen site visits' },
      components: [
        {
          type: 'button' as const,
          content: 'New site visit',
          action: { action: 'openSheet' as const, component: 'visit-drawer' },
        },
        { type: 'sheet' as const, id: 'visit-drawer', dataSource: { table: 'site_visits' } },
      ],
    },
  ],
}

type Fixtures = {
  readonly page: Page
  readonly startServerWithSchema: (app: typeof quotesApp | typeof visitsApp) => Promise<unknown>
  readonly createAuthenticatedAdmin: (
    data: typeof ADMIN
  ) => Promise<{ readonly user: { readonly id: string } }>
}

/** Boot the quotes app as Camille, open the page, and press "New quote". */
async function openNewQuote({
  page,
  startServerWithSchema,
  createAuthenticatedAdmin,
}: Fixtures): Promise<Locator> {
  await startServerWithSchema(quotesApp)
  await createAuthenticatedAdmin(ADMIN)
  await page.goto('/quotes')
  await page.getByRole('button', { name: 'New quote' }).click()
  const drawer = page.getByRole('dialog', { name: /^New quote$/i })
  await expect(drawer).toBeVisible()
  return drawer
}

/**
 * Boot the site-visits app as Camille, with one client on file, open the page,
 * and press "New site visit".
 */
async function openNewVisit({
  page,
  startServerWithSchema,
  createAuthenticatedAdmin,
}: Fixtures): Promise<Locator> {
  await startServerWithSchema(visitsApp)
  await createAuthenticatedAdmin(ADMIN)
  const client = await page.request.post('/api/tables/clients/records', {
    data: { fields: { name: 'SCI Les Tilleuls' } },
  })
  expect(client.status()).toBe(201)
  await page.goto('/visits')
  await page.getByRole('button', { name: 'New site visit' }).click()
  const drawer = page.getByRole('dialog', { name: /^New site visit$/i })
  await expect(drawer).toBeVisible()
  return drawer
}

/** Answer the next create on the quotes table with `status` and `body`, at the browser. */
async function refuseNextCreate(page: Page, status: number, body: string): Promise<void> {
  await page.route('**/api/tables/quotes/records', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status, contentType: 'application/json', body })
      : route.continue()
  )
}

/**
 * A French sales team's deals: each one owned by a person, the owner
 * defaulting to whoever creates the deal. Two sheets create a deal — one
 * asking only for the title, one also showing the owner's picker.
 */
const dealsApp = {
  name: 'atelier-nord-deals',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'deals',
      label: 'Affaire',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, label: 'Titre', required: true },
        {
          id: 2,
          name: 'owner',
          type: 'user' as const,
          label: 'Responsable',
          default: '$currentUser',
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
  pages: [
    {
      name: 'board',
      path: '/board',
      meta: { lang: 'fr-FR', title: 'Affaires', description: 'Les affaires en cours' },
      components: [
        {
          type: 'button' as const,
          content: 'Nouvelle affaire',
          action: { action: 'openSheet' as const, component: 'new-deal' },
        },
        {
          type: 'button' as const,
          content: 'Attribuer une affaire',
          action: { action: 'openSheet' as const, component: 'new-owned-deal' },
        },
        {
          type: 'sheet' as const,
          id: 'new-deal',
          title: 'Nouvelle affaire',
          dataSource: { table: 'deals' },
          recordFields: [{ name: 'title', type: 'single-line-text' as const }],
        },
        {
          type: 'sheet' as const,
          id: 'new-owned-deal',
          title: 'Affaire attribuée',
          dataSource: { table: 'deals' },
          recordFields: [
            { name: 'title', type: 'single-line-text' as const },
            { name: 'owner', type: 'user' as const },
          ],
        },
      ],
    },
  ],
}

const CAMILLE_FR = {
  email: 'camille@atelier-nord.example',
  password: 'CamilleNord1!',
  name: 'Camille Martin',
}

/**
 * Boot the deals app as Camille, open the board, press `button`, and return
 * the sheet it opened and Camille's account id.
 */
async function openDealSheet(
  {
    page,
    startServerWithSchema,
    createAuthenticatedAdmin,
  }: {
    readonly page: Page
    readonly startServerWithSchema: (app: typeof dealsApp) => Promise<unknown>
    readonly createAuthenticatedAdmin: (
      data: typeof CAMILLE_FR
    ) => Promise<{ readonly user: { readonly id: string } }>
  },
  button: string,
  heading: string
): Promise<{ readonly drawer: Locator; readonly userId: string }> {
  await startServerWithSchema(dealsApp)
  const { user } = await createAuthenticatedAdmin(CAMILLE_FR)
  await page.goto('/board')
  await page.getByRole('button', { name: button }).click()
  const drawer = page.getByRole('dialog', { name: heading })
  await expect(drawer).toBeVisible()
  return { drawer, userId: user.id }
}

/** Save the sheet and return the create's request body and the stored owner. */
async function saveDeal(
  page: Page,
  drawer: Locator
): Promise<{ readonly sent: string; readonly status: number; readonly owner: unknown }> {
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/tables/deals/records'
    ),
    drawer.getByRole('button', { name: 'Enregistrer' }).click(),
  ])
  const sent = response.request().postData() ?? ''
  if (response.status() !== 201) return { sent, status: response.status(), owner: undefined }
  const id = ((await response.json()) as { id?: string | number }).id
  const read = await page.request.get(`/api/tables/deals/records/${String(id)}`)
  const owner = ((await read.json()) as { fields: { owner?: unknown } }).fields.owner
  return { sent, status: response.status(), owner }
}

/**
 * A dog-walking service's subscriptions: each starts on the entry offer, whose
 * name happens to begin with a dollar sign. Only a token the server resolves
 * (`$currentUser`) is left out of a control; any other text starting with `$`
 * is a plain default like any other.
 */
const subscriptionsApp = {
  name: 'paws-subscriptions',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'subscriptions',
      label: 'Subscription',
      fields: [
        {
          id: 1,
          name: 'customer',
          type: 'single-line-text' as const,
          label: 'Customer',
          required: true,
        },
        {
          id: 2,
          name: 'plan',
          type: 'single-line-text' as const,
          label: 'Plan',
          default: '$5 plan',
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
  pages: [
    {
      name: 'subscriptions',
      path: '/subscriptions',
      meta: { lang: 'en-GB', title: 'Subscriptions', description: 'Walk subscriptions' },
      components: [
        {
          type: 'button' as const,
          content: 'New subscription',
          action: { action: 'openSheet' as const, component: 'subscription-drawer' },
        },
        {
          type: 'sheet' as const,
          id: 'subscription-drawer',
          dataSource: { table: 'subscriptions' },
        },
      ],
    },
  ],
}

/** A guestbook whose entries are stamped when they are written, by `now` and by `$now`. */
const guestbookApp = {
  name: 'guestbook',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'entries',
      fields: [
        {
          id: 1,
          name: 'author',
          type: 'single-line-text' as const,
          label: 'Author',
          required: true,
        },
        {
          id: 2,
          name: 'signed_at',
          type: 'datetime' as const,
          label: 'Signed at',
          default: 'now',
        },
        {
          id: 3,
          name: 'checked_at',
          type: 'datetime' as const,
          label: 'Checked at',
          default: '$now',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'entries',
      path: '/entries',
      meta: { lang: 'en-GB', title: 'Guestbook', description: 'The guestbook' },
      components: [{ type: 'sheet' as const, id: 'entry', dataSource: { table: 'entries' } }],
    },
  ],
} as const

/** CREATE-015: a new entry's stamps are not prefilled with a word, and are stored as instants. */
async function expectSheetStampsNowWhenWritten(
  page: Page,
  executeQuery: ExecuteQueryFn
): Promise<void> {
  // WHEN: she opens a new entry
  await page.goto('/entries?record=new')
  const drawer = page.getByRole('dialog', { name: /^New record$/ })
  await expect(drawer).toBeVisible()

  // THEN: neither stamp is prefilled with the word now or $now
  await expect(drawer.getByText('now', { exact: true })).toHaveCount(0)
  await expect(drawer.locator('input[value="now"]')).toHaveCount(0)
  await expect(drawer.getByText('$now', { exact: true })).toHaveCount(0)
  await expect(drawer.locator('input[value="$now"]')).toHaveCount(0)

  // WHEN: she writes her name and saves
  const before = Date.now()
  await drawer.getByRole('textbox', { name: /^Author/ }).fill('Ines Garnier')
  await drawer.getByRole('button', { name: 'Save', exact: true }).click()

  // THEN: the entry is stored with a real instant, read back as one
  await expect
    .poll(async () => (await executeQuery('SELECT signed_at FROM entries')).rows.length)
    .toBe(1)
  const [row] = (await executeQuery('SELECT signed_at, checked_at FROM entries')).rows as {
    readonly signed_at: unknown
    readonly checked_at: unknown
  }[]
  for (const stored of [String(row?.signed_at), String(row?.checked_at)]) {
    expect(stored).not.toContain('now')
    const stamped = Date.parse(stored)
    expect(Number.isNaN(stamped)).toBe(false)
    expect(stamped).toBeGreaterThanOrEqual(before - 60_000)
  }
}

test.describe('US-PAGES-OVERLAYS-RECORD-DRAWER-CREATE: the generic record drawer creates a record when opened with none', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-CREATE-001: a button opening the drawer with no record shows every writable field empty or at its default, marks the required ones, and names the address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes page, with its "New quote" button
      // WHEN: Camille presses it
      const drawer = await openNewQuote({ page, startServerWithSchema, createAuthenticatedAdmin })

      // THEN: the drawer is headed "New quote" and its address names the new record
      await expect(drawer.getByRole('heading', { name: /^New quote$/i })).toBeVisible()
      await expect(page).toHaveURL(/[?&]record=new(&|$)/)

      // AND: each writable field is empty, or holds the default its field declares
      await expect(drawer.getByRole('textbox', { name: /^Client/ })).toHaveValue('')
      await expect(drawer.getByRole('spinbutton', { name: /^Amount/ })).toHaveValue('')
      await expect(drawer.getByRole('combobox', { name: 'Status' })).toHaveText(/Draft/)
      await expect(drawer.getByRole('spinbutton', { name: 'Valid for (days)' })).toHaveValue('30')
      await expect(drawer.getByRole('textbox', { name: 'Notes' })).toHaveValue('')

      // AND: the fields the engine fills in have no control
      await expect(drawer.locator('[name="reference"], [name="created_at"]')).toHaveCount(0)

      // AND: the required fields are required to assistive technology and
      // marked with an asterisk, which a line under the heading explains
      await expect(drawer.getByRole('textbox', { name: /^Client/ })).toHaveAttribute('required', '')
      await expect(drawer.getByRole('spinbutton', { name: /^Amount/ })).toHaveAttribute(
        'required',
        ''
      )
      await expect(drawer.locator('label').filter({ hasText: 'Client' })).toContainText('*')
      await expect(drawer.locator('label').filter({ hasText: 'Notes' })).not.toContainText('*')
      await expect(drawer.getByText('Fields marked * are required')).toBeVisible()

      // AND: there is no record yet, so nothing record-level is offered
      await expect(drawer.getByRole('tab', { name: 'Activity' })).toHaveCount(0)
      await expect(drawer.getByRole('button', { name: 'More actions' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CREATE-002: Save creates the record, closes the drawer, and the new row appears in the grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an empty "New quote" drawer
      const drawer = await openNewQuote({ page, startServerWithSchema, createAuthenticatedAdmin })

      // WHEN: Camille fills the client and the amount, leaves the defaults, and saves
      await drawer.getByRole('textbox', { name: /^Client/ }).fill('SCI Les Tilleuls')
      await drawer.getByRole('spinbutton', { name: /^Amount/ }).fill('8950')
      const created = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          response.url().endsWith('/api/tables/quotes/records')
      )
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: the record is created with what she typed and the declared defaults
      const response = await created
      expect(response.status()).toBe(201)
      const id = String(((await response.json()) as { id: string | number }).id)
      const stored = await page.request.get(`/api/tables/quotes/records/${id}`)
      expect(((await stored.json()) as { fields: Record<string, unknown> }).fields).toMatchObject({
        client: 'SCI Les Tilleuls',
        amount: 8950,
        status: 'Draft',
        valid_days: 30,
      })

      // AND: the drawer closes, the address no longer names a new record, and
      // the grid lists the quote
      await expect(drawer).toBeHidden()
      await expect(page).not.toHaveURL(/[?&]record=new/)
      await expect(
        page.getByRole('grid', { name: 'Quotes' }).getByRole('row', { name: /SCI Les Tilleuls/ })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CREATE-003: a create refused with field errors keeps the drawer open with what was typed and draws each message under its field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a "New quote" drawer with the client, the amount and a note typed
      const drawer = await openNewQuote({ page, startServerWithSchema, createAuthenticatedAdmin })
      await drawer.getByRole('textbox', { name: /^Client/ }).fill('Hôtel du Hérisson Poli')
      await drawer.getByRole('spinbutton', { name: /^Amount/ }).fill('-21600')
      await drawer.getByRole('textbox', { name: 'Notes' }).fill('Two kitchens, one quote.')

      // AND: the server refuses the create in the validation shape it sends
      await refuseNextCreate(
        page,
        400,
        JSON.stringify({
          success: false,
          code: 'VALIDATION_ERROR',
          message: 'Invalid record',
          errors: [{ field: 'amount', message: 'Enter an amount of zero or more.' }],
        })
      )

      // WHEN: Camille saves
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: the drawer is still open, with what she typed
      await expect(drawer).toBeVisible()
      await expect(drawer.getByRole('textbox', { name: /^Client/ })).toHaveValue(
        'Hôtel du Hérisson Poli'
      )
      await expect(drawer.getByRole('textbox', { name: 'Notes' })).toHaveValue(
        'Two kitchens, one quote.'
      )

      // AND: the refused field is marked invalid and described by the message
      const amount = drawer.getByRole('spinbutton', { name: /^Amount/ })
      await expect(amount).toHaveAttribute('aria-invalid', 'true')
      await expect(amount).toHaveAccessibleDescription('Enter an amount of zero or more.')

      // AND: a field that was not refused is not marked
      await expect(drawer.getByRole('textbox', { name: /^Client/ })).not.toHaveAttribute(
        'aria-invalid',
        'true'
      )
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CREATE-004: a create that fails for a reason about no field keeps the drawer open and shows one alert, never the body',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a filled "New quote" drawer, and a server that fails the create
      // with a body naming its internals
      const drawer = await openNewQuote({ page, startServerWithSchema, createAuthenticatedAdmin })
      await drawer.getByRole('textbox', { name: /^Client/ }).fill('Boulangerie Exemple')
      await drawer.getByRole('spinbutton', { name: /^Amount/ }).fill('9870')
      await refuseNextCreate(page, 500, '{"error":"Injected 500: connection pool exhausted"}')

      // WHEN: Camille saves
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: one designed alert says the save failed, the drawer keeps what
      // she typed, and the body never reaches the screen
      await expect(drawer.getByRole('alert')).toHaveText('Couldn’t save the record. Try again.')
      await expect(drawer.getByRole('textbox', { name: /^Client/ })).toHaveValue(
        'Boulangerie Exemple'
      )
      await expect(page.getByText(/connection pool exhausted|Injected 500/)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CREATE-005: a required field left empty is refused before anything is sent',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a "New quote" drawer with the client typed and the amount left empty
      const drawer = await openNewQuote({ page, startServerWithSchema, createAuthenticatedAdmin })
      await drawer.getByRole('textbox', { name: /^Client/ }).fill('Cabinet Arnaud')
      const posts: string[] = []
      page.on('request', (request) => {
        if (request.method() === 'POST' && request.url().includes('/api/tables/quotes/records')) {
          posts.push(request.url())
        }
      })

      // WHEN: Camille saves
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: the drawer stays open, the amount is marked and says why, and no
      // create was sent
      const amount = drawer.getByRole('spinbutton', { name: /^Amount/ })
      await expect(amount).toHaveAttribute('aria-invalid', 'true')
      await expect(amount).toHaveAccessibleDescription('Amount is required')
      await expect(drawer).toBeVisible()
      expect(posts).toEqual([])
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CREATE-006: the address of a new record opens the drawer ready to create one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes app, signed in as Camille
      await startServerWithSchema(quotesApp)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: she follows a link to the new-quote address
      await page.goto('/quotes?record=new')

      // THEN: the drawer is open in create mode, holding the declared defaults
      const drawer = page.getByRole('dialog', { name: /^New quote$/i })
      await expect(drawer).toBeVisible()
      await expect(drawer.getByRole('combobox', { name: 'Status' })).toHaveText(/Draft/)
      await expect(drawer.getByRole('textbox', { name: /^Client/ })).toHaveValue('')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CREATE-010: over a table that declares no label, the create drawer is headed New record, never with the table name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a contacts table declaring no label, and a button opening its
      // drawer with no record
      await startServerWithSchema(contactsApp)
      await createAuthenticatedAdmin(ADMIN)
      await page.goto('/contacts')

      // WHEN: Camille presses "Add a contact"
      await page.getByRole('button', { name: 'Add a contact' }).click()

      // THEN: the drawer is named and headed "New record"
      const drawer = page.getByRole('dialog', { name: /^New record$/ })
      await expect(drawer).toBeVisible()
      await expect(drawer.getByRole('heading', { name: /^New record$/ })).toBeVisible()
      await expect(drawer.getByRole('textbox', { name: /^Full name/ })).toHaveValue('')

      // AND: the table's raw, plural name never heads it
      await expect(page.getByText(/New contacts?\b/i)).toHaveCount(0)

      // WHEN: she follows the new-record address instead
      await page.goto('/contacts?record=new')

      // THEN: the same heading
      await expect(page.getByRole('dialog', { name: /^New record$/ })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CREATE-007: a required relationship left blank is refused before anything is sent, on its own picker',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a "New site visit" drawer with the purpose typed and no client chosen
      const drawer = await openNewVisit({ page, startServerWithSchema, createAuthenticatedAdmin })
      await drawer.getByRole('textbox', { name: /^Purpose/ }).fill('Measure the kitchen')
      const posts: string[] = []
      page.on('request', (request) => {
        if (
          request.method() === 'POST' &&
          request.url().includes('/api/tables/site_visits/records')
        ) {
          posts.push(request.url())
        }
      })

      // WHEN: Camille saves
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: the drawer stays open in create mode, with what she typed
      await expect(drawer).toBeVisible()
      await expect(page).toHaveURL(/[?&]record=new(&|$)/)
      await expect(drawer.getByRole('textbox', { name: /^Purpose/ })).toHaveValue(
        'Measure the kitchen'
      )

      // AND: the client picker is marked invalid and says why, as a text field would
      const client = drawer.getByRole('combobox', { name: /^Client/ })
      await expect(client).toHaveAttribute('aria-invalid', 'true')
      await expect(client).toHaveAccessibleDescription('Client is required')

      // AND: the field that was filled is not marked, and no create was sent
      await expect(drawer.getByRole('textbox', { name: /^Purpose/ })).not.toHaveAttribute(
        'aria-invalid',
        'true'
      )
      expect(posts).toEqual([])
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CREATE-008: a create refused with an error naming a relationship draws the message on its picker',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a "New site visit" drawer with the purpose typed and a client chosen
      const drawer = await openNewVisit({ page, startServerWithSchema, createAuthenticatedAdmin })
      await drawer.getByRole('textbox', { name: /^Purpose/ }).fill('Fit the worktop')
      const client = drawer.getByRole('combobox', { name: /^Client/ })
      await client.click()
      await client.fill('Tilleuls')
      await page.getByRole('option', { name: 'SCI Les Tilleuls' }).click()

      // AND: the server refuses the create, naming the client
      await page.route('**/api/tables/site_visits/records', (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({
              status: 400,
              contentType: 'application/json',
              body: JSON.stringify({
                success: false,
                code: 'VALIDATION_ERROR',
                message: 'Invalid record',
                errors: [{ field: 'client', message: 'This client is archived. Choose another.' }],
              }),
            })
          : route.continue()
      )

      // WHEN: Camille saves
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: the drawer is still open, with what she typed
      await expect(drawer).toBeVisible()
      await expect(drawer.getByRole('textbox', { name: /^Purpose/ })).toHaveValue('Fit the worktop')

      // AND: the client picker carries the refusal
      await expect(client).toHaveAttribute('aria-invalid', 'true')
      await expect(client).toHaveAccessibleDescription('This client is archived. Choose another.')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CREATE-REGRESSION: a planner creates a quote from "New quote", after the server first refuses its amount',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      let drawer: Locator = page.getByRole('dialog', { name: /^New quote$/i })

      await test.step('APP-PAGES-RECORD-DRAWER-CREATE-001: the drawer opens empty, with defaults and required marks', async () => {
        drawer = await openNewQuote({ page, startServerWithSchema, createAuthenticatedAdmin })
        await expect(page).toHaveURL(/[?&]record=new(&|$)/)
        await expect(drawer.getByRole('combobox', { name: 'Status' })).toHaveText(/Draft/)
        await expect(drawer.getByText('Fields marked * are required')).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CREATE-005: an empty required field is refused before sending', async () => {
        await drawer.getByRole('textbox', { name: /^Client/ }).fill('SCI Les Tilleuls')
        await drawer.getByRole('button', { name: 'Save' }).click()
        await expect(drawer.getByRole('spinbutton', { name: /^Amount/ })).toHaveAttribute(
          'aria-invalid',
          'true'
        )
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CREATE-003: a refused field keeps the drawer open and is marked', async () => {
        await drawer.getByRole('spinbutton', { name: /^Amount/ }).fill('-8950')
        await refuseNextCreate(
          page,
          400,
          JSON.stringify({
            success: false,
            code: 'VALIDATION_ERROR',
            message: 'Invalid record',
            errors: [{ field: 'amount', message: 'Enter an amount of zero or more.' }],
          })
        )
        await drawer.getByRole('button', { name: 'Save' }).click()
        await expect(
          drawer.getByRole('spinbutton', { name: /^Amount/ })
        ).toHaveAccessibleDescription('Enter an amount of zero or more.')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CREATE-004: a failure about no field shows one alert', async () => {
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await refuseNextCreate(page, 500, '{"error":"Injected 500: connection pool exhausted"}')
        await drawer.getByRole('button', { name: 'Save' }).click()
        await expect(drawer.getByRole('alert')).toHaveText('Couldn’t save the record. Try again.')
        await expect(page.getByText(/connection pool exhausted/)).toHaveCount(0)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CREATE-002: Save creates the quote and the grid lists it', async () => {
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await drawer.getByRole('spinbutton', { name: /^Amount/ }).fill('8950')
        await drawer.getByRole('button', { name: 'Save' }).click()
        await expect(drawer).toBeHidden()
        await expect(
          page.getByRole('grid', { name: 'Quotes' }).getByRole('row', { name: /SCI Les Tilleuls/ })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CREATE-006: the new-record address opens create mode', async () => {
        await page.goto('/quotes?record=new')
        await expect(page.getByRole('dialog', { name: /^New quote$/i })).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CREATE-010: a table with no label heads its create drawer New record', async () => {
        await startServerWithSchema(contactsApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        await page.goto('/contacts')
        await page.getByRole('button', { name: 'Add a contact' }).click()
        const contactDrawer = page.getByRole('dialog', { name: /^New record$/ })
        await expect(contactDrawer.getByRole('heading', { name: /^New record$/ })).toBeVisible()
        await expect(page.getByText(/New contacts?\b/i)).toHaveCount(0)
      })

      let visit: Locator = page.getByRole('dialog', { name: /^New site visit$/i })

      await test.step('APP-PAGES-RECORD-DRAWER-CREATE-007: a blank required relationship is refused on its own picker', async () => {
        await startServerWithSchema(visitsApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const client = await page.request.post('/api/tables/clients/records', {
          data: { fields: { name: 'SCI Les Tilleuls' } },
        })
        expect(client.status()).toBe(201)
        await page.goto('/visits')
        await page.getByRole('button', { name: 'New site visit' }).click()
        visit = page.getByRole('dialog', { name: /^New site visit$/i })
        await visit.getByRole('textbox', { name: /^Purpose/ }).fill('Fit the worktop')
        await visit.getByRole('button', { name: 'Save' }).click()
        const picker = visit.getByRole('combobox', { name: /^Client/ })
        await expect(picker).toHaveAttribute('aria-invalid', 'true')
        await expect(picker).toHaveAccessibleDescription('Client is required')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CREATE-008: a server error naming the relationship is drawn on its picker', async () => {
        const picker = visit.getByRole('combobox', { name: /^Client/ })
        await picker.click()
        await picker.fill('Tilleuls')
        await page.getByRole('option', { name: 'SCI Les Tilleuls' }).click()
        await page.route('**/api/tables/site_visits/records', (route) =>
          route.request().method() === 'POST'
            ? route.fulfill({
                status: 400,
                contentType: 'application/json',
                body: JSON.stringify({
                  success: false,
                  code: 'VALIDATION_ERROR',
                  message: 'Invalid record',
                  errors: [
                    { field: 'client', message: 'This client is archived. Choose another.' },
                  ],
                }),
              })
            : route.continue()
        )
        await visit.getByRole('button', { name: 'Save' }).click()
        await expect(visit).toBeVisible()
        await expect(picker).toHaveAccessibleDescription('This client is archived. Choose another.')
      })

      {
        // ── Story: a French sheet leaves defaults to the server (-011 .. -013)
        let userId = ''
        const openSheet = async (button: string, heading: string): Promise<Locator> => {
          await page.goto('/board')
          await page.getByRole('button', { name: button }).click()
          const sheet = page.getByRole('dialog', { name: heading })
          await expect(sheet).toBeVisible()
          return sheet
        }

        await test.step('APP-PAGES-RECORD-DRAWER-CREATE-011: an untouched default is left to the server', async () => {
          await startServerWithSchema(dealsApp, { freshDatabase: true })
          userId = (await createAuthenticatedAdmin(CAMILLE_FR)).user.id
          const sheet = await openSheet('Nouvelle affaire', 'Nouvelle affaire')
          await sheet.getByRole('textbox', { name: /^Titre/ }).fill('Cuisine Dupont')
          const { sent, status, owner } = await saveDeal(page, sheet)
          expect(sent).not.toContain('"owner"')
          expect(status, sent).toBe(201)
          expect(JSON.stringify(owner)).toContain(userId)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-CREATE-012: a $currentUser default never shows its token', async () => {
          const sheet = await openSheet('Attribuer une affaire', 'Affaire attribuée')
          await expect(sheet.getByRole('button', { name: /^Responsable, / })).toBeVisible()
          await expect(sheet).not.toContainText('$currentUser')
          await sheet.getByRole('textbox', { name: /^Titre/ }).fill('Cuisine Martin')
          const { sent, status, owner } = await saveDeal(page, sheet)
          expect(sent).not.toContain('$currentUser')
          expect(status, sent).toBe(201)
          expect(JSON.stringify(owner)).toContain(userId)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-CREATE-013: a failed create is said in the page language', async () => {
          const sheet = await openSheet('Nouvelle affaire', 'Nouvelle affaire')
          await sheet.getByRole('textbox', { name: /^Titre/ }).fill('Cuisine Dupont')
          await page.route('**/api/tables/deals/records', (route) =>
            route.request().method() === 'POST'
              ? route.fulfill({
                  status: 500,
                  contentType: 'application/json',
                  body: '{"error":"Injected 500"}',
                })
              : route.continue()
          )
          await sheet.getByRole('button', { name: 'Enregistrer' }).click()
          await expect(page.getByText('Impossible d’enregistrer. Réessayez.')).toBeVisible()
          await expect(sheet.getByRole('textbox', { name: /^Titre/ })).toHaveValue('Cuisine Dupont')
        })

        await test.step('APP-PAGES-RECORD-DRAWER-CREATE-016: a create whose connection is lost is said in the page language, keeps what was typed, and creates once when saved again', async () => {
          await page.unrouteAll({ behavior: 'ignoreErrors' })
          const sheet = await openSheet('Nouvelle affaire', 'Nouvelle affaire')
          const title = sheet.getByRole('textbox', { name: /^Titre/ })
          await title.fill('Cuisine Bernard')
          await page.context().setOffline(true)
          await sheet.getByRole('button', { name: 'Enregistrer' }).click()
          await expect(sheet.getByRole('alert')).toHaveText(
            "Votre modification n'a pas été enregistrée : la connexion a été perdue."
          )
          await expect(title).toHaveValue('Cuisine Bernard')
          await page.context().setOffline(false)
          const { status } = await saveDeal(page, sheet)
          expect(status).toBe(201)
          await expect(sheet).toBeHidden()
          const { rows } = await executeQuery(
            "SELECT title FROM deals WHERE title = 'Cuisine Bernard'"
          )
          expect(rows).toEqual([{ title: 'Cuisine Bernard' }])
        })
      }

      await test.step('APP-PAGES-RECORD-DRAWER-CREATE-014: a text default starting with a dollar sign is pre-filled and stored as written', async () => {
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await startServerWithSchema(subscriptionsApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        await page.goto('/subscriptions')
        await page.getByRole('button', { name: 'New subscription' }).click()
        const sheet = page.getByRole('dialog', { name: /^New subscription$/i })
        await expect(sheet.getByRole('textbox', { name: /^Plan/ })).toHaveValue('$5 plan')
        await sheet.getByRole('textbox', { name: /^Customer/ }).fill('Margaux Petit')
        const [response] = await Promise.all([
          page.waitForResponse(
            (r) =>
              r.request().method() === 'POST' &&
              new URL(r.url()).pathname === '/api/tables/subscriptions/records'
          ),
          sheet.getByRole('button', { name: 'Save' }).click(),
        ])
        expect(response.status(), response.request().postData() ?? '').toBe(201)
        const id = ((await response.json()) as { id?: string | number }).id
        const read = await page.request.get(`/api/tables/subscriptions/records/${String(id)}`)
        const fields = ((await read.json()) as { fields: Record<string, unknown> }).fields
        expect(fields['plan']).toBe('$5 plan')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CREATE-015: a sheet over a datetime defaulting to now leaves it empty and the record is stamped when written', async () => {
        await startServerWithSchema(guestbookApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        await expectSheetStampsNowWhenWritten(page, executeQuery)
      })
    }
  )

  // A GUARD: the sheet that leaves the owner out of its fields sends none, as -012 leaves any
  // untouched default out of the create.
  test(
    'APP-PAGES-RECORD-DRAWER-CREATE-011: a defaulted field the reader did not touch is left out of the create, so the server resolves its default',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a "Nouvelle affaire" sheet asking only for the title, over deals
      // whose owner defaults to whoever creates them
      const { drawer, userId } = await openDealSheet(
        { page, startServerWithSchema, createAuthenticatedAdmin },
        'Nouvelle affaire',
        'Nouvelle affaire'
      )

      // WHEN: Camille types a title and saves
      await drawer.getByRole('textbox', { name: /^Titre/ }).fill('Cuisine Dupont')
      const { sent, status, owner } = await saveDeal(page, drawer)

      // THEN: the create carries no token and no owner the reader never chose
      expect(sent).not.toContain('$currentUser')
      expect(sent).not.toContain('"owner"')

      // AND: it is accepted, and the server made Camille the owner
      expect(status, sent).toBe(201)
      expect(JSON.stringify(owner)).toContain(userId)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CREATE-012: a user picker over a field defaulting to $currentUser never shows the token, and saved untouched makes the reader the owner',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the sheet that also shows the owner's picker
      const { drawer, userId } = await openDealSheet(
        { page, startServerWithSchema, createAuthenticatedAdmin },
        'Attribuer une affaire',
        'Affaire attribuée'
      )

      // THEN (control): the picker is drawn, a button named by its field, then
      // the person it holds (DEC-1771)
      const picker = drawer.getByRole('button', { name: /^Responsable, / })
      await expect(picker).toBeVisible()

      // THEN: no `$` token is shown anywhere in the sheet, nor held by a control
      await expect(drawer).not.toContainText('$currentUser')
      const values = await drawer
        .locator('input, textarea')
        .evaluateAll((nodes) => nodes.map((node) => (node as HTMLInputElement).value))
      expect(values.filter((value) => value.includes('$'))).toEqual([])

      // WHEN: Camille types a title, leaves the owner as it is, and saves
      await drawer.getByRole('textbox', { name: /^Titre/ }).fill('Cuisine Martin')
      const { sent, status, owner } = await saveDeal(page, drawer)

      // THEN: nothing sent names the token, the create is accepted, and she owns the deal
      expect(sent).not.toContain('$currentUser')
      expect(status, sent).toBe(201)
      expect(JSON.stringify(owner)).toContain(userId)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CREATE-013: on a French page a create that fails says so in French',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the "Nouvelle affaire" sheet on a fr-FR page, and a server that
      // fails the create for a reason about no field
      const { drawer } = await openDealSheet(
        { page, startServerWithSchema, createAuthenticatedAdmin },
        'Nouvelle affaire',
        'Nouvelle affaire'
      )
      await drawer.getByRole('textbox', { name: /^Titre/ }).fill('Cuisine Dupont')
      await page.route('**/api/tables/deals/records', (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({
              status: 500,
              contentType: 'application/json',
              body: '{"error":"Injected 500"}',
            })
          : route.continue()
      )

      // WHEN: Camille saves
      await drawer.getByRole('button', { name: 'Enregistrer' }).click()

      // THEN: the failure is said in the page language
      await expect(page.getByText('Impossible d’enregistrer. Réessayez.')).toBeVisible()

      // AND: not in English, and the sheet keeps what she typed
      await expect(page.getByText('Couldn’t save the record. Try again.')).toHaveCount(0)
      await expect(drawer.getByRole('textbox', { name: /^Titre/ })).toHaveValue('Cuisine Dupont')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CREATE-016: a new record whose connection is lost keeps the drawer open with what was typed, says in the page language that it was not saved, and is created once when saved again',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the "Nouvelle affaire" sheet on a fr-FR page, its title typed
      const { drawer } = await openDealSheet(
        { page, startServerWithSchema, createAuthenticatedAdmin },
        'Nouvelle affaire',
        'Nouvelle affaire'
      )
      const title = drawer.getByRole('textbox', { name: /^Titre/ })
      await title.fill('Cuisine Dupont')

      // WHEN: the connection is lost, and Camille saves
      await page.context().setOffline(true)
      await drawer.getByRole('button', { name: 'Enregistrer' }).click()

      // THEN: the sheet says so in French, and keeps what she typed
      await expect(drawer.getByRole('alert')).toHaveText(
        "Votre modification n'a pas été enregistrée : la connexion a été perdue."
      )
      await expect(title).toHaveValue('Cuisine Dupont')

      // WHEN: the connection is back, and she saves again
      await page.context().setOffline(false)
      const { status } = await saveDeal(page, drawer)

      // THEN: the deal is created, once, and the sheet closes
      expect(status).toBe(201)
      await expect(drawer).toBeHidden()
      const { rows } = await executeQuery('SELECT title FROM deals')
      expect(rows).toEqual([{ title: 'Cuisine Dupont' }])
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CREATE-014: a text default that merely starts with a dollar sign is pre-filled, and saved untouched it is stored as written',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: subscriptions whose plan defaults to the text "$5 plan" — not a
      // token the server resolves, only a name that begins with a dollar sign
      await startServerWithSchema(subscriptionsApp)
      await createAuthenticatedAdmin(ADMIN)
      await page.goto('/subscriptions')

      // WHEN: Camille opens the create sheet
      await page.getByRole('button', { name: 'New subscription' }).click()
      const drawer = page.getByRole('dialog', { name: /^New subscription$/i })
      await expect(drawer).toBeVisible()

      // THEN: the plan control holds the default as written, as any text default is
      await expect(drawer.getByRole('textbox', { name: /^Plan/ })).toHaveValue('$5 plan')

      // WHEN: she names the customer, leaves the plan untouched, and saves
      await drawer.getByRole('textbox', { name: /^Customer/ }).fill('Margaux Petit')
      const [response] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.request().method() === 'POST' &&
            new URL(r.url()).pathname === '/api/tables/subscriptions/records'
        ),
        drawer.getByRole('button', { name: 'Save' }).click(),
      ])

      // THEN: the create is accepted, and the stored record carries the default text
      expect(response.status(), response.request().postData() ?? '').toBe(201)
      const id = ((await response.json()) as { id?: string | number }).id
      const read = await page.request.get(`/api/tables/subscriptions/records/${String(id)}`)
      const fields = ((await read.json()) as { fields: Record<string, unknown> }).fields
      expect(fields['customer']).toBe('Margaux Petit')
      expect(fields['plan']).toBe('$5 plan')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CREATE-015: a sheet that creates a record over a datetime defaulting to now, written now or $now, leaves the field empty, and the record is stamped with the moment it was written',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a guestbook whose entries are stamped when they are written
      await startServerWithSchema(guestbookApp)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: she opens a new entry and saves her name
      // THEN: no stamp is prefilled with a word, and both are stored as real instants
      await expectSheetStampsNowWhenWritten(page, executeQuery)
    }
  )
})
