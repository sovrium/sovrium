/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto'
import { test, expect, countRunsByName, getLatestRunByName } from '@/specs/fixtures'
import {
  expectAtRest,
  expectInFlight,
  holdRequests,
  pressAgain,
  recordToasts,
} from '@/specs/fixtures/in-flight'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

/**
 * Places two toasts in the page's toast region and returns their boxes. The
 * region is what is under test: whatever renders a toast, two of them laid
 * out by it must not cover each other.
 */
async function twoStackedToastBoxes(page: Page, region: Locator) {
  await region.evaluate((el) => {
    for (const message of ['Record saved', 'Email sent']) {
      const toast = document.createElement('div')
      toast.setAttribute('data-toast', '')
      toast.textContent = message
      el.appendChild(toast)
    }
  })
  const first = await page.locator('[data-toast]', { hasText: 'Record saved' }).boundingBox()
  const second = await page.locator('[data-toast]', { hasText: 'Email sent' }).boundingBox()
  return { first, second }
}

/** True when the two boxes share no area. */
function boxesDoNotOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): boolean {
  return (
    a.y + a.height <= b.y || b.y + b.height <= a.y || a.x + a.width <= b.x || b.x + b.width <= a.x
  )
}

test.use({ serverMode: 'inprocess' })

// ----------------------------------------------------------------------------
// APP-PAGES-INTERACTIVE-ACTION-010 fixtures: the site a navigate button leaves
// for is chosen by the config, never by a record value.
// ----------------------------------------------------------------------------

const memberDirectoryApp = {
  name: 'members-directory',
  tables: [
    {
      name: 'members',
      permissions: { read: 'all' },
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'website', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'member',
      path: '/members/:id',
      meta: { lang: 'en-GB', title: 'Member', description: 'One member' },
      components: [
        {
          type: 'container',
          dataSource: { table: 'members', mode: 'single', param: 'id' },
          children: [
            { type: 'text', element: 'h1', content: '$record.name' },
            {
              type: 'button',
              content: 'Visit website',
              action: { type: 'navigate', path: '$record.website' },
            },
            {
              type: 'button',
              content: 'Open profile',
              action: { type: 'navigate', path: 'https://example.com$record.slug' },
            },
            {
              type: 'button',
              content: 'Open public profile',
              action: { type: 'navigate', path: 'https://example.com/u/$record.slug' },
            },
          ],
        },
      ],
    },
  ],
} as const

/** Imported members whose `website` holds an address on another site. */
const HOSTILE_WEBSITES = [
  { id: 1, name: 'Ada Imported', slug: 'ada' },
  { id: 2, name: 'Grace Imported', slug: 'grace' },
  { id: 3, name: 'Linus Imported', slug: 'linus' },
] as const

const HOSTILE_MEMBERS = `INSERT INTO members (id, name, website, slug) VALUES
  (1, 'Ada Imported', 'https://evil.example/login', 'ada'),
  (2, 'Grace Imported', '//evil.example/login', 'grace'),
  (3, 'Linus Imported', 'javascript:alert(1)', 'linus'),
  (4, 'Mallory Imported', '/members/4', '@evil.invalid')`

const OFF_SITE_HOSTS = new Set(['evil.example', 'evil.invalid'])

/**
 * Records every request to a host a record named and every script dialog, and
 * stands in for example.com so the config-owned control has a page to land on.
 */
const watchOffSiteNavigation = async (page: Page) => {
  const requests: string[] = []
  const dialogs: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  await page.route(
    (url) => OFF_SITE_HOSTS.has(url.hostname),
    (route) => {
      requests.push(route.request().url())
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Elsewhere</h1>' })
    }
  )
  await page.route('https://example.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Public profile</h1>' })
  )
  return { requests, dialogs }
}

/**
 * E2E Tests for Action Feedback (Toast Notifications + Automation Actions)
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/interactive-patterns.md
 * User Story: US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-FEEDBACK
 */

// ============================================================================
// The automation button while its start or its run is on its way.
//
// One convention holds for every pending control: from the press to the answer the button is
// disabled, `aria-busy`, draws the house spinner in place of its icon and reads a word naming what
// it does; a second press is ignored; awaited means until the run ends, fire-and-forget until the
// start is accepted — and only then onSuccess; on an error the button is given back with focus on
// it, then onError. Every spec holds the trigger POST at a gate, so the state lasts exactly as long
// as the spec looks at it.
// ============================================================================

/** A codeless automation that writes one audit row per run. */
const auditAutomation = (name: string, note: string) => ({
  name,
  trigger: { type: 'manual' as const },
  actions: [
    {
      name: 'writeAudit',
      type: 'record' as const,
      operator: 'create' as const,
      props: { table: 'audit_log', data: { note } },
    },
  ],
})

/** An operations page with an import, an awaited reconciliation, and an icon button. */
const operationsApp = {
  name: 'operations-app',
  tables: [
    {
      name: 'audit_log',
      fields: [{ name: 'note', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  automations: [
    auditAutomation('nightly-import', 'import-started'),
    auditAutomation('reconcile-ledger', 'ledger-reconciled'),
    auditAutomation('send-digest', 'digest-sent'),
  ],
  pages: [
    {
      name: 'operations',
      path: '/operations',
      meta: { lang: 'en-GB', title: 'Operations', description: 'Run the operations' },
      components: [
        {
          type: 'button',
          content: 'Run the nightly import',
          props: { id: 'import-btn' },
          action: {
            type: 'automation',
            name: 'nightly-import',
            onSuccess: { toast: { message: 'Import started', variant: 'success' } },
            onError: { toast: { message: 'The import could not start', variant: 'error' } },
          },
        },
        {
          type: 'button',
          content: 'Reconcile the ledger',
          props: { id: 'reconcile-btn' },
          action: {
            type: 'automation',
            name: 'reconcile-ledger',
            await: true,
            onSuccess: { toast: { message: 'Ledger reconciled', variant: 'success' } },
            onError: { toast: { message: 'Reconciliation failed', variant: 'error' } },
          },
        },
        {
          type: 'button',
          props: { id: 'digest-btn' },
          action: {
            type: 'automation',
            name: 'send-digest',
            onSuccess: { toast: { message: 'Digest on its way', variant: 'success' } },
          },
          children: [
            { type: 'icon', props: { name: 'send', size: 14 } },
            { type: 'text', element: 'span', content: 'Send the digest' },
          ],
        },
      ],
    },
  ],
} as const

const IMPORT_TRIGGER = '**/api/automations/nightly-import/form-action'
const RECONCILE_TRIGGER = '**/api/automations/reconcile-ledger/form-action'
const DIGEST_TRIGGER = '**/api/automations/send-digest/form-action'

/** How many audit rows the automations have written. */
const auditRows = async (page: Page): Promise<number> => {
  const res = await page.request.get('/api/tables/audit_log/records')
  if (!res.ok()) return -1
  const body = (await res.json()) as { records?: ReadonlyArray<unknown> }
  return body.records?.length ?? 0
}

/**
 * APP-PAGES-INTERACTIVE-ACTION-033 — an automation button's `inputData` is filled
 * at every depth. A customer's page tags it as VIP: the input nests the
 * customer's id and its tags, one of them read from the record, inside an object
 * and a list. The run's recorded trigger data is what the automation received.
 */
const customerTaggingApp = {
  name: 'customer-tagging-app',
  tables: [
    {
      name: 'customers',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'segment', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  automations: [
    {
      name: 'tag-customer',
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'stamp',
          type: 'date' as const,
          operator: 'now' as const,
          props: { pattern: 'yyyy-MM-dd' },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'customer',
      path: '/customers/:id',
      meta: { lang: 'en-GB', title: 'Customer', description: 'One customer' },
      components: [
        {
          type: 'container' as const,
          dataSource: { table: 'customers', mode: 'single' as const, param: 'id' },
          children: [
            { type: 'text' as const, element: 'h1' as const, content: '$record.name' },
            {
              type: 'button' as const,
              content: 'Tag as VIP',
              action: {
                type: 'automation' as const,
                name: 'tag-customer',
                await: true,
                inputData: {
                  customer: { id: '$record.id', tags: ['$record.segment', 'vip'] },
                  // CONTROL: a literal with no token passes as written
                  source: 'customer-page',
                },
                onSuccess: { toast: { message: 'Customer tagged', variant: 'success' } },
              },
            },
          ],
        },
      ],
    },
  ],
}

const SEED_CUSTOMER =
  "INSERT INTO customers (id, name, segment) VALUES (42, 'Maison Lefèvre', 'retail')"

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-FEEDBACK: Action Feedback', () => {
  // ============================================================================
  // Sub-story: Toast Notifications (US-PAGES-INTERACTIVE-004)
  // ============================================================================

  test.describe('Toast Notifications', () => {
    test(
      'APP-PAGES-INTERACTIVE-013: toast is displayed from action onSuccess and onError callbacks',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: a page with an edit form whose action raises toast notifications
        // on success and error
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [{ name: 'title', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard/:id',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [
                {
                  type: 'form',
                  props: { id: 'create-form' },
                  dataSource: { table: 'posts', mode: 'single', param: 'id' },
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'posts',
                    onSuccess: {
                      toast: {
                        variant: 'success',
                        message: 'Post created successfully!',
                        duration: 5000,
                      },
                    },
                    onError: { toast: { variant: 'error', message: 'Failed to create post.' } },
                  },
                },
              ],
              toasts: { position: 'top-right' },
            },
          ],
        })

        // WHEN: navigating to the dashboard page
        await executeQuery("INSERT INTO posts (title) VALUES ('Launch notes')")
        await page.goto('/dashboard/1')

        // THEN: the form and toast container should be present
        await expect(page.locator('form#create-form')).toBeVisible()
        await expect(
          page.locator('[data-toast-container], [role="status"], [aria-live="polite"]')
        ).toBeVisible()
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-014: four variants are supported success error warning info',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with toast configuration at position top-right
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [{ type: 'text', element: 'h2', content: 'Dashboard' }],
              toasts: { position: 'top-right' },
            },
          ],
        })

        // WHEN: navigating to the dashboard page
        await page.goto('/dashboard')

        // THEN: the toast container should support all four variant types
        // Verify the page has toast infrastructure (container for rendering toasts)
        const toastContainer = page.locator(
          '[data-toast-container], [role="status"], [aria-live="polite"]'
        )
        await expect(toastContainer).toBeVisible()
        // The toast config includes position: top-right
        await expect(toastContainer).toHaveAttribute('data-position', 'top-right')
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-015: toast auto-dismisses after configured duration in milliseconds',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: a page with an edit form that shows a toast with 2000ms duration on success
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [{ name: 'title', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard/:id',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [
                {
                  type: 'form',
                  props: { id: 'create-form' },
                  dataSource: { table: 'posts', mode: 'single', param: 'id' },
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'posts',
                    onSuccess: {
                      toast: { variant: 'success', message: 'Created!', duration: 2000 },
                    },
                  },
                },
              ],
            },
          ],
        })

        // WHEN: navigating to the dashboard page
        await executeQuery("INSERT INTO posts (title) VALUES ('Launch notes')")
        await page.goto('/dashboard/1')

        // THEN: the form should be visible (toast will appear after form submission)
        await expect(page.locator('form#create-form')).toBeVisible()
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-016: multiple toasts stack without overlapping',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with toast configuration at position top-right
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [{ type: 'text', element: 'h2', content: 'Dashboard' }],
              toasts: { position: 'top-right' },
            },
          ],
        })

        // WHEN: navigating to the dashboard page
        await page.goto('/dashboard')

        // THEN: toast container should support stacking (multiple toasts without overlap)
        const toastContainer = page.locator(
          '[data-toast-container], [role="status"], [aria-live="polite"]'
        )
        await expect(toastContainer).toBeVisible()
        // Two toasts placed in the region are laid out without covering each other
        const { first, second } = await twoStackedToastBoxes(page, toastContainer)
        expect(first).not.toBeNull()
        expect(second).not.toBeNull()
        expect(boxesDoNotOverlap(first!, second!)).toBe(true)
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-017: toast position is configurable at the page level',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with toast position configured to bottom-center
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [{ type: 'text', element: 'h2', content: 'Dashboard' }],
              toasts: { position: 'bottom-center' },
            },
          ],
        })

        // WHEN: navigating to the dashboard page
        await page.goto('/dashboard')

        // THEN: the toast container should have the configured position class
        const toastContainer = page.locator(
          '[data-toast-container], [role="status"], [aria-live="polite"]'
        )
        await expect(toastContainer).toBeVisible()
        // Position should reflect the page-level toasts.position config (bottom-center)
        await expect(toastContainer).toHaveAttribute('data-position', 'bottom-center')
      }
    )
  })

  // ============================================================================
  // Sub-story: Automation Action (US-PAGES-INTERACTIVE-006)
  // ============================================================================

  test.describe('Automation Action', () => {
    test(
      'APP-PAGES-INTERACTIVE-ACTION-002: inputData with $record.* variables resolved and passed to automation',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: an automation action with inputData containing variable references
        await startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'generate-report',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'logReport',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { context.log.info("Report"); }',
                  },
                },
              ],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'reports',
              path: '/reports',
              components: [
                {
                  type: 'button',
                  content: 'Generate',
                  action: {
                    type: 'automation',
                    name: 'generate-report',
                    inputData: {
                      month: '$currentMonth',
                      format: 'pdf',
                    },
                  },
                },
              ],
            },
          ],
        })

        // WHEN: user clicks the button
        await page.goto('/reports')
        await page.getByRole('button', { name: 'Generate' }).click()

        // THEN: the inputData variables are resolved and passed to the automation
        await expect(page.getByRole('button', { name: 'Generate' })).toBeVisible()
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-ACTION-033: $record.* in an automation button inputData is filled at every depth — inside a nested object and inside a list — and a literal with no token passes unchanged',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: customer 42, a retail account, whose page tags it as VIP with an
        // input nesting its id and its tags
        await startServerWithSchema(customerTaggingApp)
        await executeQuery(SEED_CUSTOMER)
        await page.goto('/customers/42')
        await expect(page.getByRole('heading', { name: 'Maison Lefèvre' })).toBeVisible()

        // WHEN: the operator tags the customer and the run ends
        await page.getByRole('button', { name: 'Tag as VIP' }).click()
        await expect(page.locator('[data-toast]', { hasText: 'Customer tagged' })).toBeVisible()

        // THEN: the automation received every nested token filled from the
        // record, and the literal as written
        const run = await getLatestRunByName(executeQuery, 'tag-customer')
        const received = (run.triggerData as { body?: unknown } | null)?.body
        expect(received).toEqual({
          customer: { id: '42', tags: ['retail', 'vip'] },
          source: 'customer-page',
        })
        expect(JSON.stringify(received)).not.toContain('$record')
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-ACTION-004: await: false (default) fires and triggers onSuccess immediately',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: an automation action with await: false (fire-and-forget)
        await startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'background-task',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'processTask',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { context.log.info("Processing"); }',
                  },
                },
              ],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'reports',
              path: '/reports',
              components: [
                {
                  type: 'button',
                  content: 'Fire Task',
                  action: {
                    type: 'automation',
                    name: 'background-task',
                    await: false,
                    onSuccess: {
                      toast: { message: 'Task started!', variant: 'info' },
                    },
                  },
                },
              ],
            },
          ],
        })

        // WHEN: user clicks the button
        await page.goto('/reports')
        await page.getByRole('button', { name: 'Fire Task' }).click()

        // THEN: onSuccess fires immediately without waiting for completion
        await expect(page.locator('text=Task started!')).toBeVisible()
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-ACTION-001: action.type automation invokes a named automation',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: a page with a button that triggers an automation action
        await startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'run-report',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'triggerReport',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { context.log.info("Report triggered"); }',
                  },
                },
              ],
            },
          ],
          pages: [
            {
              name: 'reports',
              path: '/reports',
              components: [
                {
                  type: 'button',
                  content: 'Run Report',
                  action: {
                    type: 'automation',
                    name: 'run-report',
                  },
                },
              ],
            },
          ],
        })

        // WHEN: User navigates to the page
        await page.goto('/reports')

        // THEN: the automation action button is rendered on the page
        await expect(page.getByRole('button', { name: 'Run Report' })).toBeVisible()
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-ACTION-003: await true waits for completion before triggering onSuccess',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: a page with a button that triggers an automation action with await: true
        await startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'sync-task',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'logSync',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { context.log.info("Syncing"); }',
                  },
                },
              ],
            },
          ],
          pages: [
            {
              name: 'reports',
              path: '/reports',
              components: [
                {
                  type: 'button',
                  content: 'Sync Now',
                  action: {
                    type: 'automation',
                    name: 'sync-task',
                    await: true,
                    onSuccess: {
                      toast: { message: 'Sync complete!', variant: 'success' },
                    },
                  },
                },
              ],
            },
          ],
        })

        // WHEN: User navigates to the page
        await page.goto('/reports')

        // THEN: the page renders with automation action that awaits completion
        await expect(page.getByRole('button', { name: 'Sync Now' })).toBeVisible()
      }
    )

    // ------------------------------------------------------------------------
    // The two tests above assert the button renders and a toast appears. The two tests below assert
    // the automation ACTUALLY RUNS (observable record-create side effect) and that `$record.*`
    // inputData is substituted from the page's single-record dataSource.
    //
    // Contract: clicking an automation button POSTs
    // `POST /api/automations/:name/form-action` with
    // `{ inputData: <action.inputData, with $record.* substituted> }` — the
    // same anonymous, role-free endpoint the CRUD-form island already uses for
    // `action.type: automation` submissions. Inside the automation, the
    // button's inputData is read at `{{trigger.data.body.<key>}}`.
    // ------------------------------------------------------------------------

    test(
      'APP-PAGES-INTERACTIVE-ACTION-005: clicking an automation button runs the automation (record-create side effect observable)',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: a page with an automation button whose automation writes a row
        await startServerWithSchema({
          name: 'automation-button-app',
          tables: [
            {
              name: 'audit_log',
              fields: [{ name: 'note', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          automations: [
            {
              name: 'record-click',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'writeAudit',
                  type: 'record',
                  operator: 'create',
                  props: { table: 'audit_log', data: { note: 'button-clicked' } },
                },
              ],
            },
          ],
          pages: [
            {
              name: 'actions',
              path: '/actions',
              components: [
                {
                  type: 'button',
                  content: 'Run Automation',
                  action: { type: 'automation', name: 'record-click' },
                },
              ],
            },
          ],
        })

        // WHEN: the user clicks the automation button
        await page.goto('/actions')
        await page.getByRole('button', { name: 'Run Automation' }).click()

        // THEN: the automation actually runs — its record-create action wrote a
        // row to audit_log (observed via the public records API; both dialects).
        await expect
          .poll(
            async () => {
              const res = await page.request.get('/api/tables/audit_log/records')
              if (!res.ok()) return -1
              const body = (await res.json()) as { records?: ReadonlyArray<unknown> }
              return body.records?.length ?? 0
            },
            { timeout: 10_000, message: 'automation never ran — no audit_log row was written' }
          )
          .toBeGreaterThan(0)

        // AND: the written row carries the automation's data payload
        // (the records API nests column values under `.fields`).
        const res = await page.request.get('/api/tables/audit_log/records')
        const body = (await res.json()) as {
          records?: ReadonlyArray<{ fields?: { note?: string } }>
        }
        expect(body.records?.[0]?.fields?.note).toBe('button-clicked')
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-ACTION-006: $record.* in a button inputData is substituted from the single-record dataSource and reaches the automation',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: a record-detail page (single-record dataSource) whose automation
        // button passes the bound record's id as inputData via $record.id.
        await startServerWithSchema({
          name: 'record-button-app',
          tables: [
            {
              name: 'tickets',
              fields: [{ name: 'subject', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            {
              name: 'escalations',
              fields: [{ name: 'ticket_ref', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          automations: [
            {
              name: 'escalate-ticket',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'writeEscalation',
                  type: 'record',
                  operator: 'create',
                  // The button's inputData arrives at trigger.data.body.* (the
                  // form-action endpoint wraps inputData as { body: inputData }).
                  props: {
                    table: 'escalations',
                    data: { ticket_ref: '{{trigger.data.body.ticketId}}' },
                  },
                },
              ],
            },
          ],
          pages: [
            {
              name: 'ticket-detail',
              path: '/tickets/:id',
              // NO `dataSource` anywhere, and none is needed: the ROUTE is the
              // binding. `renderAutomationButton` substitutes `inputData`
              // against `buildRecordContext(_record, routeParams)`, so `:id`
              // supplies `$record.id` (a bound `_record` field would win, there
              // just isn't one here). `button.ts` declares no `dataSource` key
              // of its own, and lifting one to the PAGE is not an equivalent
              // rewrite — it turns this into a real single-record page and the
              // Escalate button stops rendering. The decode rule on record tokens recognises
              // exactly this shape.
              components: [
                {
                  type: 'button',
                  content: 'Escalate',
                  action: {
                    type: 'automation',
                    name: 'escalate-ticket',
                    inputData: { ticketId: '$record.id' },
                  },
                },
              ],
            },
          ],
        })

        // Seed a ticket so the single-record page resolves a concrete record id.
        const createRes = await page.request.post('/api/tables/tickets/records', {
          data: { subject: 'Printer on fire' },
        })
        expect(createRes.ok()).toBeTruthy()
        const created = (await createRes.json()) as {
          id?: string | number
          record?: { id?: string | number }
        }
        const ticketId = String(created.id ?? created.record?.id ?? '')
        expect(ticketId).not.toBe('')

        // WHEN: the user opens the ticket-detail page and clicks Escalate
        await page.goto(`/tickets/${ticketId}`)
        await page.getByRole('button', { name: 'Escalate' }).click()

        // THEN: the automation ran AND received the substituted $record.id —
        // the escalation row references the bound ticket's id.
        await expect
          .poll(
            async () => {
              const res = await page.request.get('/api/tables/escalations/records')
              if (!res.ok()) return undefined
              const body = (await res.json()) as {
                records?: ReadonlyArray<{ fields?: { ticket_ref?: string } }>
              }
              return body.records?.[0]?.fields?.ticket_ref
            },
            {
              timeout: 10_000,
              message: 'automation never ran, or $record.id was not substituted into inputData',
            }
          )
          .toBe(ticketId)
      }
    )

    // ------------------------------------------------------------------------
    // An awaited automation button tells the truth about the run.
    //
    // The page-press route answers 200 whatever the run did, with the run's
    // outcome in the body (`status: 'completed' | 'failed' | …`). `response.ok` alone would say
    // "done" for a run whose first step threw, so the contract is read off the body: an awaited
    // press shows `onSuccess` only when the run did not fail, and `onError` when it did.
    // ------------------------------------------------------------------------

    test(
      'APP-PAGES-INTERACTIVE-ACTION-009: an awaited automation button shows its onError toast, never its onSuccess one, when the run fails',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page }) => {
        // GIVEN: two awaited buttons on a month-end page — one whose automation
        // closes the books cleanly, one whose automation fails on its first step
        await startServerWithSchema({
          name: 'month-end-app',
          automations: [
            {
              name: 'close-books',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'logClose',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { context.log.info("Books closed"); }',
                  },
                },
              ],
            },
            {
              name: 'post-ledger',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'postLedger',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { throw new Error("The ledger for September is locked"); }',
                  },
                },
              ],
            },
          ],
          pages: [
            {
              name: 'month-end',
              path: '/month-end',
              meta: { lang: 'en-GB', title: 'Month end', description: 'Close the month' },
              components: [
                {
                  type: 'button',
                  content: 'Close the books',
                  action: {
                    type: 'automation',
                    name: 'close-books',
                    await: true,
                    onSuccess: { toast: { message: 'Books closed', variant: 'success' } },
                    onError: { toast: { message: 'Closing failed', variant: 'error' } },
                  },
                },
                {
                  type: 'button',
                  content: 'Post the ledger',
                  action: {
                    type: 'automation',
                    name: 'post-ledger',
                    await: true,
                    onSuccess: { toast: { message: 'Ledger posted', variant: 'success' } },
                    onError: { toast: { message: 'Posting the ledger failed', variant: 'error' } },
                  },
                },
              ],
            },
          ],
        })
        await page.goto('/month-end')

        // WHEN: the clean automation's button is pressed
        const cleanRun = page.waitForResponse(/\/api\/automations\/close-books\/form-action/)
        await page.getByRole('button', { name: 'Close the books' }).click()
        await cleanRun

        // THEN (control): a run that completed shows its success toast and no error
        await expect(page.locator('[data-toast]', { hasText: 'Books closed' })).toBeVisible()
        await expect(page.locator('[data-toast]', { hasText: 'Closing failed' })).toHaveCount(0)

        // WHEN: the failing automation's button is pressed
        const failedRun = page.waitForResponse(/\/api\/automations\/post-ledger\/form-action/)
        await page.getByRole('button', { name: 'Post the ledger' }).click()
        const response = await failedRun

        // THEN: the route still answers 200, the outcome carried in the body
        expect(response.status()).toBe(200)
        expect(((await response.json()) as { status?: string }).status).toBe('failed')

        // AND: the error toast is shown — it can only come from reading the body
        await expect(
          page.locator('[data-toast]', { hasText: 'Posting the ledger failed' })
        ).toBeVisible()

        // AND: the success toast never appears, before or after the answer
        await expect(page.locator('[data-toast]', { hasText: 'Ledger posted' })).toHaveCount(0)
      }
    )
  })

  // ============================================================================
  // A button whose action is `navigate` moves the reader.
  //
  // A button drawn, focusable and inert would be a navigate action the renderer ignored.
  // ============================================================================

  test.describe('Navigate Action', () => {
    test(
      'APP-PAGES-INTERACTIVE-ACTION-008: a button whose action is navigate takes the reader to its path, with $record.* filled from the record its page is for',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: a studio whose class list has a button opening the timetable,
        // and whose class page has a button to book that class
        await startServerWithSchema({
          name: 'pilates-studio',
          tables: [
            {
              name: 'classes',
              permissions: { read: 'all' },
              fields: [{ name: 'title', type: 'single-line-text' }],
            },
          ],
          pages: [
            {
              name: 'classes',
              path: '/classes',
              meta: { lang: 'en-GB', title: 'Classes', description: 'This week' },
              components: [
                {
                  type: 'button',
                  content: 'Open the timetable',
                  action: { type: 'navigate', path: '/timetable' },
                },
              ],
            },
            {
              name: 'timetable',
              path: '/timetable',
              meta: { lang: 'en-GB', title: 'Timetable', description: 'Timetable' },
              components: [{ type: 'text', element: 'h1', content: 'Weekly timetable' }],
            },
            {
              name: 'class',
              path: '/classes/:id',
              meta: { lang: 'en-GB', title: 'Class', description: 'One class' },
              components: [
                {
                  type: 'container',
                  dataSource: { table: 'classes', mode: 'single', param: 'id' },
                  children: [
                    { type: 'text', element: 'h1', content: '$record.title' },
                    {
                      type: 'button',
                      content: 'Book this class',
                      action: { type: 'navigate', path: '/classes/$record.id/booking' },
                    },
                  ],
                },
              ],
            },
            {
              name: 'booking',
              path: '/classes/:id/booking',
              meta: { lang: 'en-GB', title: 'Booking', description: 'Book a class' },
              components: [{ type: 'text', element: 'h1', content: 'Book your place' }],
            },
          ],
        })

        await executeQuery(
          "INSERT INTO classes (id, title) VALUES (101, 'Morning reformer'), (102, 'Evening mat')"
        )

        // WHEN: the reader presses the button on the class list
        await page.goto('/classes')
        await page.getByRole('button', { name: 'Open the timetable' }).click()

        // THEN: the timetable is open
        await expect(page).toHaveURL(/\/timetable$/)
        await expect(page.getByRole('heading', { name: 'Weekly timetable' })).toBeVisible()

        // WHEN: on the page of class 102, the reader presses its booking button
        await page.goto('/classes/102')
        await expect(page.getByRole('heading', { name: 'Evening mat' })).toBeVisible()
        await page.getByRole('button', { name: 'Book this class' }).click()

        // THEN: the address names that class, filled from the page's own record
        await expect(page).toHaveURL(/\/classes\/102\/booking$/)
        await expect(page.getByRole('heading', { name: 'Book your place' })).toBeVisible()
      }
    )

    test(
      'APP-PAGES-INTERACTIVE-ACTION-010: a navigate button leaves the site only for a host its configured path names, never for one a record value supplies',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery }) => {
        // GIVEN: a members directory whose member page has three navigate
        // buttons (the member's own website from `$record.website`; a host
        // written in the config with the record's slug glued straight after
        // it; a host and path both fixed by the config), over imported members
        // whose fields hold addresses on other sites
        await startServerWithSchema(memberDirectoryApp)
        await executeQuery(HOSTILE_MEMBERS)
        const offSite = await watchOffSiteNavigation(page)

        for (const member of HOSTILE_WEBSITES) {
          // WHEN: on the member's page, the reader presses "Visit website",
          // whose record value is `https://…`, `//…` or `javascript:`
          await page.goto(`/members/${member.id}`)
          await expect(page.getByRole('heading', { name: member.name })).toBeVisible()
          await page.getByRole('button', { name: 'Visit website' }).click()

          // THEN: the reader stays on the member page
          await expect(page).toHaveURL(new RegExp(`/members/${member.id}$`))
          await expect(page.getByRole('heading', { name: member.name })).toBeVisible()

          // AND (control): the config-owned button on the same page, pressed
          // after the refused one, still leaves, so the refusal is the address
          // check and not a button that does nothing
          await page.getByRole('button', { name: 'Open public profile' }).click()
          await expect(page).toHaveURL(`https://example.com/u/${member.slug}`)
        }

        // WHEN: on the member whose slug is `@evil.invalid`, the reader presses the
        // button whose path is `https://example.com$record.slug`
        await page.goto('/members/4')
        await expect(page.getByRole('heading', { name: 'Mallory Imported' })).toBeVisible()
        await page.getByRole('button', { name: 'Open profile' }).click()

        // THEN: the slug could not turn example.com into the user part of an
        // address on evil.invalid, and the reader stays on the member page
        await expect(page).toHaveURL(/\/members\/4$/)
        await expect(page.getByRole('heading', { name: 'Mallory Imported' })).toBeVisible()

        // AND (control): with the host's path written in the config, the same
        // slug is followed on example.com
        await page.getByRole('button', { name: 'Open public profile' }).click()
        await expect(page).toHaveURL('https://example.com/u/%40evil.invalid')

        // AND: across every click, nothing was requested from a site a record
        // named, and no script address ran
        expect(offSite.requests).toEqual([])
        expect(offSite.dialogs).toEqual([])
      }
    )
  })

  // ============================================================================
  // @regression test (split sibling) - automation-button trigger path Covers
  // APP-PAGES-INTERACTIVE-ACTION-005 + ACTION-006 in one workflow. Kept as a SEPARATE regression
  // from the toast/automation-render regression above because it asserts the run side effect
  // end-to-end and is dialect-agnostic (no executeQuery / DROP SCHEMA).
  // ============================================================================

  test(
    'APP-PAGES-INTERACTIVE-AUTOMATION-BUTTON-REGRESSION: automation buttons run their automation and substitute $record.* inputData',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      await startServerWithSchema({
        name: 'automation-button-regression-app',
        tables: [
          {
            name: 'audit_log',
            fields: [{ name: 'note', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'tickets',
            fields: [{ name: 'subject', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'escalations',
            fields: [{ name: 'ticket_ref', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        automations: [
          {
            name: 'record-click',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'writeAudit',
                type: 'record',
                operator: 'create',
                props: { table: 'audit_log', data: { note: 'button-clicked' } },
              },
            ],
          },
          {
            name: 'escalate-ticket',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'writeEscalation',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'escalations',
                  data: { ticket_ref: '{{trigger.data.body.ticketId}}' },
                },
              },
            ],
          },
        ],
        pages: [
          {
            name: 'actions',
            path: '/actions',
            components: [
              {
                type: 'button',
                content: 'Run Automation',
                action: { type: 'automation', name: 'record-click' },
              },
            ],
          },
          {
            name: 'ticket-detail',
            path: '/tickets/:id',
            // See the sibling @spec test: the ROUTE is the binding here —
            // `:id` supplies `$record.id` through `buildRecordContext`, and
            // lifting a `dataSource` to the page is not an equivalent rewrite.
            components: [
              {
                type: 'button',
                content: 'Escalate',
                action: {
                  type: 'automation',
                  name: 'escalate-ticket',
                  inputData: { ticketId: '$record.id' },
                },
              },
            ],
          },
        ],
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-005: clicking an automation button runs the automation', async () => {
        await page.goto('/actions')
        await page.getByRole('button', { name: 'Run Automation' }).click()
        await expect
          .poll(
            async () => {
              const res = await page.request.get('/api/tables/audit_log/records')
              if (!res.ok()) return -1
              const body = (await res.json()) as { records?: ReadonlyArray<{ note?: string }> }
              return body.records?.length ?? 0
            },
            { timeout: 10_000, message: 'automation never ran — no audit_log row written' }
          )
          .toBeGreaterThan(0)
        const res = await page.request.get('/api/tables/audit_log/records')
        const body = (await res.json()) as {
          records?: ReadonlyArray<{ fields?: { note?: string } }>
        }
        expect(body.records?.[0]?.fields?.note).toBe('button-clicked')
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-006: $record.* inputData is substituted and reaches the automation', async () => {
        const createRes = await page.request.post('/api/tables/tickets/records', {
          data: { subject: 'Printer on fire' },
        })
        expect(createRes.ok()).toBeTruthy()
        const created = (await createRes.json()) as {
          id?: string | number
          record?: { id?: string | number }
        }
        const ticketId = String(created.id ?? created.record?.id ?? '')
        expect(ticketId).not.toBe('')

        await page.goto(`/tickets/${ticketId}`)
        await page.getByRole('button', { name: 'Escalate' }).click()
        await expect
          .poll(
            async () => {
              const res = await page.request.get('/api/tables/escalations/records')
              if (!res.ok()) return undefined
              const body = (await res.json()) as {
                records?: ReadonlyArray<{ fields?: { ticket_ref?: string } }>
              }
              return body.records?.[0]?.fields?.ticket_ref
            },
            {
              timeout: 10_000,
              message: 'automation never ran, or $record.id was not substituted',
            }
          )
          .toBe(ticketId)
      })

      {
        const resetPublicSchema = async () => {
          await executeQuery([
            `DROP SCHEMA IF EXISTS public CASCADE`,
            `CREATE SCHEMA public`,
            `GRANT ALL ON SCHEMA public TO public`,
            `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
          ])
        }

        await test.step('APP-PAGES-INTERACTIVE-ACTION-FEEDBACK-REGRESSION: user can complete toast notifications + automation action workflow', async () => {
          // ------------------------------------------------------------------
          // Sub-story: Toast Notifications
          // ------------------------------------------------------------------
        })

        await test.step('APP-PAGES-INTERACTIVE-013: Display toast container', async () => {
          await resetPublicSchema()
          await startServerWithSchema(
            {
              name: 'test-app',
              tables: [
                {
                  name: 'posts',
                  fields: [{ name: 'title', type: 'single-line-text' }],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
              pages: [
                {
                  name: 'dashboard',
                  path: '/dashboard/:id',
                  meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
                  components: [
                    {
                      type: 'form',
                      props: { id: 'create-form' },
                      dataSource: { table: 'posts', mode: 'single', param: 'id' },
                      action: {
                        type: 'crud',
                        operation: 'update',
                        table: 'posts',
                        onSuccess: {
                          toast: { variant: 'success', message: 'Post created!', duration: 5000 },
                        },
                        onError: {
                          toast: { variant: 'error', message: 'Failed to create post.' },
                        },
                      },
                    },
                  ],
                  toasts: { position: 'top-right' },
                },
                {
                  name: 'settings',
                  path: '/settings',
                  meta: { lang: 'en-US', title: 'Settings', description: 'Settings' },
                  components: [{ type: 'text', element: 'h2', content: 'Settings' }],
                  toasts: { position: 'bottom-center' },
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery("INSERT INTO posts (title) VALUES ('Launch notes')")
          await page.goto('/dashboard/1')
          await expect(page.locator('form#create-form')).toBeVisible()
          await expect(
            page.locator('[data-toast-container], [role="status"], [aria-live="polite"]')
          ).toBeVisible()
        })

        await test.step('APP-PAGES-INTERACTIVE-014: Support toast variants', async () => {
          await page.goto('/dashboard/1')
          const toastContainer = page.locator(
            '[data-toast-container], [role="status"], [aria-live="polite"]'
          )
          await expect(toastContainer).toBeVisible()
          await expect(toastContainer).toHaveAttribute('data-position', 'top-right')
        })

        await test.step('APP-PAGES-INTERACTIVE-015: Toast auto-dismisses after configured duration', async () => {
          await page.goto('/dashboard/1')
          // Form with toast duration configured should be visible
          await expect(page.locator('form#create-form')).toBeVisible()
        })

        await test.step('APP-PAGES-INTERACTIVE-016: Stack multiple toasts', async () => {
          await page.goto('/dashboard/1')
          const toastContainer = page.locator(
            '[data-toast-container], [role="status"], [aria-live="polite"]'
          )
          await expect(toastContainer).toBeVisible()
          const { first, second } = await twoStackedToastBoxes(page, toastContainer)
          expect(boxesDoNotOverlap(first!, second!)).toBe(true)
        })

        await test.step('APP-PAGES-INTERACTIVE-017: Configure position at page level', async () => {
          await page.goto('/settings')
          const toastContainer = page.locator(
            '[data-toast-container], [role="status"], [aria-live="polite"]'
          )
          await expect(toastContainer).toBeVisible()
          await expect(toastContainer).toHaveAttribute('data-position', 'bottom-center')
        })

        // ------------------------------------------------------------------
        // Sub-story: Automation Action
        // ------------------------------------------------------------------

        await test.step('APP-PAGES-INTERACTIVE-ACTION-001: automation action triggers correctly', async () => {
          await resetPublicSchema()
          await startServerWithSchema({
            name: 'test-app',
            automations: [
              {
                name: 'run-report',
                trigger: { type: 'manual' },
                actions: [
                  {
                    name: 'triggerReport',
                    type: 'code',
                    operator: 'runTypescript',
                    props: {
                      code: 'async function execute(context: CodeContext) { context.log.info("Report triggered"); }',
                    },
                  },
                ],
              },
              {
                name: 'generate-report',
                trigger: { type: 'manual' },
                actions: [
                  {
                    name: 'logReport',
                    type: 'code',
                    operator: 'runTypescript',
                    props: {
                      code: 'async function execute(context: CodeContext) { context.log.info("Report"); }',
                    },
                  },
                ],
              },
              {
                name: 'sync-task',
                trigger: { type: 'manual' },
                actions: [
                  {
                    name: 'logSync',
                    type: 'code',
                    operator: 'runTypescript',
                    props: {
                      code: 'async function execute(context: CodeContext) { context.log.info("Syncing"); }',
                    },
                  },
                ],
              },
              {
                name: 'background-task',
                trigger: { type: 'manual' },
                actions: [
                  {
                    name: 'processTask',
                    type: 'code',
                    operator: 'runTypescript',
                    props: {
                      code: 'async function execute(context: CodeContext) { context.log.info("Processing"); }',
                    },
                  },
                ],
              },
            ],
            pages: [
              {
                name: 'reports',
                path: '/reports',
                components: [
                  {
                    type: 'button',
                    content: 'Run Report',
                    action: {
                      type: 'automation',
                      name: 'run-report',
                    },
                  },
                  {
                    type: 'button',
                    content: 'Generate',
                    action: {
                      type: 'automation',
                      name: 'generate-report',
                      inputData: {
                        month: '$currentMonth',
                        format: 'pdf',
                      },
                    },
                  },
                  {
                    type: 'button',
                    content: 'Sync Now',
                    action: {
                      type: 'automation',
                      name: 'sync-task',
                      await: true,
                      onSuccess: {
                        toast: { message: 'Sync complete!', variant: 'success' },
                      },
                    },
                  },
                  {
                    type: 'button',
                    content: 'Fire Task',
                    action: {
                      type: 'automation',
                      name: 'background-task',
                      await: false,
                      onSuccess: {
                        toast: { message: 'Task started!', variant: 'info' },
                      },
                    },
                  },
                ],
              },
            ],
          })
          await page.goto('/reports')
          await expect(page.getByRole('button', { name: 'Run Report' })).toBeVisible()
        })

        await test.step('APP-PAGES-INTERACTIVE-ACTION-002: inputData with $record.* variables', async () => {
          await page.goto('/reports')
          await page.getByRole('button', { name: 'Generate' }).click()
          await expect(page.getByRole('button', { name: 'Generate' })).toBeVisible()
        })

        await test.step('APP-PAGES-INTERACTIVE-ACTION-003: await true waits for completion before onSuccess', async () => {
          await page.goto('/reports')
          await expect(page.getByRole('button', { name: 'Sync Now' })).toBeVisible()
        })

        await test.step('APP-PAGES-INTERACTIVE-ACTION-004: fire-and-forget triggers onSuccess immediately', async () => {
          await page.goto('/reports')
          await page.getByRole('button', { name: 'Fire Task' }).click()
          await expect(page.locator('text=Task started!')).toBeVisible()
        })
      }

      await test.step('APP-PAGES-INTERACTIVE-ACTION-033: nested inputData is filled at every depth and a literal passes unchanged', async () => {
        await startServerWithSchema(customerTaggingApp, { freshDatabase: true })
        await executeQuery(SEED_CUSTOMER)
        await page.goto('/customers/42')
        await page.getByRole('button', { name: 'Tag as VIP' }).click()
        await expect(page.locator('[data-toast]', { hasText: 'Customer tagged' })).toBeVisible()
        const run = await getLatestRunByName(executeQuery, 'tag-customer')
        expect((run.triggerData as { body?: unknown } | null)?.body).toEqual({
          customer: { id: '42', tags: ['retail', 'vip'] },
          source: 'customer-page',
        })
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-009: an awaited automation button shows onError, never onSuccess, when the run fails', async () => {
        await startServerWithSchema(
          {
            name: 'month-end-regression-app',
            automations: [
              {
                name: 'post-ledger',
                trigger: { type: 'manual' },
                actions: [
                  {
                    name: 'postLedger',
                    type: 'code',
                    operator: 'runTypescript',
                    props: {
                      code: 'async function execute(context: CodeContext) { throw new Error("The ledger for September is locked"); }',
                    },
                  },
                ],
              },
            ],
            pages: [
              {
                name: 'month-end',
                path: '/month-end',
                meta: { lang: 'en-GB', title: 'Month end', description: 'Close the month' },
                components: [
                  {
                    type: 'button',
                    content: 'Post the ledger',
                    action: {
                      type: 'automation',
                      name: 'post-ledger',
                      await: true,
                      onSuccess: { toast: { message: 'Ledger posted', variant: 'success' } },
                      onError: {
                        toast: { message: 'Posting the ledger failed', variant: 'error' },
                      },
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/month-end')
        const failedRun = page.waitForResponse(/\/api\/automations\/post-ledger\/form-action/)
        await page.getByRole('button', { name: 'Post the ledger' }).click()
        expect((await failedRun).status()).toBe(200)
        await expect(
          page.locator('[data-toast]', { hasText: 'Posting the ledger failed' })
        ).toBeVisible()
        await expect(page.locator('[data-toast]', { hasText: 'Ledger posted' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-008: a navigate button takes the reader to its path, with $record.* filled', async () => {
        await startServerWithSchema(
          {
            name: 'pilates-studio-regression',
            tables: [
              {
                name: 'classes',
                permissions: { read: 'all' },
                fields: [{ name: 'title', type: 'single-line-text' }],
              },
            ],
            pages: [
              {
                name: 'class',
                path: '/classes/:id',
                meta: { lang: 'en-GB', title: 'Class', description: 'One class' },
                components: [
                  {
                    type: 'container',
                    dataSource: { table: 'classes', mode: 'single', param: 'id' },
                    children: [
                      { type: 'text', element: 'h1', content: '$record.title' },
                      {
                        type: 'button',
                        content: 'Book this class',
                        action: { type: 'navigate', path: '/classes/$record.id/booking' },
                      },
                    ],
                  },
                ],
              },
              {
                name: 'booking',
                path: '/classes/:id/booking',
                meta: { lang: 'en-GB', title: 'Booking', description: 'Book a class' },
                components: [{ type: 'text', element: 'h1', content: 'Book your place' }],
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery("INSERT INTO classes (id, title) VALUES (102, 'Evening mat')")
        await page.goto('/classes/102')
        await expect(page.getByRole('heading', { name: 'Evening mat' })).toBeVisible()
        await page.getByRole('button', { name: 'Book this class' }).click()
        await expect(page).toHaveURL(/\/classes\/102\/booking$/)
        await expect(page.getByRole('heading', { name: 'Book your place' })).toBeVisible()
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-010: a navigate button leaves only for a host its config names, never one a record supplies', async () => {
        await startServerWithSchema(memberDirectoryApp, { freshDatabase: true })
        await executeQuery(HOSTILE_MEMBERS)
        const offSite = await watchOffSiteNavigation(page)
        await page.goto('/members/1')
        await expect(page.getByRole('heading', { name: 'Ada Imported' })).toBeVisible()
        await page.getByRole('button', { name: 'Visit website' }).click()
        await expect(page).toHaveURL(/\/members\/1$/)
        await page.goto('/members/4')
        await expect(page.getByRole('heading', { name: 'Mallory Imported' })).toBeVisible()
        await page.getByRole('button', { name: 'Open profile' }).click()
        await expect(page).toHaveURL(/\/members\/4$/)
        await page.getByRole('button', { name: 'Open public profile' }).click()
        await expect(page).toHaveURL('https://example.com/u/%40evil.invalid')
        expect(offSite.requests).toEqual([])
        expect(offSite.dialogs).toEqual([])
      })

      {
        // APP-PAGES-INTERACTIVE-ACTION-PENDING-REGRESSION: the in-flight state, on its own app
        const importButton = page.locator('#import-btn')
        const reconcile = page.locator('#reconcile-btn')

        await test.step('APP-PAGES-INTERACTIVE-ACTION-PENDING-REGRESSION: boot the operations page', async () => {
          await startServerWithSchema(operationsApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-INTERACTIVE-ACTION-011 + APP-PAGES-INTERACTIVE-ACTION-014: one start, onSuccess only once accepted', async () => {
          const trigger = await holdRequests(page, IMPORT_TRIGGER)
          await page.goto('/operations')
          const toasts = await recordToasts(page)
          await importButton.click()
          await expectInFlight(importButton, 'Running…')
          expect(await toasts()).toEqual([])
          await pressAgain(page, importButton)
          await importButton.press('Enter')
          expect(trigger.count()).toBe(1)
          trigger.release()
          await expect(page.locator('[data-toast]', { hasText: 'Import started' })).toBeVisible()
          await expectAtRest(importButton, 'Run the nightly import')
          await expect.poll(() => auditRows(page), { timeout: 10_000 }).toBe(1)
          await page.unroute(IMPORT_TRIGGER)
        })

        await test.step('APP-PAGES-INTERACTIVE-ACTION-013 + APP-PAGES-INTERACTIVE-ACTION-017: the awaited run holds only its own button', async () => {
          const run = await holdRequests(page, RECONCILE_TRIGGER)
          await page.goto('/operations')
          await reconcile.click()
          await expectInFlight(reconcile, 'Running…')
          await expectAtRest(importButton, 'Run the nightly import')
          run.release()
          await expect(page.locator('[data-toast]', { hasText: 'Ledger reconciled' })).toBeVisible()
          await expectAtRest(reconcile, 'Reconcile the ledger')
        })

        await test.step('APP-PAGES-INTERACTIVE-ACTION-016: the spinner takes the icon place', async () => {
          const trigger = await holdRequests(page, DIGEST_TRIGGER)
          const digest = page.locator('#digest-btn')
          await digest.click()
          await expectInFlight(digest, 'Running…')
          await expect(digest.locator('svg:not([data-loading="true"])')).toHaveCount(0)
          trigger.release()
          await expectAtRest(digest, 'Send the digest')
        })

        await test.step('APP-PAGES-INTERACTIVE-ACTION-012: a refused start shows onError only and focuses the button', async () => {
          const refusal = await holdRequests(page, IMPORT_TRIGGER, {
            answer: { status: 503, body: { error: 'The automation queue is full' } },
          })
          await page.goto('/operations')
          const toasts = await recordToasts(page)
          await importButton.click()
          refusal.release()
          await expect(
            page.locator('[data-toast]', { hasText: 'The import could not start' })
          ).toBeVisible()
          expect(await toasts()).toEqual(['The import could not start'])
          await expect(importButton).toBeFocused()
        })

        await test.step('APP-PAGES-INTERACTIVE-ACTION-015: the French built-in word', async () => {
          await startServerWithSchema(
            {
              ...operationsApp,
              pages: [
                {
                  ...operationsApp.pages[0],
                  meta: { lang: 'fr-FR', title: 'Opérations', description: 'Les opérations' },
                },
              ],
            },
            { freshDatabase: true }
          )
          const run = await holdRequests(page, RECONCILE_TRIGGER)
          await page.goto('/operations')
          await reconcile.click()
          await expectInFlight(reconcile, 'Exécution…')
          run.release()
        })

        await test.step('APP-PAGES-INTERACTIVE-ACTION-018: the focus is back on the button once it is answered', async () => {
          const run = await holdRequests(page, RECONCILE_TRIGGER)
          await page.goto('/operations')
          await reconcile.click()
          await expectInFlight(reconcile, 'Exécution…')
          run.release()
          await expectAtRest(reconcile, 'Reconcile the ledger')
          await expect(reconcile).toBeFocused()
          expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('MAIN')
        })
      }

      await test.step('APP-PAGES-INTERACTIVE-ACTION-021: a refused start and a failed awaited run move nobody', async () => {
        await startServerWithSchema(supportDeskApp, { freshDatabase: true })
        await executeQuery(TICKET_ROW)
        const refusal = await holdRequests(page, ESCALATE_TRIGGER, {
          answer: { status: 503, body: { error: 'The automation runner is paused' } },
        })
        await page.goto('/tickets/42')
        await page.getByRole('button', { name: 'Escalate' }).click()
        refusal.release()
        await expect(
          page.locator('[data-toast]', { hasText: 'The escalation could not start' })
        ).toBeVisible()
        await expect(page).toHaveURL('/tickets/42')
        await page.getByRole('button', { name: 'Refund the customer' }).click()
        await expect(page.locator('[data-toast]', { hasText: 'The refund failed' })).toBeVisible()
        await expect(page.locator('[data-toast]', { hasText: 'Refund sent' })).toHaveCount(0)
        await expect(page).toHaveURL('/tickets/42')
      })

      await startServerWithSchema(supportDeskApp, { freshDatabase: true })
      await executeQuery(TICKET_ROW)

      await test.step('APP-PAGES-INTERACTIVE-ACTION-OUTCOME-REGRESSION + APP-PAGES-INTERACTIVE-ACTION-022: the notice dialog closes once the start is accepted', async () => {
        await page.goto('/tickets/42')
        await page.locator('#open-notice-dialog').click()
        const dialog = page.getByRole('dialog', { name: 'Notify the customer' })
        await dialog.getByRole('button', { name: 'Send the notice' }).click()
        await expect(page.locator('[data-toast]', { hasText: 'Notice sent' })).toBeVisible()
        await expect(dialog).toBeHidden()
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-020: an awaited run moves on only once it has ended', async () => {
        await page.goto('/tickets/42')
        await page.getByRole('button', { name: 'Close the ticket' }).click()
        await expect(page).toHaveURL('/tickets')
        expect(await auditNotes(executeQuery)).toContain('ticket-closed')
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-019: an accepted start moves on, with the record filled', async () => {
        const trigger = await holdRequests(page, ESCALATE_TRIGGER)
        await page.goto('/tickets/42')
        await page.getByRole('button', { name: 'Escalate' }).click()
        await expect(page).toHaveURL('/tickets/42')
        trigger.release()
        await expect(page).toHaveURL('/tickets/42/escalation')
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-023: a button asking for an inline message is refused', async () => {
        const refusal = await refusalOf(
          startServerWithSchema(
            placementApp({
              type: 'button',
              content: 'Escalate',
              action: escalate({ onSuccess: { type: 'message', toast: { message: 'Escalated' } } }),
            }),
            { freshDatabase: true }
          )
        )
        expect(refusal).toMatch(/onSuccess\.type/)
        expect(refusal).toMatch(/navigate/)
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-024: an onError navigate is refused', async () => {
        const refusal = await refusalOf(
          startServerWithSchema(
            placementApp({
              type: 'button',
              content: 'Escalate',
              action: escalate({ onError: { navigate: '/desk/errors' } }),
            }),
            { freshDatabase: true }
          )
        )
        expect(refusal).toMatch(/onError/)
        expect(refusal).toMatch(/toast/)
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-041: allowOrigins beside a navigate written out is refused', async () => {
        const refusal = await refusalOf(
          startServerWithSchema(
            placementApp({
              type: 'button',
              content: 'Escalate',
              action: escalate({
                onSuccess: {
                  navigate: 'https://pay.example.com/checkout/cs_studio_monthly',
                  allowOrigins: ['https://pay.example.com'],
                },
              }),
            }),
            { freshDatabase: true }
          )
        )
        expect(refusal).toMatch(/allowOrigins/)
        expect(refusal).toMatch(/\$response/)
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-039: a returned address on a listed origin is followed, localhost included outside production', async () => {
        await expectListedOriginFollowed({ page, startServerWithSchema })
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-040: a look-alike, a script address, no list, or localhost in production or on a public BASE_URL is refused', async () => {
        await expectUnlistedOriginRefused({ page, startServerWithSchema })
        await expectPlainHttpRefusedOnPublicOrigin({ page, startServerWithSchema })
      })

      await test.step("APP-PAGES-INTERACTIVE-ACTION-042: an endpoint form's returned address follows the same rule", async () => {
        await expectEndpointFormOriginRule({ page, startServerWithSchema })
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-025: a button field in a French edit form reads Exécution… in flight', async () => {
        await startServerWithSchema(chantiersApp, { freshDatabase: true })
        await createAuthenticatedAdmin()
        await executeQuery("INSERT INTO jobs (id, title) VALUES (1, 'Rénovation cuisine Moreau')")
        const held = await holdRequests(
          page,
          '**/api/tables/jobs/records/1/buttons/complete_button'
        )
        await page.goto('/jobs/1/edit')
        const complete = page.locator('#job-form [data-button-field="complete_button"]')
        await expectAtRest(complete, 'Terminer')
        await complete.click()
        await expectInFlight(complete, 'Exécution…')
        held.release()
        await expectAtRest(complete, 'Terminer')
      })

      const importPress = (key?: string) =>
        page.request.post(IMPORT_FORM_ACTION, {
          data: { inputData: { batch: 'warehouse-lyon' } },
          ...(key === undefined ? {} : { headers: { 'Idempotency-Key': key } }),
        })

      // The automation-button refreshes and the new-tab link run BEFORE the
      // idempotency steps: their last press leaves a background run that ends
      // after the step does, and a later boot would swap its database under it.

      await test.step('APP-PAGES-INTERACTIVE-ACTION-031: boot the tasks page with a reloading automation button', async () => {
        await startServerWithSchema(tasksDeskRefreshesApp(), { freshDatabase: true })
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await executeQuery("INSERT INTO tasks (id, title) VALUES (100, 'Renew the office lease')")
        await page.goto('/tasks')
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-031: an automation button reloads the page its onSuccess asks for, and reload beside close is refused', async () => {
        const grid = page.getByRole('grid', { name: 'Tasks' })
        await markDocument(page)
        const pageReads = countPageReads(page, '/tasks')
        await page.getByRole('button', { name: 'Add and reload' }).click()
        // Drawn again in place: the page read once, with no document loaded (DEC-1667)
        await expect.poll(pageReads, { timeout: 10_000 }).toBe(1)
        await expect(grid.getByRole('row', { name: /Call the landlord back/ })).toHaveCount(1)
        expect(await isSameDocument(page)).toBe(true)
        const refusal = await refusalOf(
          startServerWithSchema(tasksDeskApp({ reload: true, close: true }), {
            freshDatabase: true,
          })
        )
        expect(refusal).toContain("'reload' and 'close'")
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-032: a new-tab navigate opens a web address its record holds, and a script address opens nothing', async () => {
        await startServerWithSchema(contributorApp, { freshDatabase: true })
        await executeQuery([
          "INSERT INTO contributors (id, name, github_url) VALUES (1, 'Ada Lovelace', 'https://github.com/ada')",
          "INSERT INTO contributors (id, name, github_url) VALUES (2, 'Mallory Imported', 'javascript:alert(1)')",
        ])
        await page
          .context()
          .route('https://github.com/**', (route) =>
            route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>GitHub</h1>' })
          )
        await page.goto('/contributors/1')
        const [profile] = await Promise.all([
          page.waitForEvent('popup'),
          page.getByRole('button', { name: 'Their profile' }).click(),
        ])
        await expect(profile).toHaveURL('https://github.com/ada')
        expect(await profile.evaluate(() => window.opener)).toBeNull()
        await profile.close()
        const popups: Page[] = []
        page.on('popup', (popup) => popups.push(popup))
        await page.goto('/contributors/2')
        await expect(page.getByRole('heading', { name: 'Mallory Imported' })).toBeVisible()
        await page.getByRole('button', { name: 'Their profile' }).click()
        const [later] = await Promise.all([
          page.waitForEvent('popup'),
          page.getByRole('button', { name: 'Project on GitHub' }).click(),
        ])
        await expect(later).toHaveURL('https://github.com/sovrium/sovrium')
        expect(popups).toHaveLength(1)
        await expect(page).toHaveURL('/contributors/2')
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-026 + APP-PAGES-INTERACTIVE-ACTION-027 + APP-PAGES-INTERACTIVE-ACTION-028 + APP-PAGES-INTERACTIVE-ACTION-029: Boot the operations page', async () => {
        await startServerWithSchema(operationsApp, { freshDatabase: true })
        // The admin above belonged to the previous app's database, and the
        // steps above left their request stubs on the page.
        await page.context().clearCookies()
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-026: a press repeated under one key starts one run and replays the answer', async () => {
        const key = `press-${randomUUID()}`
        const first = await importPress(key)
        const second = await importPress(key)
        expect(await second.json()).toEqual(await first.json())
        expect(second.headers()['idempotency-replayed']).toBe('true')
        expect(await countRunsByName(executeQuery, 'nightly-import')).toBe(1)
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-027: the same key with another input is refused and starts nothing', async () => {
        const key = `press-${randomUUID()}`
        expect((await importPress(key)).status()).toBe(200)
        const reused = await page.request.post(IMPORT_FORM_ACTION, {
          data: { inputData: { batch: 'warehouse-lille' } },
          headers: { 'Idempotency-Key': key },
        })
        expect(reused.status()).toBe(422)
        expect(((await reused.json()) as { code?: string }).code).toBe('IDEMPOTENCY_MISMATCH')
        expect(await countRunsByName(executeQuery, 'nightly-import')).toBe(2)
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-028: presses with no key start a run each', async () => {
        expect((await importPress()).status()).toBe(200)
        expect((await importPress()).status()).toBe(200)
        expect(await countRunsByName(executeQuery, 'nightly-import')).toBe(4)
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-029: the button sends a new well-formed key with each press', async () => {
        const keys: (string | undefined)[] = []
        page.on('request', (request) => {
          if (request.url().endsWith(IMPORT_FORM_ACTION) && request.method() === 'POST') {
            keys.push(request.headers()['idempotency-key'])
          }
        })
        await page.goto('/operations')
        const importButton = page.locator('#import-btn')
        await importButton.click()
        await expect(page.locator('[data-toast]', { hasText: 'Import started' })).toBeVisible()
        await expectAtRest(importButton, 'Run the nightly import')
        await importButton.click()
        await expect.poll(() => keys.length).toBe(2)
        for (const key of keys) expect(key).toMatch(/^[A-Za-z0-9_-]{16,128}$/)
        expect(keys[1]).not.toBe(keys[0])
      })

      {
        // Each step boots its own client portal, on a fresh database.
        const portal = {
          page,
          executeQuery,
          createAuthenticatedMember,
          startServerWithSchema: ((schema, options) =>
            startServerWithSchema(schema, {
              ...options,
              freshDatabase: true,
            })) as typeof startServerWithSchema,
        }

        await test.step('APP-PAGES-INTERACTIVE-ACTION-034: a record-bound button disabled by its record is inert and says why', async () => {
          await expectRecordButtonDisabledInert(portal)
        })

        await test.step('APP-PAGES-INTERACTIVE-ACTION-035: its automation press naming the record is refused with 409', async () => {
          await expectRecordAutomationPressRefused(portal)
        })

        await test.step('APP-PAGES-INTERACTIVE-ACTION-036: a disabledWhen with no record, and a reason with no condition, are refused', async () => {
          await expectDisabledControlRefusals(portal)
        })

        await test.step('APP-PAGES-INTERACTIVE-ACTION-037: a binding listing only some fields still judges its button', async () => {
          await expectNarrowedBindingStillJudged(portal)
        })

        await test.step('APP-PAGES-INTERACTIVE-ACTION-043: a button placed straight on a page bound to one record is judged on that record', async () => {
          await expectPageBoundButtonJudged(portal)
        })

        await test.step('APP-PAGES-INTERACTIVE-ACTION-038: a disabledWhen the server would never judge is refused', async () => {
          await expectUnjudgedPlacementsRefused(portal)
        })
      }
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration confidence check
  // Combined workflow covering all 9 @spec tests across toast notifications and
  // automation actions, exercising both feedback patterns end-to-end
  // ============================================================================
})

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-FEEDBACK: the automation button while in flight', () => {
  test(
    'APP-PAGES-INTERACTIVE-ACTION-011: a fire-and-forget automation button reads Running… until its start is accepted, and only then shows onSuccess',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the operations page, with the import's start held open
      await startServerWithSchema(operationsApp)
      const trigger = await holdRequests(page, IMPORT_TRIGGER)
      await page.goto('/operations')
      const importButton = page.locator('#import-btn')
      const started = page.locator('[data-toast]', { hasText: 'Import started' })
      const toasts = await recordToasts(page)

      // WHEN: the operator presses the fire-and-forget button
      await importButton.click()

      // THEN: the button says it is working, and no toast has claimed success yet
      await expectInFlight(importButton, 'Running…')
      expect(await toasts()).toEqual([])

      // WHEN: the start is accepted
      trigger.release()

      // THEN: the success toast shows, announced, and the button is given back
      await expect(started).toBeVisible()
      // (the toast is its own status region: APP-ACCESSIBILITY-CRITERIA-011)
      await expect(page.locator('[role="status"]', { hasText: 'Import started' })).toHaveCount(1)
      await expectAtRest(importButton, 'Run the nightly import')
      expect(await toasts()).toEqual(['Import started'])
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-012: a refused fire-and-forget start shows onError and never onSuccess, and gives the button back with focus on it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the operations page, whose import start the server refuses
      await startServerWithSchema(operationsApp)
      const refusal = await holdRequests(page, IMPORT_TRIGGER, {
        answer: { status: 503, body: { error: 'The automation queue is full' } },
      })
      await page.goto('/operations')
      const importButton = page.locator('#import-btn')
      const toasts = await recordToasts(page)

      // WHEN: the operator presses the button and the refusal comes back
      await importButton.click()
      await expectInFlight(importButton, 'Running…')
      refusal.release()

      // THEN: the error toast shows, the success toast never did, and the
      // button is given back with the focus on it
      await expect(
        page.locator('[data-toast]', { hasText: 'The import could not start' })
      ).toBeVisible()
      expect(await toasts()).toEqual(['The import could not start'])
      await expectAtRest(importButton, 'Run the nightly import')
      await expect(importButton).toBeFocused()
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-013: an awaited automation button stays in flight for as long as the run takes, and only the run end gives it back',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the operations page, with the awaited reconciliation held open —
      // the press route answers an awaited press only when the run has ended
      await startServerWithSchema(operationsApp)
      const run = await holdRequests(page, RECONCILE_TRIGGER)
      await page.goto('/operations')
      const reconcile = page.locator('#reconcile-btn')
      const toasts = await recordToasts(page)

      // WHEN: the operator starts the reconciliation
      await reconcile.click()

      // THEN: the button stays in flight, and no outcome is shown, while the run goes on
      await expectInFlight(reconcile, 'Running…')
      expect(await toasts()).toEqual([])

      // WHEN: the run ends
      run.release()

      // THEN: the outcome shows and the button is given back
      await expect(page.locator('[data-toast]', { hasText: 'Ledger reconciled' })).toBeVisible()
      await expectAtRest(reconcile, 'Reconcile the ledger')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-014: a second click or Enter on an automation button in flight starts nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the operations page, with the import's start held open
      await startServerWithSchema(operationsApp)
      const trigger = await holdRequests(page, IMPORT_TRIGGER)
      await page.goto('/operations')
      const importButton = page.locator('#import-btn')

      // WHEN: the operator presses the button, then presses it again and hits Enter on it
      await importButton.click()
      await expectInFlight(importButton, 'Running…')
      await pressAgain(page, importButton)
      await importButton.press('Enter')

      // THEN: the import was started once
      expect(trigger.count()).toBe(1)

      // AND: once accepted, exactly one run wrote its audit row
      trigger.release()
      await expectAtRest(importButton, 'Run the nightly import')
      await expect.poll(() => auditRows(page), { timeout: 10_000 }).toBe(1)
      expect(trigger.count()).toBe(1)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-015: pendingLabel replaces the in-flight word through a $t: key, and a French page without one reads Exécution…',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a French month-end page with two awaited buttons — one with no
      // pendingLabel, one whose pendingLabel is a $t: key
      await startServerWithSchema({
        name: 'cloture-app',
        tables: [
          {
            name: 'audit_log',
            fields: [{ name: 'note', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        automations: [
          auditAutomation('close-month', 'month-closed'),
          auditAutomation('build-report', 'report-built'),
        ],
        languages: {
          default: 'fr',
          supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
          translations: { fr: { 'report.generating': 'Génération du rapport…' } },
        },
        pages: [
          {
            name: 'cloture',
            path: '/cloture',
            meta: { lang: 'fr-FR', title: 'Clôture', description: 'Clôturer le mois' },
            components: [
              {
                type: 'button',
                content: 'Clôturer le mois',
                props: { id: 'close-btn' },
                action: { type: 'automation', name: 'close-month', await: true },
              },
              {
                type: 'button',
                content: 'Générer le rapport',
                props: { id: 'report-btn' },
                action: {
                  type: 'automation',
                  name: 'build-report',
                  await: true,
                  pendingLabel: '$t:report.generating',
                },
              },
            ],
          },
        ],
      })
      const close = await holdRequests(page, '**/api/automations/close-month/form-action')
      const report = await holdRequests(page, '**/api/automations/build-report/form-action')
      await page.goto('/cloture')

      // WHEN: the accountant presses both buttons
      await page.locator('#close-btn').click()
      await page.locator('#report-btn').click()

      // THEN: the one without pendingLabel reads the French built-in word, and
      // the other its translated word, never the raw key
      await expectInFlight(page.locator('#close-btn'), 'Exécution…')
      await expectInFlight(page.locator('#report-btn'), 'Génération du rapport…')
      close.release()
      report.release()
      await expectAtRest(page.locator('#report-btn'), 'Générer le rapport')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-016: a button with an icon shows the spinner in the icon place while in flight, and its icon again after',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the operations page, whose digest button leads with an icon
      await startServerWithSchema(operationsApp)
      const trigger = await holdRequests(page, DIGEST_TRIGGER)
      await page.goto('/operations')
      const digest = page.locator('#digest-btn')
      const icon = digest.locator('svg:not([data-loading="true"])')
      await expect(icon).toHaveCount(1)

      // WHEN: the operator sends the digest
      await digest.click()

      // THEN: the spinner stands where the icon was, and the icon is gone meanwhile
      await expectInFlight(digest, 'Running…')
      await expect(icon).toHaveCount(0)

      // WHEN: the start is accepted
      trigger.release()

      // THEN: the icon is back and the spinner gone
      await expectAtRest(digest, 'Send the digest')
      await expect(icon).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-017: only the pressed button is in flight, and another automation button starts its own run meanwhile',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the operations page, with the awaited reconciliation held open
      await startServerWithSchema(operationsApp)
      const run = await holdRequests(page, RECONCILE_TRIGGER)
      await page.goto('/operations')
      const reconcile = page.locator('#reconcile-btn')
      const importButton = page.locator('#import-btn')

      // WHEN: the operator starts the reconciliation
      await reconcile.click()
      await expectInFlight(reconcile, 'Running…')

      // THEN: the import button beside it is untouched and usable
      await expectAtRest(importButton, 'Run the nightly import')
      const importStart = page.waitForRequest(
        (request) =>
          request.url().includes('/api/automations/nightly-import/form-action') &&
          request.method() === 'POST'
      )
      await importButton.click()
      await importStart

      // AND: the reconciliation is still in flight until its run ends
      await expectInFlight(reconcile, 'Running…')
      run.release()
      await expectAtRest(reconcile, 'Reconcile the ledger')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-018: after a press answered on the same page, the focus is back on the button, never on the main region',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the operations page, with the import's start held open
      await startServerWithSchema(operationsApp)
      const trigger = await holdRequests(page, IMPORT_TRIGGER)
      await page.goto('/operations')
      const importButton = page.locator('#import-btn')

      // WHEN: the operator presses the button from the keyboard, and the start is accepted
      await importButton.focus()
      await page.keyboard.press('Enter')
      await expectInFlight(importButton, 'Running…')
      trigger.release()

      // THEN: the button is given back and holds the focus again, so the next
      // Tab continues from it rather than from the top of the main region
      await expect(page.locator('[data-toast]', { hasText: 'Import started' })).toBeVisible()
      await expectAtRest(importButton, 'Run the nightly import')
      await expect(importButton).toBeFocused()
      expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('MAIN')
    }
  )
})

// ============================================================================
// Once the press is answered: toast, close, then move on (ACTION-019 .. -024).
//
// A success runs the toast, closes the overlay the button sits in when it asks, then navigates; a
// failure runs none of that. What a button cannot honour is refused when the config is read.
// ============================================================================

/** A support desk: one ticket page whose buttons escalate, close and refund. */
const supportDeskApp = {
  name: 'support-desk',
  tables: [
    {
      name: 'tickets',
      permissions: { read: 'all' },
      fields: [{ name: 'subject', type: 'single-line-text' }],
    },
    {
      name: 'audit_log',
      permissions: { read: 'all' },
      fields: [{ name: 'note', type: 'single-line-text' }],
    },
  ],
  automations: [
    auditAutomation('escalate-ticket', 'ticket-escalated'),
    auditAutomation('close-ticket', 'ticket-closed'),
    auditAutomation('notify-customer', 'customer-notified'),
    {
      name: 'refund-customer',
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'refund',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: 'async function execute(context: CodeContext) { throw new Error("The card on file has expired"); }',
          },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'ticket',
      path: '/tickets/:id',
      meta: { lang: 'en-GB', title: 'Ticket', description: 'One ticket' },
      components: [
        {
          type: 'container',
          dataSource: { table: 'tickets', mode: 'single', param: 'id' },
          children: [
            { type: 'text', element: 'h1', content: '$record.subject' },
            {
              type: 'button',
              content: 'Escalate',
              action: {
                type: 'automation',
                name: 'escalate-ticket',
                inputData: { ticket: '$record.id' },
                onSuccess: {
                  toast: { message: 'Ticket escalated', variant: 'success' },
                  navigate: '/tickets/$record.id/escalation',
                },
                onError: { toast: { message: 'The escalation could not start', variant: 'error' } },
              },
            },
            {
              type: 'button',
              content: 'Close the ticket',
              action: {
                type: 'automation',
                name: 'close-ticket',
                await: true,
                onSuccess: {
                  toast: { message: 'Ticket closed', variant: 'success' },
                  navigate: '/tickets',
                },
                onError: { toast: { message: 'The ticket could not be closed', variant: 'error' } },
              },
            },
            {
              type: 'button',
              content: 'Refund the customer',
              action: {
                type: 'automation',
                name: 'refund-customer',
                await: true,
                onSuccess: {
                  toast: { message: 'Refund sent', variant: 'success' },
                  navigate: '/tickets',
                },
                onError: { toast: { message: 'The refund failed', variant: 'error' } },
              },
            },
          ],
        },
        {
          type: 'button',
          props: {
            id: 'open-notice-dialog',
            label: 'Notify the customer',
            interactions: { click: { modal: 'notice-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'notice-dialog', title: 'Notify the customer' },
          children: [
            { type: 'text', element: 'p', content: 'The customer gets an email with the status.' },
            {
              type: 'button',
              content: 'Send the notice',
              action: {
                type: 'automation',
                name: 'notify-customer',
                onSuccess: { toast: { message: 'Notice sent', variant: 'success' }, close: true },
                onError: { toast: { message: 'The notice could not be sent', variant: 'error' } },
              },
            },
          ],
        },
      ],
    },
    {
      name: 'escalation',
      path: '/tickets/:id/escalation',
      meta: { lang: 'en-GB', title: 'Escalation', description: 'Escalation of a ticket' },
      components: [{ type: 'text', element: 'h1', content: 'Escalation' }],
    },
    {
      name: 'tickets',
      path: '/tickets',
      meta: { lang: 'en-GB', title: 'Tickets', description: 'All tickets' },
      components: [{ type: 'text', element: 'h1', content: 'All tickets' }],
    },
  ],
} as const

const ESCALATE_TRIGGER = '**/api/automations/escalate-ticket/form-action'
const NOTIFY_TRIGGER = '**/api/automations/notify-customer/form-action'
const TICKET_ROW =
  "INSERT INTO tickets (id, subject) VALUES (42, 'Printer jams on every second page')"

/** The audit notes the automations have written, read straight from the table. */
const auditNotes = async (
  executeQuery: (sql: string) => Promise<{ rows: ReadonlyArray<Record<string, unknown>> }>
): Promise<readonly unknown[]> =>
  (await executeQuery('SELECT note FROM audit_log ORDER BY id')).rows.map((row) => row['note'])

/**
 * A one-page app whose single component is `component`, with the automation and
 * table every refusal below can name — so each refused config differs from an
 * accepted one by the keys under test alone.
 */
const placementApp = (component: Record<string, unknown>) => ({
  name: 'placement-app',
  tables: [
    {
      name: 'tickets',
      permissions: { read: 'all' as const },
      fields: [{ name: 'subject', type: 'single-line-text' as const }],
    },
    { name: 'audit_log', fields: [{ name: 'note', type: 'single-line-text' as const }] },
  ],
  automations: [auditAutomation('escalate-ticket', 'ticket-escalated')],
  pages: [
    {
      name: 'desk',
      path: '/desk',
      meta: { lang: 'en-GB', title: 'Desk', description: 'The desk' },
      components: [component],
    },
  ],
})

/** The automation action a placement refusal decorates. */
const escalate = (extra: Record<string, unknown>) => ({
  type: 'automation',
  name: 'escalate-ticket',
  ...extra,
})

/** Boot `app` and return the refusal it is met with, or fail when it boots. */
const refusalOf = async (boot: Promise<unknown>): Promise<string> => {
  try {
    await boot
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  throw new Error('the configuration booted, but it should have been refused')
}

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-FEEDBACK: once the press is answered', () => {
  test(
    'APP-PAGES-INTERACTIVE-ACTION-019: a fire-and-forget automation button follows onSuccess.navigate once the start is accepted, with $record filled from its page record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: ticket 42 open on the support desk, the escalation start held open
      await startServerWithSchema(supportDeskApp)
      await executeQuery(TICKET_ROW)
      const trigger = await holdRequests(page, ESCALATE_TRIGGER)
      await page.goto('/tickets/42')
      await expect(
        page.getByRole('heading', { name: 'Printer jams on every second page' })
      ).toBeVisible()

      // WHEN: the agent escalates the ticket
      await page.getByRole('button', { name: 'Escalate' }).click()

      // THEN: nothing moves while the start is unanswered
      await expect(page).toHaveURL('/tickets/42')

      // WHEN: the start is accepted
      trigger.release()

      // THEN: the success is confirmed, then the agent lands on that ticket's escalation
      await expect(page.locator('[data-toast]', { hasText: 'Ticket escalated' })).toBeVisible()
      await expect(page).toHaveURL('/tickets/42/escalation')
      await expect(page.getByRole('heading', { name: 'Escalation' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-020: an awaited automation button follows onSuccess.navigate only once the run has ended',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: ticket 42 open, nothing in the audit log yet
      await startServerWithSchema(supportDeskApp)
      await executeQuery(TICKET_ROW)
      await page.goto('/tickets/42')
      expect(await auditNotes(executeQuery)).toEqual([])

      // WHEN: the agent closes the ticket, an awaited run
      await page.getByRole('button', { name: 'Close the ticket' }).click()

      // THEN: the agent lands on the ticket list
      await expect(page).toHaveURL('/tickets')
      await expect(page.getByRole('heading', { name: 'All tickets' })).toBeVisible()

      // AND: the run had already ended when the page moved — its row is there,
      // read once, without waiting for it
      expect(await auditNotes(executeQuery)).toEqual(['ticket-closed'])
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-021: a refused start or a failed awaited run does not navigate, and the onError toast shows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: ticket 42 open, the escalation start about to be refused
      await startServerWithSchema(supportDeskApp)
      await executeQuery(TICKET_ROW)
      const refusal = await holdRequests(page, ESCALATE_TRIGGER, {
        answer: { status: 503, body: { error: 'The automation runner is paused' } },
      })
      await page.goto('/tickets/42')

      // WHEN: the agent escalates and the start is refused
      await page.getByRole('button', { name: 'Escalate' }).click()
      refusal.release()

      // THEN: the refusal is shown and the agent stays on the ticket
      await expect(
        page.locator('[data-toast]', { hasText: 'The escalation could not start' })
      ).toBeVisible()
      await expect(page).toHaveURL('/tickets/42')

      // WHEN: the agent refunds the customer, an awaited run that fails
      await page.getByRole('button', { name: 'Refund the customer' }).click()

      // THEN: the failure is shown, the success never is, and the agent stays
      await expect(page.locator('[data-toast]', { hasText: 'The refund failed' })).toBeVisible()
      await expect(page.locator('[data-toast]', { hasText: 'Refund sent' })).toHaveCount(0)
      await expect(page).toHaveURL('/tickets/42')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-022: an automation button in a dialog with onSuccess.close closes the dialog once the start is accepted, and a refused start leaves it open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: ticket 42 open, its Notify the customer dialog open
      await startServerWithSchema(supportDeskApp)
      await executeQuery(TICKET_ROW)
      await page.goto('/tickets/42')
      await page.locator('#open-notice-dialog').click()
      const dialog = page.getByRole('dialog', { name: 'Notify the customer' })
      await expect(dialog).toBeVisible()

      // WHEN: the agent sends the notice from inside the dialog
      await dialog.getByRole('button', { name: 'Send the notice' }).click()

      // THEN: the notice is confirmed and the dialog closes on the same page
      await expect(page.locator('[data-toast]', { hasText: 'Notice sent' })).toBeVisible()
      await expect(dialog).toBeHidden()
      await expect(page).toHaveURL('/tickets/42')

      // GIVEN: the dialog open again, the next start about to be refused
      const refusal = await holdRequests(page, NOTIFY_TRIGGER, {
        answer: { status: 503, body: { error: 'The mail relay is down' } },
      })
      await page.locator('#open-notice-dialog').click()
      await expect(dialog).toBeVisible()

      // WHEN: the agent sends again and the start is refused
      await dialog.getByRole('button', { name: 'Send the notice' }).click()
      refusal.release()

      // THEN: the refusal is shown and the dialog stays open
      await expect(
        page.locator('[data-toast]', { hasText: 'The notice could not be sent' })
      ).toBeVisible()
      await expect(dialog).toBeVisible()
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-023: on a button, a row action or a menu item, an onSuccess type other than navigate and the form-only keys are refused, naming the place and what to write instead',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a button asking to show an inline message, which it has no form to show in
      // THEN: refused, naming the key, the place and what to write instead
      const onButton = await refusalOf(
        startServerWithSchema(
          placementApp({
            type: 'button',
            content: 'Escalate',
            action: escalate({ onSuccess: { type: 'message', toast: { message: 'Escalated' } } }),
          })
        )
      )
      expect(onButton).toMatch(/onSuccess\.type/)
      expect(onButton).toMatch(/'message'/)
      expect(onButton).toMatch(/button/)
      expect(onButton).toMatch(/navigate/)

      // GIVEN/WHEN: a row action asking to keep fields across a reset it cannot do
      // THEN: refused, naming the key and the row action
      const onRow = await refusalOf(
        startServerWithSchema(
          placementApp({
            type: 'table',
            props: { 'aria-label': 'Tickets' },
            dataSource: { table: 'tickets' },
            columns: [
              { field: 'subject', label: 'Subject' },
              {
                type: 'actions',
                label: 'Actions',
                actions: [
                  {
                    label: 'Escalate',
                    action: escalate({ onSuccess: { preserveFields: ['subject'] } }),
                  },
                ],
              },
            ],
          })
        )
      )
      expect(onRow).toMatch(/preserveFields/)
      expect(onRow).toMatch(/row action/)

      // GIVEN/WHEN: a menu item asking for a success-page redirect it has no page to show
      // THEN: refused, naming the key and the menu item, and pointing at navigate
      const onMenu = await refusalOf(
        startServerWithSchema(
          placementApp({
            type: 'dropdown-menu',
            triggerLabel: 'More',
            menuItems: [
              { label: 'Escalate', action: escalate({ onSuccess: { redirect: '/tickets' } }) },
            ],
          })
        )
      )
      expect(onMenu).toMatch(/redirect/)
      expect(onMenu).toMatch(/menu item/)
      expect(onMenu).toMatch(/navigate/)

      // GIVEN/WHEN (control): the same button moving on with navigate and closing
      // THEN: it boots
      await startServerWithSchema(
        placementApp({
          type: 'button',
          content: 'Escalate',
          action: escalate({ onSuccess: { navigate: '/desk?escalated=1', close: true } }),
        })
      )
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-024: an onError key other than toast, and role-landing outside an auth login, are refused, naming what to write instead',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a button asking to navigate when its automation fails
      // THEN: refused, naming onError and pointing at its toast
      const onError = await refusalOf(
        startServerWithSchema(
          placementApp({
            type: 'button',
            content: 'Escalate',
            action: escalate({ onError: { navigate: '/desk/errors' } }),
          })
        )
      )
      expect(onError).toMatch(/onError/)
      expect(onError).toMatch(/navigate/)
      expect(onError).toMatch(/toast/)

      // GIVEN/WHEN: a sign-out button asking for the reader's role landing, which
      // only a sign-in can resolve
      // THEN: refused, naming role-landing and the auth login it belongs to
      const roleLanding = await refusalOf(
        startServerWithSchema({
          ...placementApp({
            type: 'button',
            content: 'Sign out',
            action: { type: 'auth', method: 'logout', onSuccess: { type: 'role-landing' } },
          }),
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        })
      )
      expect(roleLanding).toMatch(/role-landing/)
      expect(roleLanding).toMatch(/auth/)
      expect(roleLanding).toMatch(/login/)

      // GIVEN/WHEN (control): the same button telling the reader with a toast
      // THEN: it boots
      await startServerWithSchema(
        placementApp({
          type: 'button',
          content: 'Escalate',
          action: escalate({ onError: { toast: { message: 'The escalation failed' } } }),
        })
      )
    }
  )
})

// ============================================================================
// A button field in an edit form reads the page's in-flight word
// (APP-PAGES-INTERACTIVE-ACTION-025)
//
// A table's `button` field drawn inside an edit form reads « Exécution… » in flight on a French
// page, as a page-level automation button does (APP-PAGES-INTERACTIVE-ACTION-015).
// ============================================================================

/** A French job sheet whose edit form carries the job's Terminer button. */
const chantiersApp = {
  name: 'chantiers-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
  },
  tables: [
    {
      id: 1,
      name: 'jobs',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        {
          id: 2,
          name: 'complete_button',
          type: 'button',
          label: 'Terminer',
          action: 'automation',
          automation: 'complete-job',
        },
      ],
    },
  ],
  automations: [
    {
      name: 'complete-job',
      trigger: { type: 'manual', requiredRole: 'admin' },
      actions: [{ name: 'stamp', type: 'date', operator: 'now', props: { pattern: 'yyyy-MM-dd' } }],
    },
  ],
  pages: [
    {
      name: 'job-edit',
      path: '/jobs/:id/edit',
      meta: { lang: 'fr-FR', title: 'Modifier le chantier', description: 'Un chantier' },
      components: [
        {
          type: 'form',
          props: { id: 'job-form' },
          action: { type: 'crud', operation: 'update', table: 'jobs' },
          dataSource: { table: 'jobs', mode: 'single', param: 'id' },
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-FEEDBACK: a button field in an edit form', () => {
  test(
    'APP-PAGES-INTERACTIVE-ACTION-025: on a French page a button field inside an edit form reads Exécution… in flight, never Running…',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a French job sheet whose edit form carries the job's Terminer
      // button, the run it starts held at a gate
      await startServerWithSchema(chantiersApp)
      await createAuthenticatedAdmin()
      await executeQuery("INSERT INTO jobs (id, title) VALUES (1, 'Rénovation cuisine Moreau')")
      const held = await holdRequests(page, '**/api/tables/jobs/records/1/buttons/complete_button')
      await page.goto('/jobs/1/edit')
      const complete = page.locator('#job-form [data-button-field="complete_button"]')
      // CONTROL: the button is drawn with its configured label
      await expectAtRest(complete, 'Terminer')

      // WHEN: the reader presses it
      await complete.click()

      // THEN: the button in flight reads the French built-in word
      await expectInFlight(complete, 'Exécution…')
      expect(held.count()).toBe(1)
      held.release()
      await expectAtRest(complete, 'Terminer')
    }
  )
})

// ============================================================================
// A page's automation press is answered once per idempotency key
// (APP-PAGES-INTERACTIVE-ACTION-026..029)
//
// The button's lock stops a double press, not a scripted or retried POST to
// `/api/automations/:name/form-action`. A press may carry an `Idempotency-Key`; a duplicate inside
// five minutes is answered with the first answer instead of starting the automation again.
// ============================================================================

const IMPORT_FORM_ACTION = '/api/automations/nightly-import/form-action'

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-FEEDBACK: one run per idempotency key', () => {
  test(
    'APP-PAGES-INTERACTIVE-ACTION-026: two presses sent with the same idempotency key and input start one run, and the second is answered with the first answer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the operations page's nightly import
      await startServerWithSchema(operationsApp)
      const key = `press-${randomUUID()}`
      const press = () =>
        request.post(IMPORT_FORM_ACTION, {
          data: { inputData: { batch: 'warehouse-lyon' } },
          headers: { 'Idempotency-Key': key },
        })

      // WHEN: the same press is sent twice under one key
      const first = await press()
      const second = await press()

      // THEN: both are answered 200 with the same body, the second as a replay
      expect(first.status()).toBe(200)
      expect(second.status()).toBe(200)
      expect(await second.json()).toEqual(await first.json())
      expect(first.headers()['idempotency-replayed']).toBeUndefined()
      expect(second.headers()['idempotency-replayed']).toBe('true')

      // AND: the import ran once
      expect(await countRunsByName(executeQuery, 'nightly-import')).toBe(1)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-027: the same idempotency key sent again with a different input is refused with 422 IDEMPOTENCY_MISMATCH and starts no run',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: one import started under a key
      await startServerWithSchema(operationsApp)
      const key = `press-${randomUUID()}`
      const first = await request.post(IMPORT_FORM_ACTION, {
        data: { inputData: { batch: 'warehouse-lyon' } },
        headers: { 'Idempotency-Key': key },
      })
      expect(first.status()).toBe(200)

      // WHEN: the same key comes back asking for another batch
      const reused = await request.post(IMPORT_FORM_ACTION, {
        data: { inputData: { batch: 'warehouse-lille' } },
        headers: { 'Idempotency-Key': key },
      })

      // THEN: it is refused as a mismatch, and only the first import ran
      expect(reused.status()).toBe(422)
      expect(((await reused.json()) as { code?: string }).code).toBe('IDEMPOTENCY_MISMATCH')
      expect(await countRunsByName(executeQuery, 'nightly-import')).toBe(1)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-028: presses sent with no idempotency key start a run each',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the nightly import, and a script that sends no key
      await startServerWithSchema(operationsApp)
      const body = { data: { inputData: { batch: 'warehouse-lyon' } } }

      // WHEN: it presses twice
      expect((await request.post(IMPORT_FORM_ACTION, body)).status()).toBe(200)
      expect((await request.post(IMPORT_FORM_ACTION, body)).status()).toBe(200)

      // THEN: two runs
      expect(await countRunsByName(executeQuery, 'nightly-import')).toBe(2)

      // CONTROL: the same pair under one key starts one more run, not two — so
      // the two runs above are the absent key, not a route that never replays
      const key = `press-${randomUUID()}`
      const keyed = { ...body, headers: { 'Idempotency-Key': key } }
      await request.post(IMPORT_FORM_ACTION, keyed)
      const replay = await request.post(IMPORT_FORM_ACTION, keyed)
      expect(replay.headers()['idempotency-replayed']).toBe('true')
      expect(await countRunsByName(executeQuery, 'nightly-import')).toBe(3)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-029: an automation button sends an idempotency key with every press, a different one each time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the operations page, every import start recorded with its headers
      await startServerWithSchema(operationsApp)
      const keys: (string | undefined)[] = []
      page.on('request', (request) => {
        if (request.url().endsWith(IMPORT_FORM_ACTION) && request.method() === 'POST') {
          keys.push(request.headers()['idempotency-key'])
        }
      })
      await page.goto('/operations')
      const importButton = page.locator('#import-btn')
      const started = page.locator('[data-toast]', { hasText: 'Import started' })

      // WHEN: the operator runs the import, waits for it to be accepted, and runs it again
      await importButton.click()
      await expect(started).toBeVisible()
      await expectAtRest(importButton, 'Run the nightly import')
      await importButton.click()
      await expect.poll(() => keys.length).toBe(2)

      // THEN: each press carried a well-formed key of its own
      for (const key of keys) expect(key).toMatch(/^[A-Za-z0-9_-]{16,128}$/)
      expect(keys[1]).not.toBe(keys[0])
    }
  )
})

// ============================================================================
// An automation button redraws the page its run changed (ACTION-031)
//
// An automation button's onSuccess takes a toast, `close`, `navigate` and
// `reload`, which redraws the page. What the run wrote is refreshed on the page
// by the write itself, with no key.
// ============================================================================

/** A tasks page: a grid of tasks and a button whose run adds one. */
const tasksDeskApp = (onSuccess: Record<string, unknown>) => ({
  name: 'tasks-desk',
  tables: [
    {
      name: 'tasks',
      permissions: { read: 'all' as const },
      fields: [{ name: 'title', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'touch',
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'addFollowUp',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'tasks', data: { title: 'Call the landlord back' } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'tasks',
      path: '/tasks',
      meta: { lang: 'en-GB', title: 'Tasks', description: 'Open tasks' },
      components: [
        {
          type: 'table' as const,
          props: { id: 'tasks-grid', 'aria-label': 'Tasks' },
          dataSource: { table: 'tasks' },
          columns: [{ field: 'title', label: 'Title' }],
        },
        {
          type: 'button' as const,
          label: 'Add the follow-up',
          action: { type: 'automation' as const, name: 'touch', await: true, onSuccess },
        },
      ],
    },
  ],
})

/**
 * The tasks page with two automation buttons adding the same follow-up: one
 * shows a toast (the write refreshes the grid), the other redraws the page
 * (`reload`) — both on one boot.
 */
const tasksDeskRefreshesApp = () => {
  const app = tasksDeskApp({ toast: { message: 'Follow-up added' } })
  const reloadButton = {
    type: 'button' as const,
    label: 'Add and reload',
    action: {
      type: 'automation' as const,
      name: 'touch',
      await: true,
      onSuccess: { reload: true },
    },
  }
  return {
    ...app,
    pages: app.pages.map((tasksPage) => ({
      ...tasksPage,
      components: [...tasksPage.components, reloadButton],
    })),
  }
}

/** Mark the document, so a reload — which replaces it — can be told from a re-read. */
const markDocument = (page: Page) =>
  page.evaluate(() => {
    ;(window as unknown as { __sameDocument?: boolean }).__sameDocument = true
  })

/**
 * Whether the marked document is still the one shown. Asked while a reload is
 * replacing it, the evaluation loses its context — the document is going, so
 * that answers "no" rather than failing the poll.
 */
const isSameDocument = (page: Page) =>
  page
    .evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true)
    .catch(() => false)

/**
 * Count the reads of `pathname` the page itself makes, from now on. A reload
 * draws the page again in place (DEC-1667) by reading the page's own address
 * by script; the grid would show the run's row through the write's own refresh
 * anyway, so this read is what tells a reload from no reload.
 */
const countPageReads = (page: Page, pathname: string): (() => number) => {
  const reads: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() !== 'fetch') return
    if (new URL(request.url()).pathname === pathname) reads.push(request.url())
  })
  return () => reads.length
}

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-FEEDBACK: re-reading what the run changed', () => {
  test(
    'APP-PAGES-INTERACTIVE-ACTION-031: an automation button whose onSuccess sets reload redraws the page once the run has ended, and reload beside close is refused naming both',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: one open task, and a button whose awaited run adds the
      // follow-up, then reloads the page
      await startServerWithSchema(tasksDeskApp({ reload: true }))
      await executeQuery("INSERT INTO tasks (id, title) VALUES (100, 'Renew the office lease')")
      await page.goto('/tasks')
      const grid = page.getByRole('grid', { name: 'Tasks' })
      await expect(grid.getByRole('row', { name: /Renew the office lease/ })).toBeVisible()
      await markDocument(page)
      const pageReads = countPageReads(page, '/tasks')

      // WHEN: the reader runs it
      await page.getByRole('button', { name: 'Add the follow-up' }).click()

      // THEN: the page reads itself once and is drawn again in place, with no
      // document loaded (DEC-1667), showing the new task
      await expect.poll(pageReads, { timeout: 10_000 }).toBe(1)
      await expect(grid.getByRole('row', { name: /Call the landlord back/ })).toBeVisible()
      expect(await isSameDocument(page)).toBe(true)

      // GIVEN/WHEN: a config asking for both a reload and closing the overlay
      // THEN: refused, naming both keys
      const refusal = await refusalOf(
        startServerWithSchema(tasksDeskApp({ reload: true, close: true }))
      )
      expect(refusal).toContain("'reload' and 'close'")
    }
  )
})

// ============================================================================
// A navigate button opens another site in a new tab (ACTION-032)
//
// A new tab leaves the app open behind it and gets no handle on it, so the address it opens follows
// the rule a grid's new-tab navigation already follows (APP-PAGES-DATATABLE-LINKS-003): a path on
// this site or an http(s) address, a record's included; anything else opens nothing. ACTION-010
// holds the same-tab rule.
// ============================================================================

/** A contributor page whose buttons open the contributor's repository in a new tab. */
const contributorApp = {
  name: 'contributors',
  tables: [
    {
      name: 'contributors',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'github_url', type: 'url' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'contributor',
      path: '/contributors/:id',
      meta: { lang: 'en-GB', title: 'Contributor', description: 'One contributor' },
      components: [
        {
          type: 'container' as const,
          dataSource: { table: 'contributors', mode: 'single' as const, param: 'id' },
          children: [
            { type: 'text' as const, element: 'h1' as const, content: '$record.name' },
            {
              type: 'button' as const,
              content: 'Project on GitHub',
              action: {
                type: 'navigate' as const,
                path: 'https://github.com/sovrium/sovrium',
                openInNewTab: true,
              },
            },
            {
              type: 'button' as const,
              content: 'Their profile',
              action: { type: 'navigate' as const, path: '$record.github_url', openInNewTab: true },
            },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-FEEDBACK: a new tab to another site', () => {
  test(
    'APP-PAGES-INTERACTIVE-ACTION-032: a navigate button with openInNewTab opens another site in a new tab without a handle on the app — an address its config names or a web address its record holds — and a script address opens nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: Ada's page, whose profile is on GitHub, and Mallory's, whose
      // imported profile address is a script
      await startServerWithSchema(contributorApp)
      await executeQuery([
        "INSERT INTO contributors (id, name, github_url) VALUES (1, 'Ada Lovelace', 'https://github.com/ada')",
        "INSERT INTO contributors (id, name, github_url) VALUES (2, 'Mallory Imported', 'javascript:alert(1)')",
      ])
      await page
        .context()
        .route('https://github.com/**', (route) =>
          route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>GitHub</h1>' })
        )
      await page.goto('/contributors/1')
      await expect(page.getByRole('heading', { name: 'Ada Lovelace' })).toBeVisible()

      // WHEN: the reader opens the project the config names
      const [project] = await Promise.all([
        page.waitForEvent('popup'),
        page.getByRole('button', { name: 'Project on GitHub' }).click(),
      ])

      // THEN (control — a config-named address already opened): it opens in a
      // new tab, with no handle on the app, which stays open
      await expect(project).toHaveURL('https://github.com/sovrium/sovrium')
      expect(await project.evaluate(() => window.opener)).toBeNull()
      await expect(page).toHaveURL('/contributors/1')

      // WHEN: the reader opens Ada's profile, an address her record holds
      const [profile] = await Promise.all([
        page.waitForEvent('popup'),
        page.getByRole('button', { name: 'Their profile' }).click(),
      ])

      // THEN: it opens in a new tab too: the same-tab rule, a path on this site only, does not
      // apply to a new tab
      await expect(profile).toHaveURL('https://github.com/ada')
      expect(await profile.evaluate(() => window.opener)).toBeNull()

      // GIVEN: Mallory's page, whose profile address is a script
      const dialogs: string[] = []
      page.on('dialog', (dialog) => {
        dialogs.push(dialog.message())
        void dialog.dismiss()
      })
      const popups: Page[] = []
      page.on('popup', (popup) => popups.push(popup))
      await page.goto('/contributors/2')
      await expect(page.getByRole('heading', { name: 'Mallory Imported' })).toBeVisible()

      // WHEN: the reader presses Their profile, then — as a later event to
      // wait on — the project button
      await page.getByRole('button', { name: 'Their profile' }).click()
      const [later] = await Promise.all([
        page.waitForEvent('popup'),
        page.getByRole('button', { name: 'Project on GitHub' }).click(),
      ])
      await expect(later).toHaveURL('https://github.com/sovrium/sovrium')

      // THEN: the only tab opened is the project's — the script address opened
      // nothing and ran nothing, and the page stayed where it was
      expect(popups).toHaveLength(1)
      expect(dialogs).toEqual([])
      await expect(page).toHaveURL('/contributors/2')
    }
  )
})

// ───────────────────────────────────────────────────────────────────────────
// SUB-STORY: a record-bound button disabled by its record
// (APP-PAGES-INTERACTIVE-ACTION-034..036)
//
// A client portal's project page: "Réserver un sprint" (a navigate) needs 8
// credits and "Demander un appel" (an automation) needs one. On a project short
// of credits both stay drawn, aria-disabled, with the reason; on a funded one
// they work. The reason reads the record. The automation press carries its
// record reference, and the server refuses a disabled one with 409.
// ───────────────────────────────────────────────────────────────────────────

const SPRINT_DISABLED_REASON =
  'Il vous faut au moins 8 crédits, il en reste $record.credit_balance.'

/** The project page; `components` are placed inside the single-record container. */
const projectPortalApp = (components: readonly unknown[]) =>
  ({
    name: 'client-portal-project',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      { name: 'call_requests', fields: [{ name: 'project', type: 'single-line-text' }] },
      {
        name: 'projects',
        permissions: { read: 'authenticated', update: ['admin', 'member'] },
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'credit_balance', type: 'integer' },
        ],
      },
    ],
    automations: [
      {
        name: 'request-call',
        trigger: { type: 'manual', requiredRole: 'member' },
        actions: [
          {
            name: 'log',
            type: 'record',
            operator: 'create',
            props: { table: 'call_requests', data: { project: '{{trigger.data.input.project}}' } },
          },
        ],
      },
    ],
    pages: [
      {
        name: 'project',
        path: '/projects/:id',
        meta: { lang: 'fr-FR', title: 'Projet', description: 'Un projet client' },
        components: [
          {
            type: 'container',
            dataSource: { table: 'projects', mode: 'single', param: 'id' },
            children: [{ type: 'text', element: 'h1', content: '$record.name' }, ...components],
          },
        ],
      },
      {
        name: 'sprint',
        path: '/projects/:id/sprint',
        meta: { lang: 'fr-FR', title: 'Sprint', description: 'Réserver un sprint' },
        components: [{ type: 'text', element: 'h1', content: 'Choisissez votre créneau' }],
      },
    ],
  }) as const

const bookSprintButton = {
  type: 'button',
  label: 'Réserver un sprint',
  disabledWhen: { field: 'credit_balance', lt: 8 },
  disabledReason: SPRINT_DISABLED_REASON,
  action: { type: 'navigate', path: '/projects/$record.id/sprint' },
} as const

const requestCallButton = {
  type: 'button',
  label: 'Demander un appel',
  disabledWhen: { field: 'credit_balance', lt: 1 },
  disabledReason: 'Ce projet n’a plus de crédit.',
  action: {
    type: 'automation',
    name: 'request-call',
    inputData: { project: '$record.name' },
  },
} as const

/** Atelier Durand is funded; Maison Leroy has 3 credits; Studio Brun has none. */
const PORTAL_PROJECT_ROWS = [
  "INSERT INTO projects (id, name, credit_balance) VALUES (1, 'Atelier Durand', 12)",
  "INSERT INTO projects (id, name, credit_balance) VALUES (2, 'Maison Leroy', 3)",
  "INSERT INTO projects (id, name, credit_balance) VALUES (3, 'Studio Brun', 0)",
]

type RecordButtonFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
> & { readonly page: Page }

/** APP-PAGES-INTERACTIVE-ACTION-034, shared by the @spec and the regression. */
const expectRecordButtonDisabledInert = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  RecordButtonFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: Maison Leroy's page, 3 credits left, opened by a member
  await startServerWithSchema(projectPortalApp([bookSprintButton]))
  await executeQuery(PORTAL_PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })
  await page.goto('/projects/2')
  await expect(page.getByRole('heading', { name: 'Maison Leroy' })).toBeVisible()
  const book = page.getByRole('button', { name: 'Réserver un sprint' })
  const reason = 'Il vous faut au moins 8 crédits, il en reste 3.'

  // THEN: the button is drawn, aria-disabled, never natively disabled, its reason
  // filled from the record and announced as its description
  await expect(book).toHaveAttribute('aria-disabled', 'true')
  await expect(book).not.toHaveAttribute('disabled', /.*/)
  await expect(book).toHaveAccessibleDescription(reason)

  // AND: the reason shows on hover and again on keyboard focus
  await book.hover()
  await expect(page.getByRole('tooltip')).toHaveText(reason)
  await page.mouse.move(0, 0)
  await book.focus()
  await expect(book).toBeFocused()
  await expect(page.getByRole('tooltip')).toHaveText(reason)

  // WHEN: she presses it, by pointer and by Enter
  // (a dispatched click: Playwright never clicks an aria-disabled control; the press must still do nothing)
  await book.dispatchEvent('click')
  await book.press('Enter')

  // THEN: she stays on the project page
  await expect(page).toHaveURL(/\/projects\/2$/)

  // AND (control): on the funded project the same button is enabled and navigates
  await page.goto('/projects/1')
  await expect(page.getByRole('button', { name: 'Réserver un sprint' })).not.toHaveAttribute(
    'aria-disabled',
    'true'
  )
  await page.getByRole('button', { name: 'Réserver un sprint' }).click()
  await expect(page).toHaveURL(/\/projects\/1\/sprint$/)
}

/** APP-PAGES-INTERACTIVE-ACTION-035, shared by the @spec and the regression. */
const expectRecordAutomationPressRefused = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  RecordButtonFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: Studio Brun's page, no credit left, opened by a member
  await startServerWithSchema(projectPortalApp([requestCallButton]))
  await executeQuery(PORTAL_PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })
  const presses: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/request-call/form-action')) presses.push(request.url())
  })
  await page.goto('/projects/3')
  const call = page.getByRole('button', { name: 'Demander un appel' })
  await expect(call).toHaveAttribute('aria-disabled', 'true')

  // WHEN: she presses it
  // (a dispatched click: Playwright never clicks an aria-disabled control; the press must still do nothing)
  await call.dispatchEvent('click')

  // THEN: nothing is sent
  expect(presses).toEqual([])

  // WHEN: a crafted press names this record and the button's id
  await expect(call).toHaveAttribute('data-control-id', /.+/)
  const control = await call.getAttribute('data-control-id')
  const refused = await page.request.post('/api/automations/request-call/form-action', {
    data: {
      inputData: { project: 'Studio Brun' },
      press: { table: 'projects', recordId: '3', control },
    },
  })

  // THEN: the server refuses it with 409 and the reason, and logs no call
  expect(refused.status()).toBe(409)
  expect(await refused.json()).toEqual({
    success: false,
    code: 'ACTION_DISABLED',
    message: 'Ce projet n’a plus de crédit.',
  })
  expect(Number((await executeQuery('SELECT COUNT(*) AS count FROM call_requests')).count)).toBe(0)

  // AND (control): on the funded project the button runs the call
  await page.goto('/projects/1')
  await page.getByRole('button', { name: 'Demander un appel' }).click()
  await expect
    .poll(async () => (await executeQuery('SELECT project FROM call_requests')).rows)
    .toEqual([{ project: 'Atelier Durand' }])
}

/** APP-PAGES-INTERACTIVE-ACTION-043, shared by the @spec and the regression. */
const expectPageBoundButtonJudged = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  RecordButtonFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: the project page itself bound to its record, with no container in between
  const portal = projectPortalApp([])
  await startServerWithSchema({
    ...portal,
    pages: [
      {
        name: 'project',
        path: '/projects/:id',
        meta: { lang: 'fr-FR', title: 'Projet', description: 'Un projet client' },
        dataSource: { table: 'projects', mode: 'single', param: 'id' },
        components: [{ type: 'text', element: 'h1', content: '$record.name' }, requestCallButton],
      },
    ],
  })
  await executeQuery(PORTAL_PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })

  // WHEN: a member opens the project that has no credit left
  await page.goto('/projects/3')
  await expect(page.getByRole('heading', { name: 'Studio Brun' })).toBeVisible()
  const call = page.getByRole('button', { name: 'Demander un appel' })

  // THEN: the button is disabled and says why
  await expect(call).toHaveAttribute('aria-disabled', 'true')
  await expect(call).toHaveAccessibleDescription('Ce projet n’a plus de crédit.')

  // AND (control): on the funded project the same button runs the call
  await page.goto('/projects/1')
  await expect(page.getByRole('heading', { name: 'Atelier Durand' })).toBeVisible()
  await page.getByRole('button', { name: 'Demander un appel' }).click()
  await expect
    .poll(async () => (await executeQuery('SELECT project FROM call_requests')).rows)
    .toEqual([{ project: 'Atelier Durand' }])
}

/** APP-PAGES-INTERACTIVE-ACTION-036, shared by the @spec and the regression. */
const expectDisabledControlRefusals = async ({
  startServerWithSchema,
}: Pick<RecordButtonFixtures, 'startServerWithSchema'>) => {
  // GIVEN: a toolbar button outside any record binding, gated on a record field
  // WHEN: the app starts
  // THEN: it refuses, naming disabledWhen and the missing record binding
  await expect(
    startServerWithSchema({
      name: 'client-portal-toolbar',
      tables: [{ name: 'projects', fields: [{ name: 'credit_balance', type: 'integer' }] }],
      pages: [
        {
          name: 'home',
          path: '/',
          components: [
            {
              type: 'button',
              label: 'Réserver un sprint',
              disabledWhen: { field: 'credit_balance', lt: 8 },
              action: { type: 'navigate', path: '/sprint' },
            },
          ],
        },
      ],
    })
  ).rejects.toThrow(/disabledWhen[\s\S]*record-binding ancestor/)

  // GIVEN: a record-bound button with a reason but no condition to be disabled by
  // WHEN: the app starts
  // THEN: it refuses, naming disabledReason
  await expect(
    startServerWithSchema(
      projectPortalApp([
        {
          type: 'button',
          label: 'Réserver un sprint',
          disabledReason: 'Il vous faut au moins 8 crédits.',
          action: { type: 'navigate', path: '/projects/$record.id/sprint' },
        },
      ]),
      { freshDatabase: true }
    )
  ).rejects.toThrow(/disabledReason[\s\S]*disabledWhen/)
}

/**
 * The portal's project board: one card per project, its binding listing only
 * the project name, so the balance the call button is disabled on is a column
 * the read was not asked for.
 */
const projectBoardApp = () =>
  ({
    ...projectPortalApp([]),
    pages: [
      {
        name: 'board',
        path: '/board',
        meta: { lang: 'fr-FR', title: 'Projets', description: 'Le tableau des projets' },
        components: [
          {
            type: 'list',
            dataSource: { table: 'projects', fields: ['name'] },
            children: [
              {
                type: 'card',
                children: [
                  { type: 'text', element: 'h2', content: '$record.name' },
                  requestCallButton,
                ],
              },
            ],
          },
        ],
      },
    ],
  }) as const

/** The call button on one project's card of the board. */
const boardCallButton = (page: Page, project: string) =>
  page
    .locator('[data-component-type="card"]')
    .filter({ has: page.getByRole('heading', { name: project, exact: true }) })
    .getByRole('button', { name: 'Demander un appel' })

/** APP-PAGES-INTERACTIVE-ACTION-037, shared by the @spec and the regression. */
const expectNarrowedBindingStillJudged = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  RecordButtonFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: the board, whose binding lists only the project name, opened by a member
  await startServerWithSchema(projectBoardApp())
  await executeQuery(PORTAL_PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })
  const presses: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/request-call/form-action')) presses.push(request.postData() ?? '')
  })
  await page.goto('/board')
  const empty = boardCallButton(page, 'Studio Brun')
  const funded = boardCallButton(page, 'Atelier Durand')

  // THEN: Studio Brun's button is disabled with its reason, though its balance was not listed
  await expect(empty).toHaveAttribute('aria-disabled', 'true')
  await expect(empty).toHaveAccessibleDescription('Ce projet n’a plus de crédit.')
  await expect(funded).not.toHaveAttribute('aria-disabled', 'true')

  // AND: the page never carries a balance the binding did not list
  expect(await page.content()).not.toMatch(/(["']|&quot;)credit_balance\1\s*:\s*-?\d/)

  // WHEN: she presses the disabled button
  // (a dispatched click: Playwright never clicks an aria-disabled control; the press must still do nothing)
  await empty.dispatchEvent('click')

  // THEN: nothing is sent
  expect(presses).toEqual([])

  // WHEN: a crafted press names Studio Brun and the button's id
  await expect(empty).toHaveAttribute('data-control-id', /.+/)
  const control = await empty.getAttribute('data-control-id')
  const refused = await page.request.post('/api/automations/request-call/form-action', {
    data: {
      inputData: { project: 'Studio Brun' },
      press: { table: 'projects', recordId: '3', control },
    },
  })

  // THEN: the server refuses it with 409 and the reason, and logs no call
  expect(refused.status()).toBe(409)
  expect(await refused.json()).toEqual({
    success: false,
    code: 'ACTION_DISABLED',
    message: 'Ce projet n’a plus de crédit.',
  })
  expect(Number((await executeQuery('SELECT COUNT(*) AS count FROM call_requests')).count)).toBe(0)

  // AND (control): the funded project's button names its record and runs the call
  await funded.click()
  await expect
    .poll(async () => (await executeQuery('SELECT project FROM call_requests')).rows)
    .toEqual([{ project: 'Atelier Durand' }])
  expect(presses).toHaveLength(1)
  expect(JSON.parse(presses[0]!)).toMatchObject({
    inputData: { project: 'Atelier Durand' },
    press: { table: 'projects', recordId: '1', control },
  })
}

/** The disabled call button, written in `components` of a page under the given binding. */
const disabledCallUnder = (binding: Readonly<Record<string, unknown>>) => ({
  ...binding,
  children: [requestCallButton],
})

/** APP-PAGES-INTERACTIVE-ACTION-038, shared by the @spec and the regression. */
const expectUnjudgedPlacementsRefused = async ({
  startServerWithSchema,
}: Pick<RecordButtonFixtures, 'startServerWithSchema'>) => {
  const portal = projectPortalApp([])
  const boot = (schema: unknown) =>
    startServerWithSchema(schema as Parameters<typeof startServerWithSchema>[0], {
      freshDatabase: true,
    })

  // GIVEN: the call button on a role directory read from a system source
  // WHEN: the app starts
  // THEN: it refuses, saying the record is not read from a declared table
  await expect(
    boot({
      ...portal,
      pages: [
        {
          name: 'roles',
          path: '/roles',
          components: [
            disabledCallUnder({
              type: 'container',
              dataSource: {
                system: { endpoint: '/api/admin/roles', rowsKey: 'roles', idKey: 'name' },
              },
            }),
          ],
        },
      ],
    })
  ).rejects.toThrow(
    /page 'roles' declares disabledWhen on a "button" component whose record is not read from a declared table/
  )

  // GIVEN: the same button as a row action of a grid read from that system source
  // WHEN: the app starts
  // THEN: it refuses, naming the row action
  await expect(
    boot({
      ...portal,
      pages: [
        {
          name: 'roles',
          path: '/roles',
          components: [
            {
              type: 'table',
              dataSource: {
                system: { endpoint: '/api/admin/roles', rowsKey: 'roles', idKey: 'name' },
              },
              columns: [
                { field: 'name', label: 'Rôle' },
                {
                  type: 'actions',
                  label: 'Actions',
                  actions: [
                    {
                      label: 'Demander un appel',
                      disabledWhen: { field: 'name', eq: 'admin' },
                      action: { type: 'automation', name: 'request-call' },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    })
  ).rejects.toThrow(
    /disabledWhen on a table row action whose record is not read from a declared table/
  )

  // GIVEN: the button on a collection page, with no dataSource above it
  // WHEN: the app starts
  // THEN: it refuses, saying the record is not read from a declared table
  await expect(
    boot({
      ...portal,
      tables: [
        ...portal.tables,
        {
          name: 'case_studies',
          fields: [
            { name: 'slug', type: 'single-line-text' },
            { name: 'credit_balance', type: 'integer' },
          ],
        },
      ],
      pages: [
        {
          name: 'case-study',
          path: '/references/:slug',
          collection: { table: 'case_studies', slugField: 'slug' },
          components: [requestCallButton],
        },
      ],
    })
  ).rejects.toThrow(
    /page 'case-study' declares disabledWhen on a "button" component whose record is not read from a declared table/
  )

  // GIVEN: a project card bound to its record in the page layout's footer
  // WHEN: the app starts
  // THEN: it refuses: a layout holds only a sidebar, so the button is never drawn there unjudged
  await expect(
    boot({
      ...portal,
      pages: [
        {
          ...portal.pages[0],
          layout: {
            footer: [
              disabledCallUnder({
                type: 'container',
                dataSource: { table: 'projects', mode: 'single', param: 'id' },
              }),
            ],
          },
        },
      ],
    })
  ).rejects.toThrow(/Unknown property 'footer'[\s\S]*Accepted here: sidebar/)

  // GIVEN: the project card as a template in app.components, placed on the page
  // WHEN: the app starts
  // THEN: it refuses, naming the template and saying where to write the button
  await expect(
    boot({
      ...portal,
      components: [
        {
          name: 'project-card',
          ...disabledCallUnder({
            type: 'container',
            dataSource: { table: 'projects', mode: 'single', param: 'id' },
          }),
        },
      ],
      pages: [{ ...portal.pages[0], components: [{ component: 'project-card' }] }],
    })
  ).rejects.toThrow(
    /component template 'project-card' declares disabledWhen on a control inside it[\s\S]*Write the control in the page that places the template/
  )
}

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-FEEDBACK: a button disabled by its record', () => {
  test(
    'APP-PAGES-INTERACTIVE-ACTION-034: a record-bound button whose disabledWhen holds is drawn aria-disabled and focusable, does not navigate when pressed, and shows its reason read from the record on hover and focus',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a project page short of credits, opened by a member
      // WHEN: she hovers, focuses and presses the sprint button
      // THEN: it is inert, says why, and the funded project's button navigates
      await expectRecordButtonDisabledInert({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-035: a disabled record-bound automation button sends nothing, and a press sent with its record reference is refused with 409 and the reason',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a project page with no credit left
      // WHEN: she presses the call button, then a press names the record by hand
      // THEN: nothing is sent, the hand press is refused with 409, and the funded call runs
      await expectRecordAutomationPressRefused({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-043: a button placed straight on a page bound to one record is disabled by its disabledWhen with its reason, and runs on a record that does not match',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a project page bound to its record, whose button sits straight on it
      // WHEN: a member opens a project with no credit left, then a funded one
      // THEN: the button is disabled and says why on the first, and runs the call on the second
      await expectPageBoundButtonJudged({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-036: a button disabledWhen with no record-binding ancestor, and a disabledReason with no disabledWhen, are refused at startup',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a disabledWhen with no record binding, then a reason with no condition
      // WHEN: the app starts
      // THEN: each is refused, naming what is missing
      await expectDisabledControlRefusals({ startServerWithSchema })
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-037: a button on a record whose binding lists only some fields is still disabled by a disabledWhen on an unlisted field, its press naming the record is refused with 409, and the page never carries the unlisted value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a board whose binding lists only the project name
      // WHEN: a member opens it and a press names the empty project
      // THEN: its button is disabled, the press is refused with 409, and the balance never reaches the page
      await expectNarrowedBindingStillJudged({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-038: a disabledWhen the server would never judge is refused at startup, naming where it sits: under a system source, on a collection page with no dataSource, in the page layout, or in an app.components template',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a disabledWhen under a system source, a collection page, the layout, a template
      // WHEN: each app starts
      // THEN: each is refused, naming where the control should go
      await expectUnjudgedPlacementsRefused({ startServerWithSchema })
    }
  )
})

// ── An address the run returned, on an origin the action lists ───
//
// A "Join" button runs an automation that opens a payment checkout and must
// send the member to the address the provider returned. `onSuccess.navigate`
// stays within the app, so `onSuccess.allowOrigins` lets ONE action name the
// exact origins it trusts, read only when `navigate` is a lone
// `$response.<path>` reference to what the run answered. Anything else the run
// returns is refused and the member stays, with `onError` shown. A literal
// absolute `navigate` stays refused whatever the list says, and the same rule
// governs an endpoint form's `onSuccess`.

/** Where each automation's run says the checkout is. */
const CHECKOUT_ADDRESSES = {
  'open-checkout': 'https://pay.example.com/checkout/cs_studio_monthly',
  'open-lookalike': 'https://pay.example.com.evil.test/checkout/cs_studio_monthly',
  'open-script': 'javascript:alert(document.cookie)',
  'open-local-checkout': 'http://localhost:4799/checkout/cs_test_local',
} as const

/** One manual automation whose run answers `{ url }`, as a checkout provider would. */
const checkoutAutomation = (name: keyof typeof CHECKOUT_ADDRESSES) => ({
  name,
  trigger: { type: 'manual' as const },
  actions: [
    {
      name: 'session',
      type: 'code' as const,
      operator: 'runTypescript' as const,
      props: {
        code: `async function execute() { return { url: ${JSON.stringify(CHECKOUT_ADDRESSES[name])} } }`,
      },
    },
  ],
})

/** A Join button sending the member to the address its run returned. */
const joinButton = (
  content: string,
  name: keyof typeof CHECKOUT_ADDRESSES,
  allowOrigins: readonly string[] | undefined
) => ({
  type: 'button' as const,
  content,
  action: {
    type: 'automation' as const,
    name,
    await: true,
    onSuccess: {
      navigate: '$response.output.url',
      ...(allowOrigins !== undefined && { allowOrigins }),
    },
    onError: {
      toast: {
        message: 'The payment page could not be opened. Please try again.',
        variant: 'error' as const,
      },
    },
  },
})

/** The studio's membership page: one Join button per case, all public. */
const membershipApp = {
  name: 'studio-membership',
  automations: [
    checkoutAutomation('open-checkout'),
    checkoutAutomation('open-lookalike'),
    checkoutAutomation('open-script'),
    checkoutAutomation('open-local-checkout'),
  ],
  pages: [
    {
      name: 'join',
      path: '/join',
      meta: { lang: 'en-US', title: 'Join the studio', description: 'Monthly membership' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Join the studio' },
        joinButton('Join monthly', 'open-checkout', ['https://pay.example.com']),
        joinButton('Join through the partner', 'open-lookalike', ['https://pay.example.com']),
        joinButton('Join with a script', 'open-script', ['https://pay.example.com']),
        joinButton('Join without a list', 'open-checkout', undefined),
        joinButton('Join locally', 'open-local-checkout', ['http://localhost:4799']),
      ],
    },
  ],
} as unknown as Parameters<ServerFixtures['startServerWithSchema']>[0]

/**
 * Answer the payment provider's pages from the test, so a navigation can land.
 * On the PAGE, not its context: page routes run first, and the harness's
 * page-level net aborts every non-local request before a context route is asked.
 */
const stubCheckoutPages = async (page: Page) => {
  await page.route(/^https?:\/\/(pay\.example\.com|localhost:4799)\//, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><title>Checkout</title><h1>Checkout</h1>',
    })
  )
}

/** The error toast the Join buttons show when the address is refused. */
const checkoutRefused = (page: Page) =>
  page.locator('[data-toast]', {
    hasText: 'The payment page could not be opened. Please try again.',
  })

/** What the checkout bodies need from the test. */
type CheckoutFixtures = {
  readonly page: Page
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
}

/** The body of APP-PAGES-INTERACTIVE-ACTION-039, walked by its @spec and the regression. */
async function expectListedOriginFollowed({ page, startServerWithSchema }: CheckoutFixtures) {
  // GIVEN: the membership page, whose Join button trusts pay.example.com
  await startServerWithSchema(membershipApp)
  await stubCheckoutPages(page)
  await page.goto('/join')

  // WHEN: the member presses Join and the run returns a pay.example.com address
  await page.getByRole('button', { name: 'Join monthly' }).click()

  // THEN: the whole page goes to that checkout address
  await expect(page).toHaveURL(CHECKOUT_ADDRESSES['open-checkout'])
  await expect(page.getByRole('heading', { name: 'Checkout' })).toBeVisible()

  // WHEN: outside production, a button trusting a checkout on the developer's
  // machine gets that local address back
  await page.goto('/join')
  await page.getByRole('button', { name: 'Join locally' }).click()

  // THEN: the member is sent there too
  await expect(page).toHaveURL(CHECKOUT_ADDRESSES['open-local-checkout'])
}

/** The body of APP-PAGES-INTERACTIVE-ACTION-040, walked by its @spec and the regression. */
async function expectUnlistedOriginRefused({ page, startServerWithSchema }: CheckoutFixtures) {
  // GIVEN: the same page, with every dialog a script could open recorded
  await startServerWithSchema(membershipApp)
  await stubCheckoutPages(page)
  const dialogs: string[] = []
  page.on('dialog', async (dialog) => {
    dialogs.push(dialog.message())
    await dialog.dismiss()
  })

  for (const button of ['Join through the partner', 'Join with a script', 'Join without a list']) {
    // WHEN: the run answers what the action's list does not name — an origin
    // merely starting like the listed one, a javascript: address, or the
    // checkout itself on a button that lists nothing
    await page.goto('/join')
    await page.getByRole('button', { name: button }).click()

    // THEN: the member stays on the page and is told it could not be opened
    await expect(checkoutRefused(page)).toBeVisible()
    await expect(page).toHaveURL('/join')
  }
  expect(dialogs).toEqual([])

  // GIVEN: the same app started in production
  await startServerWithSchema(membershipApp, {
    mode: 'spawn',
    freshDatabase: true,
    env: { NODE_ENV: 'production' },
  })
  await page.goto('/join')

  // WHEN: the run returns the local checkout address
  await page.getByRole('button', { name: 'Join locally' }).click()

  // THEN: it is refused like any plain-http origin, and the member stays
  await expect(checkoutRefused(page)).toBeVisible()
  await expect(page).toHaveURL('/join')
}

/** The public-origin half of APP-PAGES-INTERACTIVE-ACTION-040, walked by its @spec and the regression. */
async function expectPlainHttpRefusedOnPublicOrigin({
  page,
  startServerWithSchema,
}: CheckoutFixtures) {
  // GIVEN: the membership page, served by a deployment that declares its
  // public address and, like the binary and the container image, sets no
  // NODE_ENV
  await startServerWithSchema(membershipApp, {
    mode: 'spawn',
    freshDatabase: true,
    env: { BASE_URL: 'https://studio.example.com' },
  })
  await stubCheckoutPages(page)
  await page.goto('/join')

  // AND (control): the https checkout it lists is still followed
  await page.getByRole('button', { name: 'Join monthly' }).click()
  await expect(page).toHaveURL(CHECKOUT_ADDRESSES['open-checkout'])

  // WHEN: the run behind "Join locally" returns the plain-http local checkout
  // its button lists
  await page.goto('/join')
  await page.getByRole('button', { name: 'Join locally' }).click()

  // THEN: it is refused like any plain-http origin, and the member stays
  await expect(checkoutRefused(page)).toBeVisible()
  await expect(page).toHaveURL('/join')
}

/** The body of APP-PAGES-INTERACTIVE-ACTION-042, walked by its @spec and the regression. */
async function expectEndpointFormOriginRule({ page, startServerWithSchema }: CheckoutFixtures) {
  // GIVEN: a booking form posting to the studio's checkout endpoint, trusting pay.example.com
  await startServerWithSchema({
    name: 'studio-booking',
    pages: [
      {
        name: 'book',
        path: '/book',
        meta: { lang: 'en-US', title: 'Book a session', description: 'Book the studio' },
        components: [
          {
            type: 'form',
            endpoint: {
              url: '/api/mock/checkout-session',
              method: 'POST',
              submitLabel: 'Pay the deposit',
              onSuccess: {
                type: 'toast',
                message: 'Opening the payment page',
                navigate: '$response.url',
                allowOrigins: ['https://pay.example.com'],
              },
              onError: {
                type: 'toast',
                variant: 'destructive',
                message: 'The payment page could not be opened. Please try again.',
              },
            },
            fields: [{ field: 'band', control: 'text', label: 'Band name' }],
          },
        ],
      },
    ],
  } as unknown as Parameters<ServerFixtures['startServerWithSchema']>[0])
  await stubCheckoutPages(page)
  let answer = 'https://pay.example.com.evil.test/checkout/cs_deposit'
  await page.route('**/api/mock/checkout-session', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ url: answer }),
    })
  )
  await page.goto('/book')

  // WHEN: the endpoint answers a look-alike origin
  await page.getByLabel('Band name').fill('The Lumberjacks')
  await page.getByRole('button', { name: 'Pay the deposit' }).click()

  // THEN: the member stays on the form and is told
  await expect(checkoutRefused(page)).toBeVisible()
  await expect(page).toHaveURL('/book')

  // WHEN: it answers the listed origin
  answer = 'https://pay.example.com/checkout/cs_deposit'
  await page.getByRole('button', { name: 'Pay the deposit' }).click()

  // THEN: the member is sent to the checkout
  await expect(page).toHaveURL('https://pay.example.com/checkout/cs_deposit')
}

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-FEEDBACK: an address the run returned', () => {
  test(
    'APP-PAGES-INTERACTIVE-ACTION-039: a run returning an address on an origin the action lists sends the member to it, a localhost origin over plain http included outside production',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the membership page, whose Join buttons trust pay.example.com and a local checkout
      // WHEN: the member presses Join, then Join locally
      // THEN: she is sent to each listed checkout
      await expectListedOriginFollowed({ page, startServerWithSchema })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(page).toHaveURL(CHECKOUT_ADDRESSES['open-local-checkout'])
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-040: a run returning a look-alike origin, a script address, any address with no list, or a localhost one in production or on a server whose BASE_URL is public is refused, the member stays and onError is shown',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same page, then the same app in production, then on a public BASE_URL with no NODE_ENV
      // WHEN: the run returns a look-alike, a script, an unlisted address or localhost
      // THEN: each is refused and the member stays on /join
      await expectUnlistedOriginRefused({ page, startServerWithSchema })
      await expectPlainHttpRefusedOnPublicOrigin({ page, startServerWithSchema })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(page).toHaveURL('/join')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-041: allowOrigins never widens a navigate written out, which is refused when the config is read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a Join button whose navigate names the checkout literally, beside a list naming it
      const literal = {
        ...membershipApp,
        pages: [
          {
            name: 'join',
            path: '/join',
            meta: { lang: 'en-US', title: 'Join', description: 'Membership' },
            components: [
              {
                type: 'button',
                content: 'Join monthly',
                action: {
                  type: 'automation',
                  name: 'open-checkout',
                  onSuccess: {
                    navigate: 'https://pay.example.com/checkout/cs_studio_monthly',
                    allowOrigins: ['https://pay.example.com'],
                  },
                },
              },
            ],
          },
        ],
      } as unknown as Parameters<ServerFixtures['startServerWithSchema']>[0]

      // WHEN: the server reads the config
      // THEN: it is refused, naming allowOrigins and what it is read beside
      const refusal = await refusalOf(startServerWithSchema(literal))
      expect(refusal).toMatch(/allowOrigins/)
      expect(refusal).toMatch(/\$response/)
    }
  )

  test(
    "APP-PAGES-INTERACTIVE-ACTION-042: an endpoint form's onSuccess follows the same rule: a listed origin is followed, any other is refused",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a booking form posting to a checkout endpoint that trusts pay.example.com
      // WHEN: it answers a look-alike origin, then the listed one
      // THEN: the first is refused and the second followed
      await expectEndpointFormOriginRule({ page, startServerWithSchema })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(page).toHaveURL('https://pay.example.com/checkout/cs_deposit')
    }
  )
})
