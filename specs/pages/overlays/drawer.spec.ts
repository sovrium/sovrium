/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  expectAtRest,
  expectInFlight,
  holdRequests,
  watchDismissal,
} from '@/specs/fixtures/in-flight'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { AppEncoded } from '@/domain/models/app'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Drawer Component
 *
 * DRAWER-007/008 (submission) guard that a form inside a drawer submits through
 * its configured action, exactly as it does on a page. The drawer island injects
 * its server-rendered body (`childrenHtml`) only when it opens, so a `crud-form`
 * marker inside it has to be mounted at that moment: otherwise its `<form>` has
 * no submit handler and the browser submits it natively (a document request to
 * the current URL carrying the field values) instead of a `fetch` POST to
 * `/api/tables/<table>/records`. Closing and reopening must not leave a second
 * live form root behind either: one submit sends one request.
 * Each asserts on the request's RESOURCE TYPE and on the absence of any document
 * request, not only on the created row — a native submit can still write a row.
 */

/**
 * Record, from the moment it is called, every document request the page makes
 * and every POST it sends to `apiPath`. A form that submits through its action
 * produces a `fetch`/`xhr` POST to `apiPath` and NO document request; a native
 * browser submit produces a document request instead.
 */
function trackSubmissions(page: Page, apiPath: string) {
  const apiPosts: string[] = []
  const documentRequests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.resourceType() === 'document') {
      documentRequests.push(`${request.method()} ${url.pathname}${url.search}`)
      return
    }
    if (request.method() === 'POST' && url.pathname === apiPath) {
      apiPosts.push(`${request.resourceType()} ${url.pathname}`)
    }
  })
  return { apiPosts, documentRequests }
}

/**
 * A "New contact" button opening a TRIGGER-controlled drawer (mounts closed)
 * whose body places the `new-contact` form (`forms[]`, writing to `contacts`)
 * with `formRef` — the shape an app writes for a side-panel create form.
 */
const inlineCrudFormDrawerSchema = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'email', type: 'email' as const, required: true },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-contact',
      title: 'New contact',
      submitTo: { table: 'contacts' },
      fields: [
        { kind: 'table-field' as const, column: 'name', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
      ],
      // `close: false`: the drawer stays open after the save, so APP-PAGES-DRAWER-010 can
      // press Escape once the answer is in. A record-writing form left unset closes
      // its sheet (APP-PAGES-DRAWER-018).
      onSuccess: { type: 'toast' as const, message: 'Contact added', close: false },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'contacts',
      path: '/contacts',
      components: [
        {
          type: 'button',
          props: {
            id: 'open-new-contact-drawer',
            label: 'New contact',
            interactions: { click: { modal: 'new-contact-drawer' } },
          },
        },
        {
          type: 'sheet',
          props: { id: 'new-contact-drawer', title: 'New contact' },
          drawerSide: 'right',
          drawerSize: 'md',
          children: [{ type: 'form', props: { id: 'new-contact-form' }, formRef: 'new-contact' }],
        },
      ],
    },
  ],
} as const

/**
 * Two drawers differing only in side and size, so the regression can re-boot
 * once per variant. A single page carrying both is NOT used: no spec in the
 * repo does that, and the closed drawer is absent from the DOM.
 */
const drawerVariant = (side: string, size: string) => ({
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'dashboard',
      path: '/dashboard',
      components: [
        {
          type: 'button',
          props: {
            id: 'open-variant-drawer',
            label: 'Open',
            interactions: { click: { modal: 'variant-drawer' } },
          },
        },
        {
          type: 'sheet',
          props: { id: 'variant-drawer', title: 'Variant' },
          drawerSide: side,
          drawerSize: size,
          children: [{ type: 'text', element: 'p', content: 'Variant content.' }],
        },
      ],
    },
  ],
})

test.describe('US-PAGES-OVERLAYS-002: Drawer Component', () => {
  const drawerSchema = {
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'dashboard',
        path: '/dashboard',
        components: [
          {
            type: 'button',
            props: {
              id: 'open-drawer-btn',
              label: 'Open Filters',
              interactions: { click: { modal: 'filter-drawer' } },
            },
          },
          {
            type: 'sheet',
            props: { id: 'filter-drawer', title: 'Filters' },
            drawerSide: 'right',
            drawerSize: 'md',
            children: [
              { type: 'text', element: 'p', content: 'Filter options go here.' },
              {
                type: 'button',
                props: { id: 'apply-btn', label: 'Apply Filters' },
              },
            ],
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-DRAWER-001: type: sheet renders a slide-in panel from the specified side',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a button that opens a right-side drawer
      await startServerWithSchema(drawerSchema)
      await page.goto('/dashboard')

      // WHEN: user clicks the trigger button
      await page.locator('#open-drawer-btn').click()

      // THEN: the drawer panel slides in and is visible
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      // Use the heading role to scope "Filters" — both the trigger button
      // ("Open Filters") and the child button ("Apply Filters") would
      // otherwise match a plain text query.
      await expect(dialog.getByRole('heading', { name: 'Filters' })).toBeVisible()
      await expect(dialog.getByText('Filter options go here.')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DRAWER-002: drawerSize: lg renders a larger panel width',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a large drawer
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'dashboard',
            path: '/dashboard',
            components: [
              {
                type: 'button',
                props: {
                  id: 'open-wide-drawer',
                  label: 'Open Details',
                  interactions: { click: { modal: 'wide-drawer' } },
                },
              },
              {
                type: 'sheet',
                props: { id: 'wide-drawer', title: 'Record Details' },
                drawerSide: 'right',
                drawerSize: 'lg',
                children: [{ type: 'text', element: 'p', content: 'Detailed record information.' }],
              },
            ],
          },
        ],
      })
      await page.goto('/dashboard')

      // WHEN: user opens the large drawer
      await page.locator('#open-wide-drawer').click()

      // THEN: the drawer is visible with larger width
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      const box = await dialog.boundingBox()
      // Large drawer should be wider than default (at least 500px for "lg")
      expect(box?.width).toBeGreaterThan(400)
    }
  )

  test(
    'APP-PAGES-DRAWER-003: pressing Escape closes the drawer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an open drawer
      await startServerWithSchema(drawerSchema)
      await page.goto('/dashboard')
      await page.locator('#open-drawer-btn').click()
      await expect(page.getByRole('dialog')).toBeVisible()

      // WHEN: user presses Escape
      await page.keyboard.press('Escape')

      // THEN: the drawer is closed
      await expect(page.getByRole('dialog')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-DRAWER-004: drawerSide: left slides the panel in from the left edge',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a left-side drawer
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'dashboard',
            path: '/dashboard',
            components: [
              {
                type: 'button',
                props: {
                  id: 'open-left-drawer',
                  label: 'Open Menu',
                  interactions: { click: { modal: 'menu-drawer' } },
                },
              },
              {
                type: 'sheet',
                props: { id: 'menu-drawer', title: 'Navigation' },
                drawerSide: 'left',
                drawerSize: 'sm',
                children: [{ type: 'text', element: 'p', content: 'Side navigation content.' }],
              },
            ],
          },
        ],
      })
      await page.goto('/dashboard')

      // WHEN: user opens the left-side drawer
      await page.locator('#open-left-drawer').click()

      // THEN: the drawer opens and is positioned on the left
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      const box = await dialog.boundingBox()
      // Left drawer should be positioned near the left edge of viewport
      expect(box?.x).toBeLessThan(100)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-DRAWER-005: a drawer bound to no record starts closed and opens only when its trigger is clicked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the dashboard with a filters drawer opened by a button
      await startServerWithSchema(drawerSchema)

      // WHEN: the reader opens the page and does nothing
      await page.goto('/dashboard')
      await expect(page.locator('#open-drawer-btn')).toBeVisible()

      // (The drawer island mounts after the page loads, and it is the mounted
      // island that opens itself — so the closed state is read once it is ready.)
      await waitForIslandReady(page, '[data-island="sheet"]')

      // THEN: the drawer is closed — no dialog, its content not shown
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByText('Filter options go here.')).toBeHidden()

      // WHEN: the reader clicks the trigger
      await page.locator('#open-drawer-btn').click()

      // THEN: the drawer opens with its content (control: the drawer renders)
      await expect(page.getByRole('dialog')).toBeVisible()
      await expect(page.getByRole('dialog').getByText('Filter options go here.')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DRAWER-006: a drawer placed through a component reference starts closed and opens when its trigger is clicked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same trigger and drawer declared once as a reusable
      // component and placed on the page by reference — how an installed
      // library block reaches a page
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'filters-panel',
            type: 'container',
            children: [...drawerSchema.pages[0].components],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'dashboard',
            path: '/dashboard',
            components: [{ component: 'filters-panel' }],
          },
        ],
      })

      // WHEN: the reader opens the page
      await page.goto('/dashboard')
      await expect(page.locator('#open-drawer-btn')).toBeVisible()

      // THEN: once its island has mounted, the drawer is still closed until
      // the trigger is clicked
      await waitForIslandReady(page, '[data-island="sheet"]')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await page.locator('#open-drawer-btn').click()
      await expect(page.getByRole('dialog').getByText('Filter options go here.')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DRAWER-007: a form placed with formRef inside a trigger-opened drawer submits through its runtime and creates the record, never a native browser submit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a page whose "New contact" button opens a trigger-controlled
      // drawer (mounted CLOSED) placing the `new-contact` form (formRef) on `contacts`
      await startServerWithSchema(inlineCrudFormDrawerSchema)
      await page.goto('/contacts')
      const submissions = trackSubmissions(page, '/api/forms/new-contact/submissions')

      // WHEN: the user opens the drawer, fills the form and submits it
      await page.locator('#open-new-contact-drawer').click()
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      await drawer.locator('[name="name"]').fill('Ada Lovelace')
      await drawer.locator('[name="email"]').fill('ada@example.com')
      await drawer.locator('button[type="submit"]').click()

      // THEN: the form runtime sends exactly one fetch POST to the form's
      // records API, and the browser issues NO document request (a native
      // submit shows up there as a GET to /contacts carrying the field values)
      await expect
        .poll(() => ({ ...submissions }), {
          message:
            'the form inside the drawer must submit through its runtime (POST /api/forms/new-contact/submissions), not a native browser submit',
          timeout: 5000,
        })
        .toEqual({ apiPosts: ['fetch /api/forms/new-contact/submissions'], documentRequests: [] })
      // AND: the URL gained no query string carrying the field values
      expect(new URL(page.url()).search, 'the URL must not carry the form values').toBe('')
      // AND: the record exists (polled: the request is observed when SENT)
      await expect
        .poll(
          async () =>
            (await executeQuery("SELECT name, email FROM contacts WHERE email = 'ada@example.com'"))
              .rows
        )
        .toEqual([{ name: 'Ada Lovelace', email: 'ada@example.com' }])
    }
  )

  test(
    'APP-PAGES-DRAWER-008: opening, closing with Escape, reopening and submitting a drawer form sends exactly one request and creates exactly one record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the trigger-opened drawer placing the `new-contact` form
      await startServerWithSchema(inlineCrudFormDrawerSchema)
      await page.goto('/contacts')
      const submissions = trackSubmissions(page, '/api/forms/new-contact/submissions')

      // WHEN: the user opens the drawer, dismisses it with Escape, reopens it,
      // fills the form and submits once
      await page.locator('#open-new-contact-drawer').click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toBeHidden()
      await page.locator('#open-new-contact-drawer').click()
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      await drawer.locator('[name="name"]').fill('Katherine Johnson')
      await drawer.locator('[name="email"]').fill('katherine@example.com')
      await drawer.locator('button[type="submit"]').click()

      // THEN: the submission goes through the action...
      await expect
        .poll(() => ({ ...submissions }), {
          message:
            'the reopened drawer form must submit through its runtime (POST /api/forms/new-contact/submissions)',
          timeout: 5000,
        })
        .toEqual({ apiPosts: ['fetch /api/forms/new-contact/submissions'], documentRequests: [] })
      // ...exactly once: a form root left behind by the first opening would
      // handle the SAME submit event, so its request would already be recorded
      // by the time the first insert is readable
      await expect
        .poll(
          async () =>
            (await executeQuery("SELECT name FROM contacts WHERE email = 'katherine@example.com'"))
              .rows.length
        )
        .toBeGreaterThanOrEqual(1)
      expect(submissions.apiPosts, 'exactly one submission request').toHaveLength(1)
      expect(submissions.documentRequests, 'submitting must not navigate the page').toEqual([])
      // AND: exactly one record was created
      const result = await executeQuery(
        "SELECT name FROM contacts WHERE email = 'katherine@example.com'"
      )
      expect(result.rows).toHaveLength(1)
    }
  )

  test(
    'APP-PAGES-DRAWER-REGRESSION: user can open and close drawer panel',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      await startServerWithSchema(drawerSchema)
      await page.goto('/dashboard')

      await test.step('APP-PAGES-DRAWER-001: opens slide-in panel', async () => {
        await page.locator('#open-drawer-btn').click()
        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()
        // Use heading role — multiple "Filters" matches in/around the dialog.
        await expect(dialog.getByRole('heading', { name: 'Filters' })).toBeVisible()
      })

      await test.step('APP-PAGES-DRAWER-003: Escape closes drawer', async () => {
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toBeHidden()
      })

      await test.step('APP-PAGES-DRAWER-002 + APP-PAGES-DRAWER-004: drawerSize and drawerSide change the panel', async () => {
        // The size delta needs a second drawer, and the side is fixed at boot, so this step
        // re-boots twice, as this file's own @spec does. A single page carrying two drawers is NOT
        // used — no spec in the repo does that, and the closed one is absent from the DOM.

        // A large right-hand drawer: wide, and anchored away from the left edge.
        await startServerWithSchema(drawerVariant('right', 'lg'))
        await page.goto('/dashboard')
        await page.locator('#open-variant-drawer').click()
        const wide = page.getByRole('dialog')
        await expect(wide).toBeVisible()
        const wideBox = await wide.boundingBox()
        expect(wideBox).not.toBeNull()
        expect(wideBox!.width).toBeGreaterThan(400)

        // A small left-hand drawer: narrower, and flush to the left edge. The
        // width comparison is what makes drawerSize load-bearing rather than a
        // prop that merely decodes.
        await startServerWithSchema(drawerVariant('left', 'sm'))
        await page.goto('/dashboard')
        await page.locator('#open-variant-drawer').click()
        const narrow = page.getByRole('dialog')
        await expect(narrow).toBeVisible()
        const narrowBox = await narrow.boundingBox()
        expect(narrowBox).not.toBeNull()
        expect(narrowBox!.x).toBeLessThan(100)
        expect(narrowBox!.width).toBeLessThan(wideBox!.width)
      })

      {
        await test.step('APP-PAGES-DRAWER-REGRESSION-2: a drawer, inline or placed by reference, waits closed for its trigger, and a form inside it submits through its action — APP-PAGES-DRAWER-005: a drawer bound to no record starts closed and opens only when its trigger is clicked', async () => {
          await startServerWithSchema(drawerSchema, { freshDatabase: true })
          await page.goto('/dashboard')
          await expect(page.locator('#open-drawer-btn')).toBeVisible()
          await waitForIslandReady(page, '[data-island="sheet"]')
          await expect(page.getByRole('dialog')).toHaveCount(0)
          await page.locator('#open-drawer-btn').click()
          await expect(page.getByRole('dialog')).toBeVisible()
        })

        await test.step('APP-PAGES-DRAWER-006: a drawer placed through a component reference starts closed and opens when its trigger is clicked', async () => {
          await startServerWithSchema({
            name: 'test-app',
            components: [
              {
                name: 'filters-panel',
                type: 'container',
                children: [...drawerSchema.pages[0].components],
              },
            ],
            pages: [
              {
                id: '1',
                name: 'dashboard',
                path: '/dashboard',
                components: [{ component: 'filters-panel' }],
              },
            ],
          })
          await page.goto('/dashboard')
          await expect(page.locator('#open-drawer-btn')).toBeVisible()
          await waitForIslandReady(page, '[data-island="sheet"]')
          await expect(page.getByRole('dialog')).toHaveCount(0)
        })

        await test.step('APP-PAGES-DRAWER-007: a form placed with formRef inside a trigger-opened drawer submits through its runtime', async () => {
          await startServerWithSchema(inlineCrudFormDrawerSchema)
          await page.goto('/contacts')
          const submissions = trackSubmissions(page, '/api/forms/new-contact/submissions')
          await page.locator('#open-new-contact-drawer').click()
          const drawer = page.getByRole('dialog')
          await expect(drawer).toBeVisible()
          await drawer.locator('[name="name"]').fill('Ada Lovelace')
          await drawer.locator('[name="email"]').fill('ada@example.com')
          await drawer.locator('button[type="submit"]').click()
          await expect
            .poll(() => ({ ...submissions }), {
              message:
                'the form inside the drawer must submit through its runtime (POST /api/forms/new-contact/submissions), not a native browser submit',
              timeout: 5000,
            })
            .toEqual({
              apiPosts: ['fetch /api/forms/new-contact/submissions'],
              documentRequests: [],
            })
          await expect
            .poll(
              async () =>
                (await executeQuery("SELECT name FROM contacts WHERE email = 'ada@example.com'"))
                  .rows.length
            )
            .toBe(1)
        })

        await test.step('APP-PAGES-DRAWER-008: after open, Escape and reopen, the drawer form is live exactly once', async () => {
          await page.goto('/contacts')
          const submissions = trackSubmissions(page, '/api/forms/new-contact/submissions')
          await page.locator('#open-new-contact-drawer').click()
          await expect(page.getByRole('dialog')).toBeVisible()
          await page.keyboard.press('Escape')
          await expect(page.getByRole('dialog')).toBeHidden()
          await page.locator('#open-new-contact-drawer').click()
          const drawer = page.getByRole('dialog')
          await expect(drawer).toBeVisible()
          await drawer.locator('[name="name"]').fill('Katherine Johnson')
          await drawer.locator('[name="email"]').fill('katherine@example.com')
          await drawer.locator('button[type="submit"]').click()
          await expect
            .poll(() => ({ ...submissions }), {
              message:
                'the reopened drawer form must submit through its runtime (POST /api/forms/new-contact/submissions)',
              timeout: 5000,
            })
            .toEqual({
              apiPosts: ['fetch /api/forms/new-contact/submissions'],
              documentRequests: [],
            })
          await expect
            .poll(
              async () =>
                (
                  await executeQuery(
                    "SELECT name FROM contacts WHERE email = 'katherine@example.com'"
                  )
                ).rows.length
            )
            .toBeGreaterThanOrEqual(1)
          expect(submissions.apiPosts, 'exactly one submission request').toHaveLength(1)
          const result = await executeQuery(
            "SELECT name FROM contacts WHERE email = 'katherine@example.com'"
          )
          expect(result.rows).toHaveLength(1)
        })
      }

      {
        await test.step('APP-PAGES-DRAWER-REGRESSION-3: a reader closes a drawer by its named button in their language', async () => {
          await startServerWithSchema(frenchDrawerSchema, { freshDatabase: true })
          await page.goto('/dashboard')
          await waitForIslandReady(page, '[data-island="sheet"]')
        })

        await test.step('APP-PAGES-DRAWER-009: Fermer closes the drawer and focus returns to its opener', async () => {
          await page.locator('#open-drawer-btn').click()
          await page
            .getByRole('dialog')
            .getByRole('button', { name: 'Fermer', exact: true })
            .click()
          await expect(page.getByRole('dialog')).toHaveCount(0)
          await expect(page.locator('#open-drawer-btn')).toBeFocused()
        })
      }

      {
        await test.step('APP-PAGES-DRAWER-REGRESSION-4: a drawer waits for the form inside it — APP-PAGES-DRAWER-010: Escape waits while the form sends, and the close button is disabled', async () => {
          await startServerWithSchema(inlineCrudFormDrawerSchema, { freshDatabase: true })
          const submissions = await holdRequests(page, NEW_CONTACT_SUBMISSIONS)
          await page.goto('/contacts')
          await page.locator('#open-new-contact-drawer').click()
          const drawer = page.getByRole('dialog')
          await drawer.locator('[name="name"]').fill('Grace Hopper')
          await drawer.locator('[name="email"]').fill('grace@example.com')
          const submit = drawer.locator('button[type="submit"]')
          await submit.click()
          await expectInFlight(submit, 'Sending…')
          expect(submissions.count()).toBe(1)
          const dismissed = await watchDismissal(page, '[role="dialog"]')
          await page.keyboard.press('Escape')
          expect(await dismissed()).toBe(false)
          await expect(drawer.getByRole('button', { name: 'Close', exact: true })).toBeDisabled()
          submissions.release()
          await expectAtRest(submit, 'Submit')
          expect(await dismissed()).toBe(false)
          await page.keyboard.press('Escape')
          await expect(page.getByRole('dialog')).toHaveCount(0)
        })
      }

      await test.step('APP-PAGES-DRAWER-REGRESSION-5 + APP-PAGES-DRAWER-011: the panel closes once the archive succeeds', async () => {
        await startServerWithSchema(contactPanelSchema, { freshDatabase: true })
        await answerArchive(page, 200)
        await page.goto('/contacts')
        await waitForIslandReady(page, '[data-island="sheet"]')
        await page.locator('#open-contact-panel').click()
        const panel = page.getByRole('dialog', { name: 'Grace Hopper' })
        await panel.getByRole('button', { name: 'Archive the contact' }).click()
        await expect(page.locator('[data-toast]', { hasText: 'Contact archived' })).toBeVisible()
        await expect(page.getByRole('dialog')).toHaveCount(0)
      })

      {
        // ── Story: APP-PAGES-DRAWER-SHEET-REGRESSION (-012..-015).
        // It runs before -016 and -017, whose boots are meant to fail.
        await test.step('APP-PAGES-DRAWER-SHEET-REGRESSION: a sales assistant filters the contacts from a sheet with a titled header and a footer of actions — APP-PAGES-DRAWER-015: the openSheet action opens the sheet', async () => {
          await startServerWithSchema(filterSheetApp({}), { freshDatabase: true })
          await page.goto('/contacts')
          await waitForIslandReady(page, '[data-island="sheet"]')
          await page.getByRole('button', { name: 'Refine the list' }).click()
          await expect(filterSheet(page)).toBeVisible()
        })

        await test.step('APP-PAGES-DRAWER-012: the sheet is named and described', async () => {
          await expect(filterSheet(page)).toHaveAccessibleDescription(
            'Narrow the list by company and city.'
          )
        })

        await test.step('APP-PAGES-DRAWER-013: the footer holds the actions', async () => {
          await expect(
            filterSheet(page).locator('[data-slot="sheet-footer"]').getByRole('button')
          ).toHaveText(['Reset', 'Apply filters'])
        })

        await test.step('APP-PAGES-DRAWER-014: without its close button, Escape closes it', async () => {
          await startServerWithSchema(filterSheetApp({ showCloseButton: false }))
          const sheet = await openFilterSheet(page)
          await expect(sheet.getByRole('button')).toHaveCount(2)
          await page.keyboard.press('Escape')
          await expect(sheet).toBeHidden()
        })
      }

      await test.step('APP-PAGES-DRAWER-018: a table-writing form closes its sheet when onSuccess.close is unset or true, and leaves it open when close is false', async () => {
        await startServerWithSchema(noteSheetsApp as never, { freshDatabase: true })
        await page.goto('/notes')
        await waitForIslandReady(page, '[data-island="sheet"]')
        const writeNote = async (opener: string, title: string) => {
          await page.getByRole('button', { name: opener, exact: true }).click()
          const sheet = page.getByRole('dialog', { name: opener })
          await expect(sheet).toBeVisible()
          await sheet.getByLabel('Title').fill(title)
          await sheet.locator('button[type="submit"]').click()
          await expect(page.locator('[data-toast]', { hasText: 'Note saved' }).last()).toBeVisible()
          return sheet
        }
        await expect(await writeNote('Quick note', 'Call the printer')).toBeHidden()
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(await writeNote('Closing note', 'Order more paper')).toBeHidden()
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(await writeNote('Open note', 'Book the meeting room')).toBeVisible()
        await expect
          .poll(async () => (await executeQuery('SELECT title FROM notes ORDER BY id')).rows)
          .toEqual([
            { title: 'Call the printer' },
            { title: 'Order more paper' },
            { title: 'Book the meeting room' },
          ])
      })

      await test.step('APP-PAGES-DRAWER-019: a sheet whose only opener sits in a tab panel not yet shown stays closed on load, and opens from that tab', async () => {
        await startServerWithSchema(tabbedNoteSheetApp, { freshDatabase: true })
        await page.goto('/notes')
        await waitForIslandReady(page, '[data-island="sheet"]')
        await expect(page.getByText('Three notes this week')).toBeVisible()
        await expect(page.locator('[data-slot="sheet-content"]')).toHaveCount(0)
        await expect(page.locator('#field-title')).toHaveCount(0)
        await page.getByRole('tab', { name: 'Notes' }).click()
        await page.getByRole('button', { name: 'Write a note' }).click()
        await expect(
          page.getByRole('dialog', { name: 'New note' }).getByLabel('Title')
        ).toBeVisible()
      })

      await test.step('APP-PAGES-DRAWER-016 + APP-PAGES-DRAWER-017: the retired drawer spellings are refused at boot, naming sheet and openSheet', async () => {
        await expect(
          startServerWithSchema(filterPanelTyped(['draw', 'er'].join('')))
        ).rejects.toThrow(/`drawerSide` belongs to the side panel, which is now `type: sheet`/)
        await expect(
          startServerWithSchema(filterButtonOpening(['open', 'Drawer'].join('')))
        ).rejects.toThrow(/`action: openDrawer` is now `action: openSheet`/)
      })
    }
  )

  // ── A drawer's close button is named (009)
  //
  // The drawer's `✕` is named in the page language — "Close", "Fermer" — like a dialog's (DEC-244,
  // DEC-247 point 13). The glyph stays out of the accessibility tree, the name is the dictionary's,
  // pressing it closes the drawer, and focus returns to the button that opened it.

  const frenchDrawerSchema = {
    ...drawerSchema,
    languages: {
      default: 'fr',
      supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
    },
    pages: [
      {
        ...drawerSchema.pages[0],
        meta: { lang: 'fr', title: 'Tableau de bord', description: 'Le tableau de bord' },
      },
    ],
  } as const

  test(
    'APP-PAGES-DRAWER-009: a drawer close button is named Close in the page language, closes the drawer and returns focus to its opener',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      for (const [schema, closeName] of [
        [drawerSchema, 'Close'],
        [frenchDrawerSchema, 'Fermer'],
      ] as const) {
        // GIVEN: the filters drawer, on an English then a French page
        await startServerWithSchema(schema)
        await page.goto('/dashboard')
        await waitForIslandReady(page, '[data-island="sheet"]')
        const opener = page.locator('#open-drawer-btn')

        // WHEN: the reader opens it
        await opener.click()
        const drawer = page.getByRole('dialog')
        await expect(drawer.getByText('Filter options go here.')).toBeVisible()

        // THEN: its one close button is named in the page language, and the
        // glyph is not what a screen reader hears
        const close = drawer.getByRole('button', { name: closeName, exact: true })
        await expect(close).toHaveCount(1)
        await expect(drawer.getByRole('button', { name: '✕' })).toHaveCount(0)

        // WHEN: the reader presses it
        await close.click()

        // THEN: the drawer closes and focus is back on the button that opened it
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(opener, closeName).toBeFocused()
      }
    }
  )

  test(
    'APP-PAGES-DRAWER-010: while a form in a drawer is sending, Escape does not close the drawer and its close button is disabled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the New contact drawer, its submission held open
      await startServerWithSchema(inlineCrudFormDrawerSchema)
      const submissions = await holdRequests(page, NEW_CONTACT_SUBMISSIONS)
      await page.goto('/contacts')
      await page.locator('#open-new-contact-drawer').click()
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()

      // WHEN: the reader adds a contact, then presses Escape while it is sending
      await drawer.locator('[name="name"]').fill('Grace Hopper')
      await drawer.locator('[name="email"]').fill('grace@example.com')
      const submit = drawer.locator('button[type="submit"]')
      await submit.click()
      await expectInFlight(submit, 'Sending…')
      expect(submissions.count()).toBe(1)
      const dismissed = await watchDismissal(page, '[role="dialog"]')
      await page.keyboard.press('Escape')

      // THEN: the drawer did not start to close, and its close button is disabled
      expect(await dismissed()).toBe(false)
      await expect(drawer.getByRole('button', { name: 'Close', exact: true })).toBeDisabled()

      // WHEN: the contact is saved
      submissions.release()

      // THEN: the drawer is still open, its form given back — the Escape made
      // while it sent was not kept for later
      await expectAtRest(submit, 'Submit')
      await expect(page.locator('[data-toast], [data-form-toast]').first()).toBeVisible()
      expect(await dismissed()).toBe(false)

      // WHEN (control): Escape is pressed now that nothing is pending
      await page.keyboard.press('Escape')

      // THEN: the drawer closes
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
  )

  // ── The retired spellings (016, 017)
  //
  // The panel that slides in from an edge is `type: sheet`, the name shadcn/ui
  // gives it, and the action that opens one is `action: openSheet`. The name `drawer` is shadcn's
  // panel rising from the bottom edge, so a bare `type: drawer` is that panel; a `type: drawer`
  // still carrying a side panel's key (`drawerSide`, `drawerSize`, …) is refused at boot, key by
  // key, with `sheet` in the message, because the whole migration is one rename and the author
  // should not have to look it up. The retired spellings are assembled from pieces so no migration
  // sweep over this file rewrites the very input the assertions refuse.

  /** The filter panel of `drawerSchema`, re-declared under `type`. */
  const filterPanelTyped = (type: string) =>
    ({
      ...drawerSchema,
      pages: [
        {
          ...drawerSchema.pages[0],
          components: [
            drawerSchema.pages[0].components[0],
            { ...drawerSchema.pages[0].components[1], type },
          ],
        },
      ],
    }) as unknown as AppEncoded

  /** A button opening the filter panel through the action named `action`. */
  const filterButtonOpening = (action: string) =>
    ({
      ...drawerSchema,
      pages: [
        {
          ...drawerSchema.pages[0],
          components: [
            {
              type: 'button',
              content: 'Open Filters',
              action: { action, component: 'filter-drawer' },
            },
            drawerSchema.pages[0].components[1],
          ],
        },
      ],
    }) as unknown as AppEncoded

  test(
    'APP-PAGES-DRAWER-016: type: drawer with drawerSide is refused at boot, naming type: sheet',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the filter panel declared under its old name, keeping the
      // `drawerSide` and `drawerSize` it always carried
      const retiredType = ['draw', 'er'].join('')

      // WHEN: the app boots
      // THEN: the boot fails on the side panel's keys, the message names
      // `type: sheet` as the type they belong to, and it says every key carries
      // over — the author renames `type` and touches nothing else
      const boot = startServerWithSchema(filterPanelTyped(retiredType))
      await expect(boot).rejects.toThrow(
        /`drawerSide` belongs to the side panel, which is now `type: sheet`: rename the `type` to\s+`sheet` and keep every key\./
      )
      await expect(boot).rejects.toThrow(
        /`drawerSize` belongs to the side panel, which is now `type: sheet`/
      )
    }
  )

  test(
    'APP-PAGES-DRAWER-017: the retired openDrawer action is refused at boot, naming action: openSheet',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button opening the filter panel through the action's old name
      const retiredAction = ['open', 'Drawer'].join('')

      // WHEN: the app boots
      // THEN: the boot fails, and the message names the action that replaces it
      await expect(startServerWithSchema(filterButtonOpening(retiredAction))).rejects.toThrow(
        /`action: openDrawer` is now `action: openSheet`, the name shadcn\/ui gives the panel that slides in from an edge\./
      )

      // AND: the same button written with `openSheet` boots and serves the page,
      // so the refusal is about the old name and not about the button
      await startServerWithSchema(filterButtonOpening('openSheet'))
      await page.goto('/dashboard')
      await expect(page.getByRole('button', { name: 'Open Filters' })).toBeVisible()
    }
  )
})

// A regex, not a glob: an embedded form posts to `…/submissions?surface=embed`, which a glob ending in `/submissions` does not match.
const NEW_CONTACT_SUBMISSIONS = /\/api\/forms\/new-contact\/submissions(\?|$)/

// ── An action inside the drawer can close it (APP-PAGES-DRAWER-011) ─────────
//
// A control inside a drawer may set `onSuccess.close`: once its request
// succeeds the drawer closes, after the toast. A failure closes nothing.

const ARCHIVE_ENDPOINT = /\/api\/mock\/contacts\/archive(\?|$)/

/** A contacts page whose side panel archives the contact and closes behind the reader. */
const contactPanelSchema = {
  name: 'contacts-desk',
  pages: [
    {
      id: '1',
      name: 'contacts',
      path: '/contacts',
      components: [
        {
          type: 'button',
          props: {
            id: 'open-contact-panel',
            label: 'Grace Hopper',
            interactions: { click: { modal: 'contact-panel' } },
          },
        },
        {
          type: 'sheet',
          props: { id: 'contact-panel', title: 'Grace Hopper' },
          drawerSide: 'right',
          drawerSize: 'md',
          children: [
            { type: 'text', element: 'p', content: 'Last contacted on 3 September.' },
            {
              type: 'button',
              content: 'Archive the contact',
              action: {
                type: 'fetch',
                method: 'POST',
                url: '/api/mock/contacts/archive',
                onSuccess: { type: 'toast', message: 'Contact archived', close: true },
                onError: {
                  type: 'toast',
                  variant: 'destructive',
                  message: 'The contact could not be archived',
                },
              },
            },
          ],
        },
      ],
    },
  ],
} as const

/** Answer every POST to `url` with `status`, replacing any earlier answer. */
async function answerArchive(page: Page, status: number): Promise<void> {
  await page.unroute(ARCHIVE_ENDPOINT)
  await page.route(ARCHIVE_ENDPOINT, (route) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(status < 300 ? { archived: true } : { error: 'Contact is locked' }),
    })
  )
}

test.describe('US-PAGES-OVERLAYS-002: Drawer Component — closing from inside', () => {
  test(
    'APP-PAGES-DRAWER-011: a button inside a drawer whose onSuccess sets close closes the drawer once its request succeeds, and a refused request leaves it open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the contact side panel, open
      await startServerWithSchema(contactPanelSchema)
      await answerArchive(page, 200)
      await page.goto('/contacts')
      await waitForIslandReady(page, '[data-island="sheet"]')
      await page.locator('#open-contact-panel').click()
      const panel = page.getByRole('dialog', { name: 'Grace Hopper' })
      await expect(panel).toBeVisible()

      // WHEN: the reader archives the contact from the panel
      await panel.getByRole('button', { name: 'Archive the contact' }).click()

      // THEN: the archive is confirmed and the panel closes behind them
      await expect(page.locator('[data-toast]', { hasText: 'Contact archived' })).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // GIVEN: the panel open again, the next archive about to be refused
      await answerArchive(page, 409)
      await page.locator('#open-contact-panel').click()
      await expect(panel).toBeVisible()

      // WHEN: the reader archives again
      await panel.getByRole('button', { name: 'Archive the contact' }).click()

      // THEN: the refusal is shown and the panel stays open
      await expect(
        page.locator('[data-toast]', { hasText: 'The contact could not be archived' })
      ).toBeVisible()
      await expect(panel).toBeVisible()
    }
  )
})

/**
 * A notes page with three sheets, each placing a table-writing form that
 * confirms with a toast: one leaves `onSuccess.close` unset, one sets it `true`, one sets it
 * `false`.
 */
/**
 * A notes page whose tabs keep the only `openSheet` button in the second
 * panel, so on load that button exists only in the deferred panel.
 * APP-PAGES-DRAWER-019.
 */
const tabbedNoteSheetApp = {
  name: 'tabbed-note-sheet-app',
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-note',
      title: 'New note',
      submitTo: { table: 'notes' },
      fields: [{ kind: 'table-field' as const, column: 'title', label: 'Title', required: true }],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'notes',
      path: '/notes',
      components: [
        {
          type: 'tabs',
          defaultTab: 'overview',
          panels: [
            { id: 'overview', label: 'Overview' },
            { id: 'notes', label: 'Notes' },
          ],
          children: [
            { type: 'text', content: 'Three notes this week' },
            {
              type: 'button',
              label: 'Write a note',
              action: { action: 'openSheet', component: 'note-sheet' },
            },
          ],
        },
        {
          type: 'sheet',
          id: 'note-sheet',
          title: 'New note',
          children: [{ type: 'form', formRef: 'new-note', showHeader: false }],
        },
      ],
    },
  ],
} as const

const noteSheetsApp = {
  name: 'note-sheets-app',
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: (
    [
      ['quick-note', undefined],
      ['closing-note', true],
      ['open-note', false],
    ] as const
  ).map(([name, close], index) => ({
    id: index + 1,
    name,
    title: 'New note',
    submitTo: { table: 'notes' },
    onSuccess: {
      type: 'toast' as const,
      message: 'Note saved',
      variant: 'success' as const,
      ...(close === undefined ? {} : { close }),
    },
    fields: [{ kind: 'table-field' as const, column: 'title', label: 'Title', required: true }],
  })),
  pages: [
    {
      id: '1',
      name: 'notes',
      path: '/notes',
      components: [
        {
          type: 'button',
          label: 'Quick note',
          action: { action: 'openSheet', component: 'quick-sheet' },
        },
        {
          type: 'button',
          label: 'Closing note',
          action: { action: 'openSheet', component: 'closing-sheet' },
        },
        {
          type: 'button',
          label: 'Open note',
          action: { action: 'openSheet', component: 'open-sheet' },
        },
        {
          type: 'sheet',
          id: 'quick-sheet',
          title: 'Quick note',
          children: [{ type: 'form', formRef: 'quick-note', showHeader: false }],
        },
        {
          type: 'sheet',
          id: 'closing-sheet',
          title: 'Closing note',
          children: [{ type: 'form', formRef: 'closing-note', showHeader: false }],
        },
        {
          type: 'sheet',
          id: 'open-sheet',
          title: 'Open note',
          children: [{ type: 'form', formRef: 'open-note', showHeader: false }],
        },
      ],
    },
  ],
}

test.describe('US-PAGES-OVERLAYS-002: a sheet closes behind the form inside it', () => {
  test(
    'APP-PAGES-DRAWER-018: a table-writing form inside a sheet closes the sheet after its toast when onSuccess.close is unset or true, and leaves it open when close is false',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the notes page and its three sheets
      await startServerWithSchema(noteSheetsApp as never)
      await page.goto('/notes')
      await waitForIslandReady(page, '[data-island="sheet"]')

      const writeNote = async (opener: string, title: string) => {
        await page.getByRole('button', { name: opener, exact: true }).click()
        const sheet = page.getByRole('dialog', { name: opener })
        await expect(sheet).toBeVisible()
        await sheet.getByLabel('Title').fill(title)
        await sheet.locator('button[type="submit"]').click()
        await expect(page.locator('[data-toast]', { hasText: 'Note saved' }).last()).toBeVisible()
        return sheet
      }

      // WHEN: a note is saved from the sheet whose form leaves close unset
      const quick = await writeNote('Quick note', 'Call the printer')

      // THEN: the sheet closes behind the toast
      await expect(quick).toBeHidden()
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // WHEN: a note is saved from the sheet whose form sets close: true
      const closing = await writeNote('Closing note', 'Order more paper')

      // THEN: that sheet closes too
      await expect(closing).toBeHidden()
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // WHEN: a note is saved from the sheet whose form sets close: false
      const open = await writeNote('Open note', 'Book the meeting room')

      // THEN: that sheet stays open for the next note
      await expect(open).toBeVisible()

      // AND: the three notes were written
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM notes ORDER BY id')).rows)
        .toEqual([
          { title: 'Call the printer' },
          { title: 'Order more paper' },
          { title: 'Book the meeting room' },
        ])
    }
  )
})

// ── Sheet header, footer and open road
//
// The side panel is `type: sheet`. It takes shadcn's SheetHeader/SheetFooter keys — `title`,
// `description`, `footer`, `showCloseButton` — and opens from a button whose action is `openSheet`
// as well as from a trigger naming its id (Reference: shadcn/ui Sheet). The side panel's island is
// `data-island="sheet"`; `drawer` is the panel rising from the bottom.

/** A contacts page with a filter sheet, opened by a trigger or by an `openSheet` action. */
const filterSheetApp = (sheet: Record<string, unknown>) => ({
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'contacts',
      path: '/contacts',
      meta: { lang: 'en-US', title: 'Contacts', description: 'Every contact' },
      components: [
        {
          type: 'button',
          props: {
            id: 'open-filters',
            label: 'Filters',
            interactions: { click: { modal: 'filter-sheet' } },
          },
        },
        {
          type: 'button',
          label: 'Refine the list',
          action: { action: 'openSheet', component: 'filter-sheet' },
        },
        {
          type: 'sheet',
          props: { id: 'filter-sheet' },
          drawerSide: 'right',
          title: 'Filter contacts',
          description: 'Narrow the list by company and city.',
          children: [
            { type: 'input', props: { id: 'filter-company', name: 'company' } },
            { type: 'input', props: { id: 'filter-city', name: 'city' } },
          ],
          footer: [
            { type: 'button', variant: 'outline', label: 'Reset' },
            { type: 'button', label: 'Apply filters' },
          ],
          ...sheet,
        },
      ],
    },
  ],
})

/** The open filter sheet, found by the name its `title` gives it. */
const filterSheet = (page: Page) => page.getByRole('dialog', { name: 'Filter contacts' })

const openFilterSheet = async (page: Page) => {
  await page.goto('/contacts')
  await waitForIslandReady(page, '[data-island="sheet"]')
  await page.locator('#open-filters').click()
  await expect(filterSheet(page)).toBeVisible()
  return filterSheet(page)
}

test.describe('US-PAGES-OVERLAYS-002: sheet header, footer and open road', () => {
  test(
    'APP-PAGES-DRAWER-012: title and description name and describe the sheet',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A filter sheet declaring its title and description as keys
      await startServerWithSchema(filterSheetApp({}))

      // WHEN: The sheet is opened
      const sheet = await openFilterSheet(page)

      // THEN: The title is its accessible name and is drawn as its heading …
      await expect(sheet.getByText('Filter contacts', { exact: true })).toBeVisible()

      // … and the description is drawn and announced as its description
      await expect(sheet.getByText('Narrow the list by company and city.')).toBeVisible()
      await expect(sheet).toHaveAccessibleDescription('Narrow the list by company and city.')
    }
  )

  test(
    'APP-PAGES-DRAWER-013: footer draws its components in the sheet footer, below the body',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: The filter sheet with its Reset and Apply actions in the footer
      await startServerWithSchema(filterSheetApp({}))

      // WHEN: The sheet is opened
      const sheet = await openFilterSheet(page)

      // THEN: The footer holds both actions, in order …
      const footer = sheet.locator('[data-slot="sheet-footer"]')
      await expect(footer.getByRole('button')).toHaveText(['Reset', 'Apply filters'])

      // … below the last field of the body
      const lastField = await sheet.locator('#filter-city').boundingBox()
      const footerBox = await footer.boundingBox()
      expect(lastField && footerBox).toBeTruthy()
      if (!lastField || !footerBox) return
      expect(footerBox.y).toBeGreaterThanOrEqual(lastField.y + lastField.height)
    }
  )

  test(
    'APP-PAGES-DRAWER-014: showCloseButton false draws no close button, and Escape still closes the sheet',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: The filter sheet without its close button
      await startServerWithSchema(filterSheetApp({ showCloseButton: false }))

      // WHEN: The sheet is opened
      const sheet = await openFilterSheet(page)

      // THEN: No close button is drawn, whatever its name — only the two footer
      // actions are buttons
      await expect(sheet.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0)
      await expect(sheet.getByRole('button')).toHaveCount(2)

      // WHEN: The reader presses Escape
      await page.keyboard.press('Escape')

      // THEN: The sheet closes all the same
      await expect(sheet).toBeHidden()
    }
  )

  test(
    'APP-PAGES-DRAWER-015: a button whose action is openSheet opens the sheet it names, as a trigger naming its id does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: The contacts page, with a trigger and an openSheet button for one sheet
      await startServerWithSchema(filterSheetApp({}))
      await page.goto('/contacts')
      await waitForIslandReady(page, '[data-island="sheet"]')

      // WHEN: The reader presses the button whose action opens the sheet
      await page.getByRole('button', { name: 'Refine the list' }).click()

      // THEN: The filter sheet is open
      await expect(filterSheet(page)).toBeVisible()

      // WHEN: It is closed and the trigger naming its id is pressed instead
      await page.keyboard.press('Escape')
      await expect(filterSheet(page)).toBeHidden()
      await page.locator('#open-filters').click()

      // THEN: The same sheet opens again — one sheet, two roads
      await expect(filterSheet(page)).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DRAWER-019: a sheet whose only opener sits in a tab panel not yet shown stays closed on load, and opens from that tab',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a notes page with two tabs, Overview and Notes; the only
      //        button opening the new-note sheet sits in the Notes tab, which
      //        is not the one shown when the page opens
      await startServerWithSchema(tabbedNoteSheetApp, { freshDatabase: true })

      // WHEN: a reader opens the page
      await page.goto('/notes')
      await waitForIslandReady(page, '[data-island="sheet"]')
      await expect(page.getByText('Three notes this week')).toBeVisible()

      // THEN: no sheet covers the page, and its form, where focus would move,
      //       is not drawn
      await expect(page.locator('[data-slot="sheet-content"]')).toHaveCount(0)
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.locator('#field-title')).toHaveCount(0)

      // WHEN: she switches to the Notes tab and presses its button
      await page.getByRole('tab', { name: 'Notes' }).click()
      await page.getByRole('button', { name: 'Write a note' }).click()

      // THEN: the sheet opens with its form
      const sheet = page.getByRole('dialog', { name: 'New note' })
      await expect(sheet).toBeVisible()
      await expect(sheet.getByLabel('Title')).toBeVisible()
    }
  )
})
