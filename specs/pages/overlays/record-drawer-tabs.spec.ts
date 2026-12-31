/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { holdRequests } from '@/specs/fixtures/in-flight'
import type { APIRequestContext, Locator, Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the generic record drawer's tabs: Details, Activity, Comments
 * and Access, each addressable with `&tab=`.
 *
 * User Story: US-PAGES-OVERLAYS-RECORD-DRAWER-TABS
 * Source: src/domain/models/app/pages/components/component-types/overlays/drawer.ts → dataSource
 *
 * Every tab reads an endpoint of its own — the record's history (`GET
 * /api/tables/:tableId/records/:recordId/history`), its comment thread, and the grants that name it
 * (`GET /api/tables/user_access/records?table_slug=&record_id=`) — and a tab appears only where its
 * endpoint answers its reader: Activity for a signed-in reader, Comments on a table that declares
 * `comments`, Access on a table listed in `auth.scopeTables`, for an admin. A tab whose read would
 * be refused is not drawn, so opening a drawer never fires a refused request.
 *
 * The Access tab speaks the words of the console's own Access view
 * (`specs/admin/dashboard/data-users-access.spec.ts`): a "Who has access" region, read-only, that
 * says grants change through the API, the seed and automations.
 */

const ADMIN = {
  email: 'camille@atelier-nord.example',
  password: 'CamilleNord1!',
  name: 'Camille Martin',
}
const CLIENT_NADIA = {
  email: 'nadia.benali@quaysidegroup.example',
  password: 'NadiaClient123!',
  name: 'Nadia Benali',
}
const CLIENT_TOMAS = {
  email: 'tomas.ferreira@quaysidegroup.example',
  password: 'TomasClient123!',
  name: 'Tomás Ferreira',
}

/**
 * Quotes that carry a comment thread, suppliers that anyone may read and that
 * carry none, and client projects whose reads are decided by grants.
 */
const workshopApp = {
  name: 'atelier-nord-workshop',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'client' }],
    scopeTables: ['projects'],
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      label: 'Quote',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, label: 'Reference' },
        { id: 2, name: 'contact', type: 'single-line-text' as const, label: 'Contact' },
        {
          id: 3,
          name: 'status',
          type: 'single-select' as const,
          label: 'Status',
          options: ['Draft', 'Sent', 'Signed'],
        },
      ],
      comments: { threading: true },
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
        comment: 'authenticated' as const,
      },
    },
    {
      id: 2,
      name: 'suppliers',
      label: 'Supplier',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, label: 'Name' },
        { id: 2, name: 'city', type: 'single-line-text' as const, label: 'City' },
      ],
      permissions: { read: 'all' as const },
    },
    {
      id: 3,
      name: 'projects',
      label: 'Project',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, label: 'Name' },
        { id: 2, name: 'stage', type: 'single-line-text' as const, label: 'Stage' },
      ],
      permissions: { read: ['admin', 'client'], create: ['admin'], update: ['admin'] },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'id',
            operator: 'in' as const,
            value: '$currentUser.assignments.projects',
          },
        },
      },
    },
  ],
  pages: [
    {
      name: 'quotes',
      path: '/quotes',
      meta: { lang: 'en-GB', title: 'Quotes', description: 'Kitchen quotes' },
      components: [{ type: 'sheet' as const, id: 'quote-drawer', dataSource: { table: 'quotes' } }],
    },
    {
      name: 'suppliers',
      path: '/suppliers',
      meta: { lang: 'en-GB', title: 'Suppliers', description: 'Suppliers' },
      components: [
        { type: 'sheet' as const, id: 'supplier-drawer', dataSource: { table: 'suppliers' } },
      ],
    },
    {
      name: 'projects',
      path: '/projects',
      meta: { lang: 'en-GB', title: 'Projects', description: 'Client projects' },
      components: [
        { type: 'sheet' as const, id: 'project-drawer', dataSource: { table: 'projects' } },
      ],
    },
    {
      // A page that declares its OWN `tab` in its query: the sent quotes are
      // drawn only under `?tab=sent`, and their rows open a sheet that steps
      // through them. The sheet's own tabs must never take the page's `tab`.
      name: 'quote-desk',
      path: '/quote-desk',
      meta: { lang: 'en-GB', title: 'Quote desk', description: 'Quotes by stage' },
      query: { tab: { default: 'drafts', enum: ['drafts', 'sent'] } },
      components: [
        {
          type: 'container' as const,
          visibility: { query: { name: 'tab', eq: 'sent' } },
          children: [
            { type: 'text' as const, element: 'h2' as const, content: 'Sent quotes' },
            {
              type: 'table' as const,
              props: { 'aria-label': 'Sent quotes' },
              dataSource: { table: 'quotes' },
              columns: [
                { field: 'reference', label: 'Reference' },
                { field: 'contact', label: 'Contact' },
              ],
              onRowClick: { action: 'openSheet' as const, component: 'desk-drawer' },
            },
          ],
        },
        {
          type: 'sheet' as const,
          id: 'desk-drawer',
          dataSource: { table: 'quotes' },
          navigation: { siblings: true },
        },
      ],
    },
  ],
}

type BootFixtures = {
  readonly page: Page
  readonly startServerWithSchema: (app: typeof workshopApp) => Promise<unknown>
  readonly createAuthenticatedAdmin: (
    data: typeof ADMIN
  ) => Promise<{ readonly user: { readonly id: string } }>
}

/** Create one record through the records API and return its id. */
async function create(
  request: APIRequestContext,
  table: string,
  fields: Readonly<Record<string, unknown>>
): Promise<string> {
  const created = await request.post(`/api/tables/${table}/records`, { data: { fields } })
  expect(created.status()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

/**
 * Boot the workshop as Camille (an admin) and write the Lefèvre quote, then
 * change its status from Draft to Sent, so its history holds a creation and an
 * update.
 */
async function seedQuote({
  page,
  startServerWithSchema,
  createAuthenticatedAdmin,
}: BootFixtures): Promise<string> {
  await startServerWithSchema(workshopApp)
  await createAuthenticatedAdmin(ADMIN)
  const quote = await create(page.request, 'quotes', {
    reference: 'DV-2026-0142',
    contact: 'Julien Lefèvre',
    status: 'Draft',
  })
  const sent = await page.request.patch(`/api/tables/quotes/records/${quote}`, {
    data: { fields: { status: 'Sent' } },
  })
  expect(sent.status()).toBe(200)
  return quote
}

/** Mint one grant as the signed-in admin. */
async function grant(
  request: APIRequestContext,
  fields: { readonly user_id: string; readonly record_ids: readonly string[] }
): Promise<void> {
  const minted = await request.post('/api/tables/user_access/records', {
    data: { fields: { ...fields, table_slug: 'projects', role: 'client' } },
  })
  expect(minted.status()).toBe(201)
}

/** Whether a request goes to the app's API. */
/**
 * The footer's buttons. While the record holds what it loaded the footer
 * offers Save alone (« Discard changes » joins it only once a field is edited),
 * and the sheet closes from its header's one Close; the footer is read by its
 * slot so the header's buttons never count.
 */
const footerButtons = (drawer: Locator): Locator =>
  drawer.locator('[data-slot="sheet-footer"]').getByRole('button')

const isApi = (url: string): boolean => new URL(url).pathname.startsWith('/api/')

/**
 * Watch every API request the page makes from now on: the ones refused (4xx
 * or 5xx), and whether any is still on its way. `settled()` waits until none
 * is, so an absence asserted after it covers every request the drawer made.
 */
function watchApiRequests(page: Page): {
  readonly refused: () => readonly string[]
  readonly settled: () => Promise<void>
} {
  const refused: string[] = []
  const pending = new Set<Request>()
  page.on('request', (request) => {
    if (isApi(request.url())) pending.add(request)
  })
  page.on('requestfinished', (request) => pending.delete(request))
  page.on('requestfailed', (request) => pending.delete(request))
  page.on('response', (response) => {
    if (isApi(response.url()) && response.status() >= 400) {
      refused.push(`${response.status()} ${response.request().method()} ${response.url()}`)
    }
  })
  return {
    refused: () => [...refused],
    settled: async () => {
      // Twice, a beat apart: a request one response sets off must be caught too.
      await expect.poll(() => pending.size).toBe(0)
      await expect.poll(() => pending.size, { intervals: [500] }).toBe(0)
    },
  }
}

test.describe('US-PAGES-OVERLAYS-RECORD-DRAWER-TABS: the generic record drawer reaches the record’s activity, comments and access through tabs', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-TAB-001: the drawer opens on Details, a chosen tab is named in the address, and an address naming a tab opens on it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the Lefèvre quote
      const quote = await seedQuote({ page, startServerWithSchema, createAuthenticatedAdmin })

      // WHEN: Camille opens it
      await page.goto(`/quotes?record=${quote}`)
      const drawer = page.getByRole('dialog', { name: 'DV-2026-0142' })

      // THEN: the drawer has tabs, and Details is the one shown, holding the fields
      const tabs = drawer.getByRole('tablist')
      await expect(tabs.getByRole('tab', { name: 'Details' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(tabs.getByRole('tab', { name: 'Activity' })).toHaveAttribute(
        'aria-selected',
        'false'
      )
      await expect(
        drawer.getByRole('tabpanel', { name: 'Details' }).getByRole('textbox', { name: 'Contact' })
      ).toHaveValue('Julien Lefèvre')

      // WHEN: she turns to Activity
      await tabs.getByRole('tab', { name: 'Activity' }).click()

      // THEN: the address names the record and the tab, so it can be shared
      await expect(page).toHaveURL(new RegExp(`[?&]record=${quote}&tab=activity(&|$)`))
      await expect(drawer.getByRole('tabpanel', { name: 'Activity' })).toBeVisible()

      // WHEN: that address is opened afresh
      await page.goto(`/quotes?record=${quote}&tab=activity`)

      // THEN: the drawer opens on Activity
      await expect(
        page.getByRole('dialog', { name: 'DV-2026-0142' }).getByRole('tab', { name: 'Activity' })
      ).toHaveAttribute('aria-selected', 'true')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-TAB-002: Activity reads the record’s history only when opened, says it is loading, then lists each change newest first with who made it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the Lefèvre quote, created as a draft and then sent, open on Details
      const quote = await seedQuote({ page, startServerWithSchema, createAuthenticatedAdmin })
      const history = await holdRequests(page, /\/api\/tables\/[^/]+\/records\/[^/]+\/history/, {
        method: 'GET',
      })
      await page.goto(`/quotes?record=${quote}`)
      const drawer = page.getByRole('dialog', { name: 'DV-2026-0142' })
      await expect(drawer.getByRole('textbox', { name: 'Contact' })).toHaveValue('Julien Lefèvre')

      // THEN: nothing has asked for the history yet
      expect(history.count()).toBe(0)

      // WHEN: Camille turns to Activity while the history is on its way
      await drawer.getByRole('tab', { name: 'Activity' }).click()
      const activity = drawer.getByRole('tabpanel', { name: 'Activity' })

      // THEN: the tab announces, politely, that it is loading
      await expect.poll(() => history.count()).toBe(1)
      const loading = activity.getByRole('status')
      await expect(loading).toBeVisible()
      await expect(loading).toHaveAttribute('aria-live', 'polite')

      // WHEN: the history arrives
      history.release()

      // THEN: each change is listed, newest first, saying who made it and, for
      // the update, which field moved to what
      const entries = activity.getByRole('listitem')
      await expect(entries).toHaveCount(2)
      await expect(entries.nth(0)).toContainText('Camille Martin')
      await expect(entries.nth(0)).toContainText('Status')
      await expect(entries.nth(0)).toContainText('Sent')
      await expect(entries.nth(1)).toContainText('Camille Martin')
      await expect(entries.nth(1)).toContainText(/created/i)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-TAB-003: a visitor who is not signed in is shown no Activity tab, and nothing asks for a history that would be refused',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a supplier anyone may read, and a visitor with no session
      await startServerWithSchema(workshopApp)
      await executeQuery(
        "INSERT INTO suppliers (id, name, city) VALUES (1, 'Bois du Nord', 'Tourcoing')"
      )
      const api = watchApiRequests(page)

      // WHEN: the visitor opens the supplier
      await page.goto('/suppliers?record=1')
      const drawer = page.getByRole('dialog', { name: 'Bois du Nord' })

      // THEN: the supplier shows (control), with no Activity tab
      await expect(drawer).toContainText('Tourcoing')
      await expect(drawer.getByRole('tab', { name: 'Activity' })).toHaveCount(0)

      // AND: no request was refused
      await api.settled()
      expect(api.refused()).toEqual([])
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-TAB-004: a table that declares comments has a Comments tab holding the record’s thread, and a table that does not has none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the Lefèvre quote with one comment, and a supplier — whose table
      // declares no comments
      const quote = await seedQuote({ page, startServerWithSchema, createAuthenticatedAdmin })
      const posted = await page.request.post(`/api/tables/quotes/records/${quote}/comments`, {
        data: { content: 'Island height confirmed with the client.' },
      })
      expect(posted.status()).toBe(201)
      const supplier = await create(page.request, 'suppliers', {
        name: 'Bois du Nord',
        city: 'Tourcoing',
      })

      // WHEN: Camille opens the quote on its Comments tab
      await page.goto(`/quotes?record=${quote}&tab=comments`)
      const comments = page
        .getByRole('dialog', { name: 'DV-2026-0142' })
        .getByRole('tabpanel', { name: 'Comments' })

      // THEN: the record's thread is there, with its comment
      await expect(comments.getByText('Island height confirmed with the client.')).toBeVisible()

      // WHEN: she writes another
      await comments.getByRole('textbox', { name: 'Write a comment' }).fill('Worktop ordered.')
      await comments.getByRole('button', { name: 'Submit comment' }).click()

      // THEN: it joins the thread, and the record holds both
      await expect(comments.getByText('Worktop ordered.')).toBeVisible()
      // The thread shows a comment as it is sent; the record holds it once the
      // write has landed.
      await expect
        .poll(async () =>
          JSON.stringify(
            await (await page.request.get(`/api/tables/quotes/records/${quote}/comments`)).json()
          )
        )
        .toContain('Worktop ordered.')

      // WHEN: she opens the supplier
      await page.goto(`/suppliers?record=${supplier}`)
      const supplierDrawer = page.getByRole('dialog', { name: 'Bois du Nord' })
      await expect(supplierDrawer.getByRole('tab', { name: 'Details' })).toBeVisible()

      // THEN: a table that declares no comments has no Comments tab
      await expect(supplierDrawer.getByRole('tab', { name: 'Comments' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-TAB-005: on a scope table, an admin’s drawer has an Access tab listing, read-only, the accounts granted the record by name, address and role',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: the harbour refit granted to Nadia, the lighting project to
      // Tomás, and the dry-dock survey to nobody
      await startServerWithSchema(workshopApp)
      const { user: nadia } = await signUp(CLIENT_NADIA)
      const { user: tomas } = await signUp(CLIENT_TOMAS)
      await createAuthenticatedAdmin(ADMIN)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const refit = await create(page.request, 'projects', {
        name: 'Harbour refit',
        stage: 'Survey',
      })
      const lighting = await create(page.request, 'projects', {
        name: 'Quayside lighting',
        stage: 'Quote',
      })
      const survey = await create(page.request, 'projects', {
        name: 'Dry-dock survey',
        stage: 'Lead',
      })
      await grant(page.request, { user_id: nadia.id, record_ids: [refit] })
      await grant(page.request, { user_id: tomas.id, record_ids: [lighting] })

      // WHEN: Camille opens the refit and turns to Access
      await page.goto(`/projects?record=${refit}`)
      const drawer = page.getByRole('dialog', { name: 'Harbour refit' })
      await drawer.getByRole('tab', { name: 'Access' }).click()

      // THEN: the address names the tab, and the tab lists Nadia by name and
      // address with the role her grant gives — and not Tomás
      await expect(page).toHaveURL(new RegExp(`[?&]record=${refit}&tab=access(&|$)`))
      const holders = drawer.getByRole('region', { name: 'Who has access' })
      const row = holders.getByRole('row').filter({ hasText: CLIENT_NADIA.email })
      await expect(row).toHaveCount(1)
      await expect(row).toContainText(CLIENT_NADIA.name)
      await expect(row).toContainText('client')
      await expect(holders).not.toContainText(CLIENT_TOMAS.email)

      // AND: it reads and never writes, and says where grants change
      await expect(holders.getByRole('button')).toHaveCount(0)
      await expect(holders.getByRole('textbox')).toHaveCount(0)
      await expect(holders).toContainText(/API.*seed.*automations/)

      // WHEN: the survey, granted to nobody, is opened on its Access tab
      await page.goto(`/projects?record=${survey}&tab=access`)

      // THEN: the tab says nobody holds it
      await expect(
        page
          .getByRole('dialog', { name: 'Dry-dock survey' })
          .getByRole('region', { name: 'Who has access' })
      ).toContainText('Nobody has been granted access to this record')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-TAB-006: there is no Access tab on a table outside auth.scopeTables, nor for a reader who is not an admin',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: the refit granted to Nadia, a client, and a supplier
      await startServerWithSchema(workshopApp)
      const { user: nadia } = await signUp(CLIENT_NADIA)
      await createAuthenticatedAdmin(ADMIN)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const refit = await create(page.request, 'projects', {
        name: 'Harbour refit',
        stage: 'Survey',
      })
      await grant(page.request, { user_id: nadia.id, record_ids: [refit] })
      const supplier = await create(page.request, 'suppliers', {
        name: 'Bois du Nord',
        city: 'Tourcoing',
      })

      // WHEN: Camille opens the refit (control) and then the supplier
      await page.goto(`/projects?record=${refit}`)
      await expect(
        page.getByRole('dialog', { name: 'Harbour refit' }).getByRole('tab', { name: 'Access' })
      ).toHaveCount(1)
      await page.goto(`/suppliers?record=${supplier}`)
      const supplierDrawer = page.getByRole('dialog', { name: 'Bois du Nord' })
      await expect(supplierDrawer.getByRole('textbox', { name: 'City' })).toHaveValue('Tourcoing')

      // THEN: no grant can name a supplier, so its drawer has no Access tab
      await expect(supplierDrawer.getByRole('tab', { name: 'Access' })).toHaveCount(0)

      // WHEN: Nadia, the client holding the refit, opens it
      const api = watchApiRequests(page)
      await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
      await page.goto(`/projects?record=${refit}`)
      const clientDrawer = page.getByRole('dialog', { name: 'Harbour refit' })
      await expect(clientDrawer).toContainText('Survey')

      // THEN: the grants are an admin's to read, so she has no Access tab, and
      // nothing asked for them
      await expect(clientDrawer.getByRole('tab', { name: 'Access' })).toHaveCount(0)
      await api.settled()
      expect(api.refused()).toEqual([])
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-TAB-007: the footer’s Save is offered on Details only — the Activity and Access tabs, which read, carry no footer button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the Lefèvre quote, open on Details
      const quote = await seedQuote({ page, startServerWithSchema, createAuthenticatedAdmin })
      await page.goto(`/quotes?record=${quote}`)
      const drawer = page.getByRole('dialog', { name: 'DV-2026-0142' })

      // THEN: Details edits the record, so its footer offers Save, alone while
      // nothing is edited (control)
      await expect(drawer.getByRole('textbox', { name: 'Contact' })).toHaveValue('Julien Lefèvre')
      await expect(footerButtons(drawer)).toHaveText(['Save'])

      // WHEN: Camille turns to Activity
      await drawer.getByRole('tab', { name: 'Activity' }).click()
      await expect(
        drawer.getByRole('tabpanel', { name: 'Activity' }).getByRole('listitem')
      ).toHaveCount(2)

      // THEN: a history has nothing to save, so the footer offers no button
      await expect(footerButtons(drawer)).toHaveCount(0)
      await expect(drawer.getByRole('button', { name: 'Save' })).toHaveCount(0)

      // WHEN: she goes back to Details
      await drawer.getByRole('tab', { name: 'Details' }).click()

      // THEN: Save is back
      await expect(footerButtons(drawer)).toHaveText(['Save'])

      // WHEN: she opens a client project on its Access tab
      const refit = await create(page.request, 'projects', {
        name: 'Harbour refit',
        stage: 'Survey',
      })
      await page.goto(`/projects?record=${refit}&tab=access`)
      const projectDrawer = page.getByRole('dialog', { name: 'Harbour refit' })
      await expect(projectDrawer.getByRole('region', { name: 'Who has access' })).toBeVisible()

      // THEN: the grants read and never write, so the footer offers no button
      await expect(footerButtons(projectDrawer)).toHaveCount(0)
      await expect(projectDrawer.getByRole('button', { name: 'Save' })).toHaveCount(0)
    }
  )

  // The sheet names its own tab with the word `tab`. On a page that declares its own `tab` query
  // parameter, opening a record sheet leaves that parameter in the address, so a refresh after a
  // write draws the page's same tab, the sheet still open.
  test(
    'APP-PAGES-RECORD-DRAWER-TAB-008: on a page that declares its own tab in its query, opening a record sheet, stepping to the next record and saving keep the page’s tab in the address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: two quotes, and the quote desk opened on its Sent tab
      const first = await seedQuote({ page, startServerWithSchema, createAuthenticatedAdmin })
      const second = await create(page.request, 'quotes', {
        reference: 'DV-2026-0143',
        contact: 'Inès Moreau',
        status: 'Sent',
      })
      await page.goto('/quote-desk?tab=sent')
      const sentQuotes = page.getByRole('grid', { name: 'Sent quotes' })
      await expect(sentQuotes.getByRole('row', { name: /DV-2026-0142/ })).toBeVisible()

      // WHEN: Camille opens the first quote from the grid
      await sentQuotes.getByRole('row', { name: /DV-2026-0142/ }).click()
      await expect(page.getByRole('dialog', { name: 'DV-2026-0142' })).toBeVisible()

      // THEN: the address names the record and still names the page's tab
      await expect(page).toHaveURL(new RegExp(`[?&]record=${first}(&|$)`))
      await expect(page).toHaveURL(/[?&]tab=sent(&|$)/)

      // WHEN: she steps to the next quote
      await page
        .getByRole('dialog', { name: 'DV-2026-0142' })
        .getByRole('button', { name: 'Next', exact: true })
        .click()
      const next = page.getByRole('dialog', { name: 'DV-2026-0143' })
      await expect(next.getByRole('textbox', { name: 'Contact' })).toHaveValue('Inès Moreau')

      // THEN: the address names the new record, and the page's tab is still there
      await expect(page).toHaveURL(new RegExp(`[?&]record=${second}(&|$)`))
      await expect(page).toHaveURL(/[?&]tab=sent(&|$)/)

      // WHEN: she corrects the contact and saves
      await next.getByRole('textbox', { name: 'Contact' }).fill('Inès Moreau-Lambert')
      await next.getByRole('button', { name: 'Save', exact: true }).click()
      await expect
        .poll(async () => {
          const stored = await page.request.get(`/api/tables/quotes/records/${second}`)
          return ((await stored.json()) as { fields: { contact: string } }).fields.contact
        })
        .toBe('Inès Moreau-Lambert')

      // THEN: the page's tab is still in the address, and the Sent quotes still drawn
      await expect(page).toHaveURL(/[?&]tab=sent(&|$)/)
      await expect(page.getByRole('heading', { name: 'Sent quotes' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-TAB-009: on a page that declares its own tab, saving from the sheet closes it on that tab, and a whole-page refresh then draws the same tab with the saved value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the Lefèvre quote, opened from the quote desk's Sent tab
      const quote = await seedQuote({ page, startServerWithSchema, createAuthenticatedAdmin })
      await page.goto('/quote-desk?tab=sent')
      const sentQuotes = page.getByRole('grid', { name: 'Sent quotes' })
      await sentQuotes.getByRole('row', { name: /DV-2026-0142/ }).click()
      const sheet = page.getByRole('dialog', { name: 'DV-2026-0142' })
      await expect(sheet.getByRole('textbox', { name: 'Contact' })).toHaveValue('Julien Lefèvre')

      // WHEN: Camille saves a new contact
      await sheet.getByRole('textbox', { name: 'Contact' }).fill('Sophie Lefèvre')
      await sheet.getByRole('button', { name: 'Save', exact: true }).click()
      await expect
        .poll(async () => {
          const stored = await page.request.get(`/api/tables/quotes/records/${quote}`)
          return ((await stored.json()) as { fields: { contact: string } }).fields.contact
        })
        .toBe('Sophie Lefèvre')

      // THEN: the sheet closes, the address forgets the record and keeps the
      // page's tab
      await expect(sheet).toBeHidden()
      await expect(page).not.toHaveURL(/[?&]record=/)
      await expect(page).toHaveURL(/[?&]tab=sent(&|$)/)

      // WHEN: the whole page is then drawn again
      await page.reload()

      // THEN: it draws its Sent tab, not its default one, with the saved contact
      await expect(page).toHaveURL(/[?&]tab=sent(&|$)/)
      await expect(page.getByRole('heading', { name: 'Sent quotes' })).toBeVisible()
      await expect(
        page.getByRole('grid', { name: 'Sent quotes' }).getByRole('row', { name: /DV-2026-0142/ })
      ).toContainText('Sophie Lefèvre')
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-TAB-010: on a page that declares its own tab, the sheet names its own open tab as drawerTab, beside the page’s tab, and that address reopens both',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the Lefèvre quote, opened from the quote desk's Sent tab
      const quote = await seedQuote({ page, startServerWithSchema, createAuthenticatedAdmin })
      await page.goto('/quote-desk?tab=sent')
      await page
        .getByRole('grid', { name: 'Sent quotes' })
        .getByRole('row', { name: /DV-2026-0142/ })
        .click()
      const sheet = page.getByRole('dialog', { name: 'DV-2026-0142' })
      await expect(sheet.getByRole('tab', { name: 'Details' })).toHaveAttribute(
        'aria-selected',
        'true'
      )

      // WHEN: Camille turns the sheet to Activity
      await sheet.getByRole('tab', { name: 'Activity' }).click()
      await expect(sheet.getByRole('tabpanel', { name: 'Activity' })).toBeVisible()

      // THEN: the sheet's tab is named drawerTab, and the page's tab is untouched
      await expect(page).toHaveURL(new RegExp(`[?&]record=${quote}(&|$)`))
      await expect(page).toHaveURL(/[?&]drawerTab=activity(&|$)/)
      await expect(page).toHaveURL(/[?&]tab=sent(&|$)/)

      // WHEN: that address is opened afresh
      await page.goto(`/quote-desk?tab=sent&record=${quote}&drawer=desk-drawer&drawerTab=activity`)

      // THEN: the page draws its Sent tab (behind the open modal sheet, so hidden
      // from the accessibility tree), and the sheet opens on Activity
      await expect(
        page.getByRole('heading', { name: 'Sent quotes', includeHidden: true })
      ).toBeVisible()
      await expect(
        page.getByRole('dialog', { name: 'DV-2026-0142' }).getByRole('tab', { name: 'Activity' })
      ).toHaveAttribute('aria-selected', 'true')

      // AND (control): on a page that does not declare `tab`, the sheet keeps
      // naming its own tab `tab`
      await page.goto(`/quotes?record=${quote}`)
      await page
        .getByRole('dialog', { name: 'DV-2026-0142' })
        .getByRole('tab', { name: 'Activity' })
        .click()
      await expect(page).toHaveURL(new RegExp(`[?&]record=${quote}&tab=activity(&|$)`))
      await expect(page).not.toHaveURL(/drawerTab=/)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-TAB-REGRESSION: a planner reads a quote’s history and comments from its drawer, and an admin reads who holds a client project',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
    }) => {
      let quote = ''

      await test.step('APP-PAGES-RECORD-DRAWER-TAB-001: the drawer opens on Details and a tab is addressable', async () => {
        quote = await seedQuote({ page, startServerWithSchema, createAuthenticatedAdmin })
        await page.goto(`/quotes?record=${quote}`)
        const drawer = page.getByRole('dialog', { name: 'DV-2026-0142' })
        await expect(drawer.getByRole('tab', { name: 'Details' })).toHaveAttribute(
          'aria-selected',
          'true'
        )
        await drawer.getByRole('tab', { name: 'Activity' }).click()
        await expect(page).toHaveURL(new RegExp(`[?&]record=${quote}&tab=activity(&|$)`))
      })

      await test.step('APP-PAGES-RECORD-DRAWER-TAB-002: Activity lists the changes newest first', async () => {
        const entries = page
          .getByRole('dialog', { name: 'DV-2026-0142' })
          .getByRole('tabpanel', { name: 'Activity' })
          .getByRole('listitem')
        await expect(entries).toHaveCount(2)
        await expect(entries.nth(0)).toContainText('Sent')
        await expect(entries.nth(1)).toContainText(/created/i)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-TAB-004: the Comments tab holds the thread', async () => {
        await page.goto(`/quotes?record=${quote}&tab=comments`)
        const comments = page
          .getByRole('dialog', { name: 'DV-2026-0142' })
          .getByRole('tabpanel', { name: 'Comments' })
        await comments.getByRole('textbox', { name: 'Write a comment' }).fill('Worktop ordered.')
        await comments.getByRole('button', { name: 'Submit comment' }).click()
        await expect(comments.getByText('Worktop ordered.')).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-TAB-008: on a page declaring its own tab, opening, stepping and saving keep the page’s tab', async () => {
        const second = await create(page.request, 'quotes', {
          reference: 'DV-2026-0143',
          contact: 'Inès Moreau',
          status: 'Sent',
        })
        await page.goto('/quote-desk?tab=sent')
        const sentQuotes = page.getByRole('grid', { name: 'Sent quotes' })
        await sentQuotes.getByRole('row', { name: /DV-2026-0142/ }).click()
        await expect(page.getByRole('dialog', { name: 'DV-2026-0142' })).toBeVisible()
        await expect(page).toHaveURL(new RegExp(`[?&]record=${quote}(&|$)`))
        await expect(page).toHaveURL(/[?&]tab=sent(&|$)/)
        await page
          .getByRole('dialog', { name: 'DV-2026-0142' })
          .getByRole('button', { name: 'Next', exact: true })
          .click()
        const next = page.getByRole('dialog', { name: 'DV-2026-0143' })
        await expect(next.getByRole('textbox', { name: 'Contact' })).toHaveValue('Inès Moreau')
        await expect(page).toHaveURL(new RegExp(`[?&]record=${second}(&|$)`))
        await expect(page).toHaveURL(/[?&]tab=sent(&|$)/)
        await next.getByRole('textbox', { name: 'Contact' }).fill('Inès Moreau-Lambert')
        await next.getByRole('button', { name: 'Save', exact: true }).click()
        await expect
          .poll(async () => {
            const stored = await page.request.get(`/api/tables/quotes/records/${second}`)
            return ((await stored.json()) as { fields: { contact: string } }).fields.contact
          })
          .toBe('Inès Moreau-Lambert')
        await expect(page).toHaveURL(/[?&]tab=sent(&|$)/)
        await expect(page.getByRole('heading', { name: 'Sent quotes' })).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-TAB-009: there, the save closes the sheet on the page’s tab, and a refresh draws that tab with the saved value', async () => {
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(page).not.toHaveURL(/[?&]record=/)
        await page.reload()
        await expect(page).toHaveURL(/[?&]tab=sent(&|$)/)
        await expect(page.getByRole('heading', { name: 'Sent quotes' })).toBeVisible()
        await expect(
          page.getByRole('grid', { name: 'Sent quotes' }).getByRole('row', { name: /DV-2026-0143/ })
        ).toContainText('Inès Moreau-Lambert')
        await expect(page.getByRole('dialog')).toHaveCount(0)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-TAB-010: there, the sheet names its own tab drawerTab, and that address reopens both', async () => {
        await page
          .getByRole('grid', { name: 'Sent quotes' })
          .getByRole('row', { name: /DV-2026-0142/ })
          .click()
        const sheet = page.getByRole('dialog', { name: 'DV-2026-0142' })
        await sheet.getByRole('tab', { name: 'Activity' }).click()
        await expect(sheet.getByRole('tabpanel', { name: 'Activity' })).toBeVisible()
        await expect(page).toHaveURL(/[?&]drawerTab=activity(&|$)/)
        await expect(page).toHaveURL(/[?&]tab=sent(&|$)/)
        await page.goto(
          `/quote-desk?tab=sent&record=${quote}&drawer=desk-drawer&drawerTab=activity`
        )
        await expect(
          page.getByRole('heading', { name: 'Sent quotes', includeHidden: true })
        ).toBeVisible()
        await expect(
          page.getByRole('dialog', { name: 'DV-2026-0142' }).getByRole('tab', { name: 'Activity' })
        ).toHaveAttribute('aria-selected', 'true')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-TAB-003: a visitor has no Activity tab', async () => {
        await executeQuery(
          "INSERT INTO suppliers (id, name, city) VALUES (1, 'Bois du Nord', 'Tourcoing')"
        )
        await page.context().clearCookies()
        await page.goto('/suppliers?record=1')
        const drawer = page.getByRole('dialog', { name: 'Bois du Nord' })
        await expect(drawer).toContainText('Tourcoing')
        await expect(drawer.getByRole('tab', { name: 'Activity' })).toHaveCount(0)
        await expect(drawer.getByRole('tab', { name: 'Comments' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-TAB-005: an admin reads who holds a scoped record', async () => {
        const { user: nadia } = await signUp(CLIENT_NADIA)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const refit = await create(page.request, 'projects', {
          name: 'Harbour refit',
          stage: 'Survey',
        })
        await grant(page.request, { user_id: nadia.id, record_ids: [refit] })
        await page.goto(`/projects?record=${refit}&tab=access`)
        const holders = page
          .getByRole('dialog', { name: 'Harbour refit' })
          .getByRole('region', { name: 'Who has access' })
        await expect(
          holders.getByRole('row').filter({ hasText: CLIENT_NADIA.email })
        ).toContainText('client')
        await expect(holders.getByRole('button')).toHaveCount(0)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-TAB-007: the footer’s Save sits under Details only', async () => {
        const access = page.getByRole('dialog', { name: 'Harbour refit' })
        await expect(footerButtons(access)).toHaveCount(0)
        await expect(access.getByRole('button', { name: 'Save' })).toHaveCount(0)
        await page.goto(`/quotes?record=${quote}&tab=activity`)
        const drawer = page.getByRole('dialog', { name: 'DV-2026-0142' })
        await expect(drawer.getByRole('tabpanel', { name: 'Activity' })).toBeVisible()
        await expect(drawer.getByRole('button', { name: 'Save' })).toHaveCount(0)
        await drawer.getByRole('tab', { name: 'Details' }).click()
        await expect(footerButtons(drawer)).toHaveText(['Save'])
      })

      await test.step('APP-PAGES-RECORD-DRAWER-TAB-006: a client holding the record has no Access tab', async () => {
        await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
        await page.goto('/projects')
        const listed = await page.request.get('/api/tables/projects/records')
        const refitId = (
          (await listed.json()) as { records: ReadonlyArray<{ id: string | number }> }
        ).records[0]?.id
        await page.goto(`/projects?record=${String(refitId)}`)
        const drawer = page.getByRole('dialog', { name: 'Harbour refit' })
        await expect(drawer).toContainText('Survey')
        await expect(drawer.getByRole('tab', { name: 'Access' })).toHaveCount(0)
      })
    }
  )
})
