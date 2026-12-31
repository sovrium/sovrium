/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { countDocumentLoads, MUTATION_ID_HEADER } from './_write-refresh'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the write-refresh contract, actions: a button calling an
 * automation refreshes the page in place, keeps what the person was doing, and
 * moves on at once.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/write-refresh/actions-and-reload.md
 *   → US-PAGES-DATA-LOADING-WRITE-REFRESH-ACTIONS-AND-RELOAD
 * Decision: DEC-1667
 *
 * `onSuccess.reload: true` draws the page again in place, so the scroll position and the typed text
 * survive; a webhook answering before its run ends still refreshes what the run writes;
 * `onSuccess.navigate` moves on as soon as the answer is in, with no timer and no document load.
 *
 * Boots: the workshop alone, for every criterion and for the regression.
 */

const OPEN = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/** The record update a delivery round makes: every quoted project is delivered. */
const markDelivered = {
  name: 'markDelivered',
  type: 'record',
  operator: 'update',
  props: {
    table: 'projects',
    filter: { conditions: [{ field: 'status', operator: 'equals', value: 'Quoted' }] },
    data: { status: 'Delivered' },
  },
} as const

/**
 * A joinery workshop. `/projects/:id` shows one project's status, server drawn,
 * below a tall introduction, with a button that marks it delivered and reloads,
 * and its edit form. `/desk` lists the projects, plans a visit through a webhook
 * that answers before its run ends, and delivers then moves on to the
 * project's page.
 */
const WORKSHOP_APP = {
  name: 'workshop-actions',
  tables: [
    {
      id: 1,
      name: 'projects',
      permissions: OPEN,
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'status',
          type: 'single-select',
          options: ['Quoted', 'Delivered'],
          default: 'Quoted',
        },
      ],
    },
  ],
  automations: [
    {
      name: 'mark-delivered',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [markDelivered],
    },
    {
      // Run by an automation button (ACTIONS-007): a fitting booked for a client
      name: 'book-fitting',
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'createFitting',
          type: 'record',
          operator: 'create',
          props: { table: 'projects', data: { name: 'Fitting for Maison Ferrand' } },
        },
      ],
    },
    {
      name: 'plan-visit',
      trigger: { type: 'webhook', method: 'POST', respondImmediately: true },
      actions: [
        {
          name: 'createVisit',
          type: 'record',
          operator: 'create',
          props: {
            table: 'projects',
            data: { name: 'Site visit for {{trigger.data.body.client}}' },
          },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'project',
      path: '/projects/:id',
      meta: { lang: 'en-GB', title: 'Project', description: 'One project' },
      dataSource: { table: 'projects', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.name' },
        {
          type: 'text',
          element: 'p',
          props: { style: 'min-height: 1400px' },
          content: 'Every project is built, checked and delivered by the same two hands.',
        },
        {
          type: 'text',
          element: 'p',
          props: { id: 'status-line' },
          content: 'Status: $record.status',
        },
        {
          type: 'button',
          content: 'Mark delivered',
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/automations/mark-delivered/webhook',
            body: { round: 'afternoon' },
            onSuccess: { type: 'toast', message: 'Marked delivered', reload: true },
          },
        },
        {
          type: 'form',
          dataSource: { table: 'projects' },
          fields: [{ field: 'name', label: 'Name' }],
          action: { type: 'crud', operation: 'update', table: 'projects' },
        },
      ],
    },
    {
      name: 'desk',
      path: '/desk',
      meta: { lang: 'en-GB', title: 'Desk', description: 'The workshop desk' },
      components: [
        { type: 'text', element: 'h1', content: 'Desk' },
        {
          type: 'list',
          props: { id: 'projects-list', 'data-testid': 'projects-list' },
          dataSource: { table: 'projects', sort: [{ field: 'name', direction: 'asc' }] },
          listDisplay: { itemTemplate: { title: '$record.name', subtitle: '$record.status' } },
        },
        {
          type: 'button',
          content: 'Plan a visit',
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/automations/plan-visit/webhook',
            body: { client: 'Morel' },
            onSuccess: { type: 'toast', message: 'Visit planned' },
          },
        },
        {
          // No reload: the run's write must reach the list on its own (ACTIONS-007)
          type: 'button',
          content: 'Book a fitting',
          action: { type: 'automation', name: 'book-fitting' },
        },
        {
          type: 'button',
          content: 'Deliver the oak kitchen',
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/automations/mark-delivered/webhook',
            body: { round: 'morning' },
            onSuccess: { type: 'toast', message: 'Delivered', navigate: '/projects/201' },
          },
        },
      ],
    },
  ],
} as const

async function resetWorkshop(executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery('DELETE FROM projects')
  await executeQuery(
    "INSERT INTO projects (id, name, status) VALUES (201, 'Oak kitchen', 'Quoted'), (202, 'Walnut library', 'Quoted')"
  )
}

const statusLine = (page: Page) => page.locator('#status-line')

interface Workshop {
  readonly page: Page
  readonly executeQuery: ExecuteQueryFn
}

/**
 * An expense desk (APP-PAGES-WRITE-REFRESH-ACTIONS-008). A claim sent through
 * the webhook waits for an administrator; `/approvals` shows the inbox, read
 * from the approvals endpoint, with an Approve action that declares no refresh,
 * beside the list of the claims already recorded.
 */
const EXPENSE_DESK_APP = {
  name: 'expense-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'claims',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'claimant', type: 'user' },
      ],
      permissions: { read: 'authenticated' },
    },
  ],
  automations: [
    {
      name: 'manager-sign-off',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'askApprover',
          type: 'approval',
          operator: 'request',
          props: {
            approvers: 'all-admins',
            message: 'Approve the claim {{trigger.data.title}} for {{trigger.data.amount}} EUR?',
            timeout: '72h',
            onTimeout: 'reject',
          },
        },
        {
          name: 'recordClaim',
          type: 'record',
          operator: 'create',
          props: { table: 'claims', data: { title: '{{trigger.data.title}}' } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'approvals',
      path: '/approvals',
      meta: { lang: 'en-GB', title: 'Approvals', description: 'Claims waiting for a decision' },
      components: [
        {
          type: 'table',
          props: { id: 'approvals-inbox' },
          dataSource: {
            system: {
              endpoint: '/api/automations/approvals',
              rowsKey: 'approvals',
              idKey: 'approvalId',
              query: { status: 'pending' },
            },
          },
          columns: [
            { field: 'message', label: 'Claim' },
            {
              type: 'actions',
              label: 'Decision',
              actions: [
                {
                  label: 'Approve',
                  action: {
                    type: 'fetch',
                    method: 'POST',
                    url: '/api/automations/runs/$record.runId/approvals/$record.approvalId/approve',
                    onSuccess: { type: 'toast', message: 'Claim approved' },
                  },
                },
                {
                  label: 'Turn down',
                  action: {
                    type: 'fetch',
                    method: 'POST',
                    url: '/api/automations/runs/$record.runId/approvals/$record.approvalId/reject',
                    onSuccess: { type: 'toast', message: 'Claim turned down' },
                  },
                },
              ],
            },
          ],
          emptyMessage: 'Nothing is waiting for you.',
        },
        {
          type: 'list',
          props: { id: 'recorded-claims' },
          dataSource: { table: 'claims' },
          listDisplay: { itemTemplate: { title: '$record.title' } },
        },
      ],
    },
    {
      name: 'people',
      path: '/people',
      meta: { lang: 'en-GB', title: 'People', description: 'Who works at the desk' },
      components: [
        {
          type: 'table',
          props: { id: 'people-grid' },
          dataSource: {
            system: { endpoint: '/api/admin/users', rowsKey: 'users', idKey: 'id' },
          },
          columns: [
            { field: 'email', label: 'Email' },
            { field: 'name', label: 'Name' },
          ],
        },
        {
          type: 'list',
          props: { id: 'people-list' },
          dataSource: { system: { endpoint: '/api/admin/users', rowsKey: 'users' } },
          children: [{ type: 'text', content: '$record.name' }],
        },
        {
          type: 'button',
          content: 'Sign with my full name',
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/auth/update-user',
            body: { name: 'Ines Morel-Dupuis' },
            onSuccess: { type: 'toast', message: 'Name changed' },
          },
        },
      ],
    },
    {
      // No island on this page: the list is drawn by the server, the button is
      // plain markup, and the link moves in place (ACTIONS-011, -013)
      name: 'roster',
      path: '/roster',
      meta: { lang: 'en-GB', title: 'Roster', description: 'Who signs the claims' },
      components: [
        {
          type: 'list',
          props: { id: 'roster-list' },
          dataSource: { system: { endpoint: '/api/admin/users', rowsKey: 'users' } },
          children: [{ type: 'text', content: '$record.name' }],
        },
        {
          type: 'button',
          content: 'Sign with my full name',
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/auth/update-user',
            body: { name: 'Ines Morel-Dupuis' },
            onSuccess: { type: 'toast', message: 'Name changed' },
          },
        },
        { type: 'link', content: 'Receipts', props: { href: '/receipts' } },
      ],
    },
    {
      // A claim's own page, drawn by the server from the record (ACTIONS-012)
      name: 'claim',
      path: '/claims/:id',
      meta: { lang: 'en-GB', title: 'Claim', description: 'One claim' },
      dataSource: { table: 'claims', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        {
          type: 'text',
          element: 'p',
          props: { id: 'claimant-line' },
          content: 'Claimed by $record.claimant',
        },
        {
          type: 'button',
          content: 'Sign with my full name',
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/auth/update-user',
            body: { name: 'Ines Morel-Dupuis' },
            onSuccess: { type: 'toast', message: 'Name changed' },
          },
        },
      ],
    },
    {
      name: 'receipts',
      path: '/receipts',
      meta: { lang: 'en-GB', title: 'Receipts', description: 'Scanned receipts' },
      components: [
        {
          type: 'table',
          props: { id: 'receipts-grid' },
          dataSource: {
            system: { endpoint: '/api/admin/buckets/system/files', rowsKey: 'items', idKey: 'key' },
          },
          columns: [{ field: 'filename', label: 'File' }],
          emptyMessage: 'No receipt yet.',
        },
        {
          type: 'file-upload',
          props: { id: 'receipt-upload', label: 'Add a receipt' },
          uploadAction: '/api/admin/buckets/system/files',
          onSuccess: { type: 'toast', message: 'Receipt stored' },
        },
      ],
    },
  ],
} as const

// ─── Criteria ───────────────────────────────────────────────────────────────

async function expectReloadRefreshesInPlace({ page, executeQuery }: Workshop): Promise<void> {
  await resetWorkshop(executeQuery)
  await page.setViewportSize({ width: 900, height: 500 })
  await page.goto('/projects/201')
  await expect(statusLine(page)).toHaveText('Status: Quoted')
  const button = page.getByRole('button', { name: 'Mark delivered' })
  await button.scrollIntoViewIfNeeded()
  const scrolled = await page.evaluate(() => window.scrollY)
  expect(scrolled, 'the button is not below the fold').toBeGreaterThan(0)
  const documents = countDocumentLoads(page)

  await button.click()

  await expect(statusLine(page)).toHaveText('Status: Delivered')
  expect(documents.loads(), 'reload loaded the document').toBe(0)
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled)
}

async function expectReloadFallsBackToOneDocumentLoad({
  page,
  executeQuery,
}: Workshop): Promise<void> {
  await resetWorkshop(executeQuery)
  await page.goto('/projects/202')
  await expect(statusLine(page)).toHaveText('Status: Quoted')
  // The page's partial cannot be had: every non-document request for the page fails
  await page.route(/\/projects\/202(\?.*)?$/, (route) =>
    route.request().resourceType() === 'document' ? route.continue() : route.abort('failed')
  )
  const documents = countDocumentLoads(page)

  await page.getByRole('button', { name: 'Mark delivered' }).click()

  await expect(statusLine(page)).toHaveText('Status: Delivered')
  await expect.poll(() => documents.loads()).toBe(1)
  await page.unroute(/\/projects\/202(\?.*)?$/)
}

async function expectUnsavedInputIsNotRedrawn({ page, executeQuery }: Workshop): Promise<void> {
  await resetWorkshop(executeQuery)
  await page.goto('/projects/201')
  await waitForIslandReady(page, '[data-island="crud-form"]')
  const name = page.getByLabel('Name')
  const delivered = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/automations/mark-delivered/webhook'
  )

  await name.fill('Oak kitchen, second fitting')
  await page.getByRole('button', { name: 'Mark delivered' }).click()
  expect((await delivered).ok()).toBe(true)

  // What was typed survives, and the region waits
  await expect(page.locator('[data-refresh-deferred="true"]')).toHaveCount(1)
  await expect(name).toHaveValue('Oak kitchen, second fitting')
  await expect(statusLine(page)).toHaveText('Status: Quoted')

  // Put back as it was: the region is drawn again with the run's write
  await name.fill('Oak kitchen')
  await name.blur()
  await expect(statusLine(page)).toHaveText('Status: Delivered')
  await expect(page.locator('[data-refresh-deferred="true"]')).toHaveCount(0)
}

async function expectEarlyAnswerStillRefreshes({ page, executeQuery }: Workshop): Promise<void> {
  await resetWorkshop(executeQuery)
  await page.goto('/desk')
  await waitForIslandReady(page, '[data-island="list"]')
  const documents = countDocumentLoads(page)
  const answered = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/automations/plan-visit/webhook'
  )

  await page.getByRole('button', { name: 'Plan a visit' }).click()
  // Positive control: the webhook answered before its run had written anything
  expect((await answered).status()).toBe(202)

  // Positive control: the run did write the visit, so a stale list is a refresh gap
  await expect
    .poll(
      async () =>
        (await executeQuery("SELECT id FROM projects WHERE name = 'Site visit for Morel'")).rows
          .length
    )
    .toBe(1)
  await expect(page.getByTestId('projects-list').getByText('Site visit for Morel')).toBeVisible({
    timeout: 15_000,
  })
  expect(documents.loads()).toBe(0)
}

async function expectNavigateStartsOnTheAnswer({ page, executeQuery }: Workshop): Promise<void> {
  await resetWorkshop(executeQuery)
  await page.goto('/desk')
  await waitForIslandReady(page, '[data-island="list"]')
  const documents = countDocumentLoads(page)

  await page.getByRole('button', { name: 'Deliver the oak kitchen' }).click()

  await expect(page).toHaveURL(/\/projects\/201$/)
  await expect(statusLine(page)).toHaveText('Status: Delivered')
  expect(documents.loads(), 'the move loaded the document').toBe(0)
  // The destination was asked for as soon as the answer was in: no timer between
  // them (a loaded runner never adds 400 ms to a task)
  const gap = await page.evaluate(() => {
    const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
    const answer = entries.find((entry) =>
      entry.name.includes('/api/automations/mark-delivered/webhook')
    )
    const destination = entries.find((entry) => new URL(entry.name).pathname === '/projects/201')
    return answer && destination ? destination.startTime - answer.responseEnd : Number.NaN
  })
  expect(gap).toBeLessThan(400)
}

async function expectAutomationButtonWriteReachesTheList({
  page,
  executeQuery,
}: Workshop): Promise<void> {
  await resetWorkshop(executeQuery)
  await page.goto('/desk')
  await waitForIslandReady(page, '[data-island="list"]')
  const documents = countDocumentLoads(page)
  const pressed = page.waitForRequest(
    (request) =>
      request.method() === 'POST' &&
      new URL(request.url()).pathname === '/api/automations/book-fitting/form-action'
  )

  await page.getByRole('button', { name: 'Book a fitting' }).click()

  // The press names itself with a mutation id the page chose, as every write does
  expect((await pressed).headers()[MUTATION_ID_HEADER]).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
  // Positive control: the run wrote the fitting, so a stale list is a refresh gap
  await expect
    .poll(
      async () =>
        (await executeQuery("SELECT id FROM projects WHERE name = 'Fitting for Maison Ferrand'"))
          .rows.length
    )
    .toBe(1)
  await expect(
    page.getByTestId('projects-list').getByText('Fitting for Maison Ferrand')
  ).toBeVisible({ timeout: 15_000 })
  expect(documents.loads()).toBe(0)
}

/** APP-PAGES-WRITE-REFRESH-ACTIONS-008 */
async function expectApprovalDecisionRefreshesTheInbox(page: Page): Promise<void> {
  // GIVEN: a claim waits for a decision, and the administrator has the inbox open
  const sent = await page.request.post('/api/automations/manager-sign-off/webhook', {
    data: { title: 'Train to Lyon', amount: 84 },
  })
  expect(sent.status()).toBe(200)
  await page.goto('/approvals')
  const waiting = page
    .locator('#approvals-inbox')
    .getByText('Approve the claim Train to Lyon for 84 EUR?')
  await expect(waiting).toBeVisible()
  const documents = countDocumentLoads(page)

  // WHEN: she approves it with the row's action, which declares no refresh
  await page.locator('#approvals-inbox').getByRole('button', { name: 'Approve' }).click()

  // THEN (control): the decision was taken: the claim is recorded and listed
  await expect(page.locator('#recorded-claims')).toContainText('Train to Lyon')
  // AND: the inbox, read from an endpoint, no longer shows it
  await expect(waiting).toHaveCount(0)
  await expect(page.locator('#approvals-inbox')).toContainText('Nothing is waiting for you.')
  // ... with no document load
  expect(documents.loads()).toBe(0)

  // WHEN: a second claim arrives and she turns it down: a decision that writes no table
  const second = await page.request.post('/api/automations/manager-sign-off/webhook', {
    data: { title: 'Hotel in Lille', amount: 310 },
  })
  expect(second.status()).toBe(200)
  await page.goto('/approvals')
  const refused = page
    .locator('#approvals-inbox')
    .getByText('Approve the claim Hotel in Lille for 310 EUR?')
  await expect(refused).toBeVisible()
  const later = countDocumentLoads(page)
  await page.locator('#approvals-inbox').getByRole('button', { name: 'Turn down' }).click()

  // THEN: the inbox no longer shows it either, and the claim is not recorded
  await expect(refused).toHaveCount(0)
  await expect(page.locator('#recorded-claims')).not.toContainText('Hotel in Lille')
  expect(later.loads()).toBe(0)
}

/** APP-PAGES-WRITE-REFRESH-ACTIONS-009 */
async function expectAccountWriteRefreshesEndpointGrid(page: Page): Promise<void> {
  // GIVEN: the people page, its grid read from the directory endpoint
  await page.goto('/people')
  const grid = page.locator('#people-grid')
  await expect(grid).toContainText('ines.morel@atelier-brun.example')
  await expect(grid).not.toContainText('Ines Morel-Dupuis')
  const drawn = page.locator('#people-list')
  await expect(drawn).toContainText('Ines')
  const documents = countDocumentLoads(page)

  // WHEN: she changes her name with a button that declares no refresh
  await page.getByRole('button', { name: 'Sign with my full name' }).click()

  // THEN (control): the write was accepted
  await expect(page.getByText('Name changed')).toBeVisible()
  // AND: the grid shows her new name, with no document load
  await expect(grid).toContainText('Ines Morel-Dupuis')
  // ... and so does the list the server drew from the same endpoint
  await expect(drawn).toContainText('Ines Morel-Dupuis')
  expect(documents.loads()).toBe(0)
}

/** APP-PAGES-WRITE-REFRESH-ACTIONS-010 */
async function expectUploadRefreshesEndpointGrid(page: Page): Promise<void> {
  // GIVEN: the receipts page, its grid read from the bucket's endpoint, empty
  await page.goto('/receipts')
  const grid = page.locator('#receipts-grid')
  await expect(grid).toContainText('No receipt yet.')
  const documents = countDocumentLoads(page)

  // WHEN: she adds a receipt with the upload control, which declares no refresh
  await page.locator('#receipt-upload input[type="file"]').setInputFiles({
    name: 'taxi-lyon-84.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Taxi, Lyon Part-Dieu to the workshop: 84 EUR'),
  })

  // THEN (control): the file was stored
  await expect(page.getByText('Receipt stored')).toBeVisible()
  // AND: the grid lists it, with no document load
  await expect(grid).toContainText('taxi-lyon-84.txt')
  expect(documents.loads()).toBe(0)
}

/** APP-PAGES-WRITE-REFRESH-ACTIONS-011 */
async function expectWriteNamingNoTableRefreshesPageWithoutIsland(page: Page): Promise<void> {
  // GIVEN: the roster, a page holding no island: its list is drawn by the server
  await page.goto('/roster')
  await expect(page.locator('[data-island]')).toHaveCount(0)
  const roster = page.locator('#roster-list')
  await expect(roster).toContainText('Ines')
  await expect(roster).not.toContainText('Ines Morel-Dupuis')
  const documents = countDocumentLoads(page)

  // WHEN: she changes her name with a button that declares no refresh
  await page.getByRole('button', { name: 'Sign with my full name' }).click()

  // THEN (control): the write was accepted
  await expect(page.getByText('Name changed')).toBeVisible()
  // AND: the list the server drew shows her new name, with no document load
  await expect(roster).toContainText('Ines Morel-Dupuis')
  expect(documents.loads()).toBe(0)
}

/** APP-PAGES-WRITE-REFRESH-ACTIONS-012 */
async function expectAccountWriteRedrawsRecordPage(page: Page, userId: string): Promise<void> {
  // GIVEN: a claim Ines made, open on its own page, which names her
  const made = await page.request.post('/api/tables/claims/records', {
    data: { fields: { title: 'Taxi to the fair', claimant: userId } },
  })
  expect(made.status()).toBe(201)
  const { id } = (await made.json()) as { id: number | string }
  await page.goto(`/claims/${id}`)
  const claimant = page.locator('#claimant-line')
  await expect(claimant).toHaveText('Claimed by Ines')
  const documents = countDocumentLoads(page)

  // WHEN: she changes her name with a button that declares no refresh
  await page.getByRole('button', { name: 'Sign with my full name' }).click()

  // THEN (control): the write was accepted
  await expect(page.getByText('Name changed')).toBeVisible()
  // AND: the claim's page names her as she now signs, with no document load
  await expect(claimant).toHaveText('Claimed by Ines Morel-Dupuis')
  expect(documents.loads()).toBe(0)
}

/** APP-PAGES-WRITE-REFRESH-ACTIONS-013 */
async function expectRenamedReaderStillMovesInPlace(page: Page): Promise<void> {
  // GIVEN: the roster, whose link to the receipts moves in place
  await page.goto('/roster')
  const before = countDocumentLoads(page)
  await page.getByRole('link', { name: 'Receipts' }).click()
  await expect(page.locator('#receipts-grid')).toBeVisible()
  // (control) the move loads no document, so a load below is the rename's doing
  expect(before.loads(), 'the link does not move in place').toBe(0)
  await page.goto('/roster')
  await expect(page.locator('#roster-list')).toContainText('Ines')

  // WHEN: she changes her name, then follows the same link
  await page.getByRole('button', { name: 'Sign with my full name' }).click()
  await expect(page.getByText('Name changed')).toBeVisible()
  const documents = countDocumentLoads(page)
  await page.getByRole('link', { name: 'Receipts' }).click()

  // THEN: the receipts are drawn in place again: she is the same person with
  // the same rights, so nothing makes the browser load the document
  await expect(page).toHaveURL(/\/receipts$/)
  await expect(page.locator('#receipts-grid')).toBeVisible()
  expect(documents.loads(), 'a new display name made her another reader').toBe(0)
}

// ─── Specs ──────────────────────────────────────────────────────────────────

test.describe('US-PAGES-DATA-LOADING-WRITE-REFRESH-ACTIONS-AND-RELOAD: An action refreshes the page in place', () => {
  test(
    'APP-PAGES-WRITE-REFRESH-ACTIONS-001: a button whose call to a webhook ends with reload draws the run write in the main region in place, keeping the scroll position, with no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the oak kitchen's page, scrolled down to its Mark delivered button
      await startServerWithSchema(WORKSHOP_APP)
      // WHEN: the button runs the webhook, whose success reloads
      // THEN: the status line reads Delivered, the scroll position is the same, no document loaded
      await expectReloadRefreshesInPlace({ page, executeQuery })
    }
  )

  // The fallback: a page that cannot be drawn again in place is loaded as a document
  test(
    'APP-PAGES-WRITE-REFRESH-ACTIONS-002: when the page partial cannot be fetched, reload falls back to exactly one document load, which shows the run write',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the walnut library's page, whose partial requests fail
      await startServerWithSchema(WORKSHOP_APP)
      // WHEN: Mark delivered runs and reloads
      // THEN: one document load, showing Delivered
      await expectReloadFallsBackToOneDocumentLoad({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ACTIONS-003: a reload does not redraw a region holding unsaved input, keeping what was typed, and redraws it once that input is put back',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the oak kitchen's page, a new name typed in its form but not saved
      await startServerWithSchema(WORKSHOP_APP)
      // WHEN: Mark delivered runs and reloads
      // THEN: the typed name stays and the region waits; once the name is put back, it reads Delivered
      await expectUnsavedInputIsNotRedrawn({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ACTIONS-004: a webhook that answers before its run ends shows the record its run created in the list on the page, with no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the desk, its list of projects and a Plan a visit button whose webhook answers 202
      await startServerWithSchema(WORKSHOP_APP)
      // WHEN: a visit is planned
      // THEN: the list shows the visit the run created, no document loaded
      await expectEarlyAnswerStillRefreshes({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ACTIONS-006: a navigate after a webhook call draws the destination in place as soon as the answer arrives, with no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the desk, a button delivering the oak kitchen then moving to its page
      await startServerWithSchema(WORKSHOP_APP)
      // WHEN: it is pressed
      // THEN: the oak kitchen's page reads Delivered, drawn in place, asked for on the answer
      await expectNavigateStartsOnTheAnswer({ page, executeQuery })
    }
  )

  // DEC-1667 amendment 2, point 5
  test(
    'APP-PAGES-WRITE-REFRESH-ACTIONS-007: an automation button sends a mutation id, and the record its run creates shows in the list on the page with no refresh configured',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the desk, its list of projects and a Book a fitting automation button
      await startServerWithSchema(WORKSHOP_APP)
      // WHEN: the button is pressed
      // THEN: the press carries a mutation id, and the list shows the fitting the run created
      await expectAutomationButtonWriteReachesTheList({ page, executeQuery })
    }
  )

  // A grid reads itself again after one of its own row actions succeeds, whatever
  // the route answered: the templates' approval inboxes need no refresh line
  // (DEC-1674 amendment A2, point 5).
  test(
    'APP-PAGES-WRITE-REFRESH-ACTIONS-008: deciding a waiting run with a row action that declares no refresh removes it from the inbox read from the approvals endpoint, approved or turned down, with no document load',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the expense desk, an administrator signed in
      await startServerWithSchema(EXPENSE_DESK_APP)
      await createAuthenticatedAdmin({ email: 'ines.morel@atelier-brun.example' })

      // WHEN: she approves a waiting claim from the inbox
      // THEN: the inbox no longer shows it, and the page was not loaded again
      await expectApprovalDecisionRefreshesTheInbox(page)
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ACTIONS-009: a button that changes the reader’s account and declares no refresh shows her new name in a grid and in a server-drawn list read from the directory endpoint, with no document load',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the expense desk, Ines (an administrator) signed in
      await startServerWithSchema(EXPENSE_DESK_APP)
      await createAuthenticatedAdmin({ email: 'ines.morel@atelier-brun.example', name: 'Ines' })

      // WHEN: she changes her name with the button
      // THEN: the people grid shows it, and the page was not loaded again
      await expectAccountWriteRefreshesEndpointGrid(page)
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ACTIONS-010: a file added with an upload control that declares no refresh shows in a grid read from the bucket’s endpoint, with no document load',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the expense desk, Ines (an administrator) signed in
      await startServerWithSchema(EXPENSE_DESK_APP)
      await createAuthenticatedAdmin({ email: 'ines.morel@atelier-brun.example', name: 'Ines' })

      // WHEN: she adds a receipt with the upload control
      // THEN: the receipts grid lists it, and the page was not loaded again
      await expectUploadRefreshesEndpointGrid(page)
    }
  )

  // DEC-1667 amendment 5, point 5: a page holding no island loads no write
  // runtime, so the page's navigation draws its server-drawn parts again.
  test(
    'APP-PAGES-WRITE-REFRESH-ACTIONS-011: on a page holding no island, a button that changes the reader’s account and declares no refresh shows her new name in the list the server drew from the directory endpoint, with no document load',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the expense desk, Ines (an administrator) signed in
      await startServerWithSchema(EXPENSE_DESK_APP)
      await createAuthenticatedAdmin({ email: 'ines.morel@atelier-brun.example', name: 'Ines' })

      // WHEN: she changes her name from the roster, a page with no island
      // THEN: the roster shows it, and the page was not loaded again
      await expectWriteNamingNoTableRefreshesPageWithoutIsland(page)
    }
  )

  // DEC-1667 amendment 5, point 5: a write that names no table and says it is
  // incomplete draws a record's own page again.
  test(
    'APP-PAGES-WRITE-REFRESH-ACTIONS-012: a button that changes the reader’s account on a record’s own page shows her new name in the text the server drew from the record, with no document load',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the expense desk, Ines (an administrator) signed in
      await startServerWithSchema(EXPENSE_DESK_APP)
      const { user } = await createAuthenticatedAdmin({
        email: 'ines.morel@atelier-brun.example',
        name: 'Ines',
      })

      // WHEN: she changes her name from the page of a claim she made
      // THEN: the claim names her as she now signs, and the page was not loaded again
      await expectAccountWriteRedrawsRecordPage(page, user.id)
    }
  )

  // DEC-1667 amendment 5, point 2: the key naming the reader is not made of
  // her display name.
  test(
    'APP-PAGES-WRITE-REFRESH-ACTIONS-013: after the reader changes her own display name, her next move to another page of the app is drawn in place, with no document load',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the expense desk, Ines (an administrator) signed in
      await startServerWithSchema(EXPENSE_DESK_APP)
      await createAuthenticatedAdmin({ email: 'ines.morel@atelier-brun.example', name: 'Ines' })

      // WHEN: she changes her name, then follows a link to the receipts
      // THEN: the receipts are drawn in place
      await expectRenamedReaderStillMovesInPlace(page)
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-ACTIONS-REGRESSION: a delivery day at the workshop, every button refreshes the page in place, keeps what the person was doing, and moves on at once',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      await startServerWithSchema(WORKSHOP_APP)
      const workshop = { page, executeQuery }
      // The expense desk's steps each begin with Ines signing by her first name alone.
      const ines = { id: '' }
      const signAs = async (name: string): Promise<void> => {
        const renamed = await page.request.post('/api/auth/update-user', { data: { name } })
        expect(renamed.status()).toBe(200)
      }

      await test.step('APP-PAGES-WRITE-REFRESH-ACTIONS-001: reload refreshes in place, keeping the scroll', async () => {
        await expectReloadRefreshesInPlace(workshop)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ACTIONS-002: without a partial, reload loads the document once', async () => {
        await expectReloadFallsBackToOneDocumentLoad(workshop)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ACTIONS-003: unsaved input is not redrawn', async () => {
        await expectUnsavedInputIsNotRedrawn(workshop)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ACTIONS-004: an early answer still refreshes the list', async () => {
        await expectEarlyAnswerStillRefreshes(workshop)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ACTIONS-006: navigate draws the destination on the answer', async () => {
        await expectNavigateStartsOnTheAnswer(workshop)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ACTIONS-007: an automation button write reaches the list beside it', async () => {
        await expectAutomationButtonWriteReachesTheList(workshop)
      })

      // Another app (an approvals inbox): a reboot step
      await test.step('APP-PAGES-WRITE-REFRESH-ACTIONS-008: a decided run leaves the inbox with no refresh declared', async () => {
        await startServerWithSchema(EXPENSE_DESK_APP, { freshDatabase: true })
        const { user } = await createAuthenticatedAdmin({
          email: 'ines.morel@atelier-brun.example',
          name: 'Ines',
        })
        ines.id = user.id
        await expectApprovalDecisionRefreshesTheInbox(page)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ACTIONS-009: an account write refreshes what reads the directory endpoint', async () => {
        await expectAccountWriteRefreshesEndpointGrid(page)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ACTIONS-010: an upload refreshes the grid reading the bucket endpoint', async () => {
        await expectUploadRefreshesEndpointGrid(page)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ACTIONS-011: an account write refreshes a page holding no island', async () => {
        await signAs('Ines')
        await expectWriteNamingNoTableRefreshesPageWithoutIsland(page)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ACTIONS-012: an account write redraws a record’s own page', async () => {
        await signAs('Ines')
        await expectAccountWriteRedrawsRecordPage(page, ines.id)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-ACTIONS-013: a renamed reader still moves in place', async () => {
        await signAs('Ines')
        await expectRenamedReaderStillMovesInPlace(page)
      })
    }
  )
})
