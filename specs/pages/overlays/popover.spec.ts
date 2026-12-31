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
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Popover Component
 *
 * APP-PAGES-POPOVER-004 (submission) guards that a form inside a popover submits
 * through its configured action. The popover island injects its server-rendered
 * body (`childrenHtml`) only when it opens, so a `crud-form` marker inside it has
 * to be mounted at that moment; otherwise its `<form>` has no submit handler and
 * the browser submits it natively (a document GET to the current URL carrying
 * the field values) instead of a `fetch` POST to `/api/tables/<table>/records`.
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
 * A "Quick add" popover whose floating panel places the `quick-add` form
 * (`forms[]`, writing to `tasks`) with `formRef` — the shape an app writes for
 * an inline "add a task" affordance next to a list.
 */
const quickAddPopoverSchema = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'quick-add',
      title: 'Quick add',
      submitTo: { table: 'tasks' },
      fields: [{ kind: 'table-field' as const, column: 'title', required: true }],
      onSuccess: { type: 'toast' as const, message: 'Task added' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'tasks',
      path: '/tasks',
      components: [
        {
          type: 'popover',
          props: { id: 'quick-add-popover' },
          floatingSide: 'bottom',
          floatingAlign: 'start',
          children: [
            { type: 'button', props: { id: 'quick-add-trigger', label: 'Quick add' } },
            {
              type: 'container',
              element: 'section',
              props: { id: 'quick-add-panel' },
              children: [{ type: 'form', props: { id: 'quick-add-form' }, formRef: 'quick-add' }],
            },
          ],
        },
      ],
    },
  ],
} as const

// ── The trigger is a button like the others ────────────────────
//
// A popover's trigger looks like every other button on the page, as a dialog's or a drawer's does.
// Compared through computed styles with a sibling button of the same kind, before and after the
// island mounts.

/** A notes toolbar: a Quick note popover beside a plain Archive button. */
const notesToolbarSchema = {
  name: 'notes-toolbar-app',
  pages: [
    {
      id: '1',
      name: 'notes',
      path: '/notes',
      meta: { lang: 'en-US', title: 'Notes', description: 'Meeting notes' },
      components: [
        {
          type: 'flex',
          props: { id: 'notes-toolbar', className: 'flex gap-2' },
          children: [
            {
              type: 'popover',
              props: { id: 'quick-note-popover' },
              floatingSide: 'bottom',
              floatingAlign: 'start',
              children: [
                { type: 'button', props: { id: 'quick-note-trigger', label: 'Quick note' } },
                {
                  type: 'container',
                  element: 'section',
                  props: { id: 'quick-note-panel' },
                  children: [{ type: 'text', element: 'p', content: 'Jot down an action item.' }],
                },
              ],
            },
            { type: 'button', props: { id: 'archive-button', label: 'Archive' } },
          ],
        },
      ],
    },
  ],
} as const

/** The properties that make a button look like one. */
const BUTTON_LOOK = [
  'background-color',
  'color',
  'border-radius',
  'padding-left',
  'padding-right',
  'height',
  'font-weight',
] as const

async function buttonLook(control: Locator) {
  return control.evaluate(
    (el, properties) =>
      Object.fromEntries(
        properties.map((name) => [name, getComputedStyle(el).getPropertyValue(name)])
      ),
    [...BUTTON_LOOK]
  )
}

test.describe('US-PAGES-OVERLAYS-003: Popover Component', () => {
  const popoverSchema = {
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'demo',
        path: '/demo',
        components: [
          {
            type: 'popover',
            props: { id: 'settings-popover' },
            floatingSide: 'bottom',
            floatingAlign: 'start',
            children: [
              {
                type: 'button',
                props: { id: 'popover-trigger', label: 'Open Popover' },
              },
              {
                type: 'container',
                element: 'section',
                props: { id: 'popover-content' },
                children: [
                  { type: 'text', element: 'h2', props: { level: 'h4' }, content: 'Dimensions' },
                  { type: 'text', element: 'p', content: 'Set the dimensions for the layer.' },
                ],
              },
            ],
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-POPOVER-001: type: popover renders content on trigger click',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a popover trigger
      await startServerWithSchema(popoverSchema)
      await page.goto('/demo')

      // WHEN: user clicks the trigger button
      await page.locator('#popover-trigger').click()

      // THEN: the popover content becomes visible
      await expect(page.getByText('Dimensions', { exact: true })).toBeVisible()
      await expect(page.getByText('Set the dimensions for the layer.')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-POPOVER-002: clicking the trigger again or clicking outside closes the popover',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an open popover
      await startServerWithSchema(popoverSchema)
      await page.goto('/demo')
      await page.locator('#popover-trigger').click()
      await expect(page.getByText('Dimensions', { exact: true })).toBeVisible()

      // WHEN: user clicks outside the popover
      await page.locator('body').click({ position: { x: 10, y: 10 } })

      // THEN: the popover content is hidden
      await expect(page.getByText('Dimensions', { exact: true })).toBeHidden()
    }
  )

  test(
    'APP-PAGES-POPOVER-003: floatingSide and floatingAlign control popover positioning',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a popover configured with floatingSide: bottom, floatingAlign: start
      await startServerWithSchema(popoverSchema)
      await page.goto('/demo')

      // WHEN: user opens the popover
      await page.locator('#popover-trigger').click()

      // THEN: the popover content is positioned below and aligned to the start of the trigger
      const trigger = await page.locator('#popover-trigger').boundingBox()
      const popoverContent = page.getByText('Dimensions', { exact: true })
      await expect(popoverContent).toBeVisible()
      const contentBox = await popoverContent.locator('..').boundingBox()
      // Content should be below the trigger
      if (trigger && contentBox) {
        expect(contentBox.y).toBeGreaterThanOrEqual(trigger.y + trigger.height - 5)
      }
    }
  )

  test(
    'APP-PAGES-POPOVER-004: a form placed with formRef inside a popover submits through its runtime and creates the record, never a native browser submit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a page whose "Quick add" popover holds an inline crud-create
      // form on `tasks`
      await startServerWithSchema(quickAddPopoverSchema)
      await page.goto('/tasks')
      const submissions = trackSubmissions(page, '/api/forms/quick-add/submissions')

      // WHEN: the user opens the popover, fills the form and submits it
      await page.locator('#quick-add-trigger').click()
      const title = page.locator('#quick-add-panel [name="title"]:visible')
      await expect(title).toBeVisible()
      await title.fill('Draft the quarterly report')
      await page.locator('#quick-add-panel button[type="submit"]:visible').click()

      // THEN: the form runtime sends exactly one fetch POST to the form's submissions
      // API, and the browser issues NO document request (a native submit shows
      // up there as a GET to /tasks carrying the field values)
      await expect
        .poll(() => ({ ...submissions }), {
          message:
            'the form inside the popover must submit through its runtime (POST /api/forms/quick-add/submissions), not a native browser submit',
          timeout: 5000,
        })
        .toEqual({ apiPosts: ['fetch /api/forms/quick-add/submissions'], documentRequests: [] })
      // AND: the URL gained no query string carrying the field values
      expect(new URL(page.url()).search, 'the URL must not carry the form values').toBe('')
      // AND: the record exists (polled: the request is observed when SENT)
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM tasks')).rows)
        .toEqual([{ title: 'Draft the quarterly report' }])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-POPOVER-REGRESSION: user can open and close popover content, and submit a form inside it',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, browser }) => {
      await startServerWithSchema(popoverSchema)
      await page.goto('/demo')

      await test.step('APP-PAGES-POPOVER-001: trigger click shows popover', async () => {
        await page.locator('#popover-trigger').click()
        await expect(page.getByText('Dimensions', { exact: true })).toBeVisible()
      })

      await test.step('APP-PAGES-POPOVER-002: clicking outside closes popover', async () => {
        await page.locator('body').click({ position: { x: 10, y: 10 } })
        await expect(page.getByText('Dimensions', { exact: true })).toBeHidden()
      })

      await test.step('APP-PAGES-POPOVER-003: the popover is positioned below its trigger', async () => {
        // The @spec boots `popoverSchema` — the very schema this regression boots — so no re-render
        // is needed, only re-opening the popover the previous step closed.
        await page.locator('#popover-trigger').click()

        const triggerBox = await page.locator('#popover-trigger').boundingBox()
        const popoverContent = page.getByText('Dimensions', { exact: true })
        await expect(popoverContent).toBeVisible()
        const contentBox = await popoverContent.locator('..').boundingBox()

        // Asserted, not guarded: the @spec wraps the comparison in
        // `if (trigger && contentBox)`, which passes silently when either box
        // is missing.
        expect(triggerBox).not.toBeNull()
        expect(contentBox).not.toBeNull()
        expect(contentBox!.y).toBeGreaterThanOrEqual(triggerBox!.y + triggerBox!.height - 5)
      })

      await test.step('APP-PAGES-POPOVER-004: a form placed with formRef inside a popover submits through its runtime', async () => {
        await startServerWithSchema(quickAddPopoverSchema)
        await page.goto('/tasks')
        const submissions = trackSubmissions(page, '/api/forms/quick-add/submissions')
        await page.locator('#quick-add-trigger').click()
        const title = page.locator('#quick-add-panel [name="title"]:visible')
        await expect(title).toBeVisible()
        await title.fill('Draft the quarterly report')
        await page.locator('#quick-add-panel button[type="submit"]:visible').click()
        await expect
          .poll(() => ({ ...submissions }), {
            message:
              'the form inside the popover must submit through its runtime (POST /api/forms/quick-add/submissions), not a native browser submit',
            timeout: 5000,
          })
          .toEqual({ apiPosts: ['fetch /api/forms/quick-add/submissions'], documentRequests: [] })
        await expect
          .poll(async () => (await executeQuery('SELECT title FROM tasks')).rows)
          .toEqual([{ title: 'Draft the quarterly report' }])
      })

      await test.step('APP-PAGES-POPOVER-005: a click outside waits while the form in the popover sends', async () => {
        await startServerWithSchema(quickAddPopoverSchema, { freshDatabase: true })
        const submissions = await holdRequests(page, QUICK_ADD_SUBMISSIONS)
        await page.goto('/tasks')
        await page.locator('#quick-add-trigger').click()
        await page.locator('#quick-add-panel [name="title"]:visible').fill('Book the venue')
        const submit = page.locator('#quick-add-panel button[type="submit"]:visible')
        await submit.click()
        await expectInFlight(submit, 'Sending…')
        const dismissed = await watchDismissal(page, '[role="dialog"]')
        await page.locator('body').click({ position: { x: 5, y: 5 } })
        expect(await dismissed()).toBe(false)
        submissions.release()
        await expectAtRest(submit, 'Submit')
        expect(await dismissed()).toBe(false)
        await page.locator('body').click({ position: { x: 5, y: 5 } })
        await expect(page.locator('#quick-add-panel [name="title"]:visible')).toHaveCount(0)
      })

      await startServerWithSchema(densitySchema, { freshDatabase: true })
      await answerDensity(page, 200)

      await test.step('APP-PAGES-POPOVER-REGRESSION-2 + APP-PAGES-POPOVER-006: the popover closes once the setting is saved', async () => {
        await page.goto('/report')
        await page.locator('#page-trigger').click()
        await page.getByRole('button', { name: 'Use the compact density' }).click()
        await expect(page.locator('[data-toast]', { hasText: 'Density saved' })).toBeVisible()
        await expect(page.getByText('Show more rows on each screen.')).toBeHidden()
      })

      await test.step('APP-PAGES-POPOVER-007: inside a dialog, only the popover closes', async () => {
        await page.goto('/report')
        await page.locator('#open-display-dialog').click()
        const dialog = page.getByRole('dialog', { name: 'Display settings' })
        await dialog.locator('#dialog-trigger').click()
        await page.getByRole('button', { name: 'Use the compact density' }).press('Enter')
        await expect(page.getByText('Show more rows on each screen.')).toBeHidden()
        await expect(dialog).toBeVisible()
      })

      {
        // APP-PAGES-POPOVER-TRIGGER-REGRESSION
        await test.step('APP-PAGES-POPOVER-TRIGGER-REGRESSION: boot its app', async () => {
          await startServerWithSchema(notesToolbarSchema, { freshDatabase: true })
        })

        await test.step('APP-PAGES-POPOVER-008: the trigger matches its sibling button before and after the island mounts', async () => {
          await page.goto('/notes')
          const trigger = page.locator('#quick-note-trigger')
          await expect(trigger).toBeEnabled()
          expect(await buttonLook(trigger)).toEqual(
            await buttonLook(page.locator('#archive-button'))
          )
          const noScript = await browser.newContext({ javaScriptEnabled: false })
          const still = await noScript.newPage()
          await still.goto(page.url())
          expect(await buttonLook(still.locator('#quick-note-trigger'))).toEqual(
            await buttonLook(still.locator('#archive-button'))
          )
          await noScript.close()
        })
      }

      await test.step('APP-PAGES-POPOVER-009: a first-child button names the trigger by its own words', async () => {
        await startServerWithSchema(orderPopoverSchema, { freshDatabase: true })
        await page.goto('/orders/1043')
        const trigger = page.locator('[data-slot="popover-trigger"]').first()
        await expect(trigger).toBeEnabled()
        await expect(trigger).toHaveText('Order 1043')
        await expect(trigger).toHaveAccessibleName('Order 1043')
        await expect(page.getByRole('button', { name: 'Open', exact: true })).toHaveCount(0)
        await trigger.click()
        await expect(page.getByText('Paid by card.')).toBeVisible()
        await page.keyboard.press('Escape')
        const delivery = page.locator('[data-slot="popover-trigger"]').nth(1)
        await expect(delivery).toHaveText('Delivery')
        await delivery.click()
        await expect(page.getByText('Ships within two days.')).toBeVisible()
        const noScript = await browser.newContext({ javaScriptEnabled: false })
        const still = await noScript.newPage()
        await still.goto(page.url())
        await expect(still.locator('[data-slot="popover-trigger"]')).toHaveText([
          'Order 1043',
          'Delivery',
        ])
        await noScript.close()
      })

      await test.step('APP-PAGES-POPOVER-010: with no button first, every child is in the panel and the trigger reads the built-in word', async () => {
        await startServerWithSchema(deliveryNotePopoverSchema, { freshDatabase: true })
        await page.goto('/fr/livraison')
        const frenchTrigger = page.locator('[data-slot="popover-trigger"]')
        await expect(frenchTrigger).toBeEnabled()
        await expect(frenchTrigger).toHaveText('Ouvrir')
        await frenchTrigger.click()
        await expect(page.getByText('Expédiée sous deux jours.')).toBeVisible()
        await page.goto('/delivery')
        const englishTrigger = page.locator('[data-slot="popover-trigger"]')
        await expect(englishTrigger).toHaveText('Open')
        await englishTrigger.click()
        await expect(page.getByText('Ships within two days.')).toBeVisible()
      })

      await test.step('APP-PAGES-POPOVER-011: two same-named fields in two popovers get two ids, kept on every serve, and an authored id is kept', async () => {
        await startServerWithSchema(quantityPopoversSchema, { freshDatabase: true })
        await page.goto('/pottery-order')
        const controlIdIn = async (trigger: string, label: string) => {
          await page.getByRole('button', { name: trigger }).click()
          const control = page.getByLabel(label, { exact: true })
          await expect(control).toBeVisible()
          const id = await control.getAttribute('id')
          await page.keyboard.press('Escape')
          await expect(control).toHaveCount(0)
          return id
        }
        const bowls = await controlIdIn('Bowls', 'Quantity')
        const plates = await controlIdIn('Plates', 'Quantity')
        expect(bowls).toBeTruthy()
        expect(plates).toBeTruthy()
        expect(plates).not.toBe(bowls)
        expect(await controlIdIn('Plates', 'Gift note')).toBe('gift-note')
        await page.reload()
        expect(await controlIdIn('Bowls', 'Quantity')).toBe(bowls)
        expect(await controlIdIn('Plates', 'Quantity')).toBe(plates)
      })
    }
  )

  test(
    'APP-PAGES-POPOVER-005: while a form in a popover is sending, a click outside does not close it, and once answered it does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the Quick add popover, its submission held open
      await startServerWithSchema(quickAddPopoverSchema)
      const submissions = await holdRequests(page, QUICK_ADD_SUBMISSIONS)
      await page.goto('/tasks')
      await page.locator('#quick-add-trigger').click()
      const title = page.locator('#quick-add-panel [name="title"]:visible')
      await expect(title).toBeVisible()

      // WHEN: the reader adds a task, then clicks outside while it is sending
      await title.fill('Book the venue')
      const submit = page.locator('#quick-add-panel button[type="submit"]:visible')
      await submit.click()
      await expectInFlight(submit, 'Sending…')
      const dismissed = await watchDismissal(page, '[role="dialog"]')
      await page.locator('body').click({ position: { x: 5, y: 5 } })

      // THEN: the popover did not start to close
      expect(await dismissed()).toBe(false)

      // WHEN: the task is saved
      submissions.release()

      // THEN: the popover is still open, its form given back
      await expectAtRest(submit, 'Submit')
      expect(await dismissed()).toBe(false)

      // WHEN (control): a click outside now that nothing is pending
      await page.locator('body').click({ position: { x: 5, y: 5 } })

      // THEN: the popover closes
      await expect(page.locator('#quick-add-panel [name="title"]:visible')).toHaveCount(0)
    }
  )
})

// The embedded form posts with its surface in the query (`?surface=embed`), so match it too
const QUICK_ADD_SUBMISSIONS = /\/api\/forms\/quick-add\/submissions(\?|$)/

// ── An action inside the popover can close it (APP-PAGES-POPOVER-006, -007) ──
//
// A control inside a popover may set `onSuccess.close`: once its request
// succeeds the popover closes, after the toast. Nested in a dialog, only the
// popover closes — the innermost overlay the reader was looking at.

const DENSITY_ENDPOINT = /\/api\/mock\/preferences\/density(\?|$)/

/** The density quick setting: a popover holding a button that applies it and closes. */
const densityPopover = (id: string) => ({
  type: 'popover',
  props: { id: `${id}-popover` },
  floatingSide: 'bottom',
  floatingAlign: 'start',
  children: [
    { type: 'button', props: { id: `${id}-trigger`, label: 'Density' } },
    {
      type: 'container',
      element: 'section',
      props: { id: `${id}-panel` },
      children: [
        { type: 'text', element: 'p', content: 'Show more rows on each screen.' },
        {
          type: 'button',
          content: 'Use the compact density',
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/mock/preferences/density',
            onSuccess: { type: 'toast', message: 'Density saved', close: true },
            onError: {
              type: 'toast',
              variant: 'destructive',
              message: 'The density could not be saved',
            },
          },
        },
      ],
    },
  ],
})

/** A report page with the density popover on the page, and another inside a dialog. */
const densitySchema = {
  name: 'report-viewer',
  pages: [
    {
      id: '1',
      name: 'report',
      path: '/report',
      components: [
        densityPopover('page'),
        {
          type: 'button',
          props: {
            id: 'open-display-dialog',
            label: 'Display settings',
            interactions: { click: { modal: 'display-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'display-dialog', title: 'Display settings' },
          children: [
            { type: 'text', element: 'p', content: 'How the report is laid out.' },
            densityPopover('dialog'),
          ],
        },
      ],
    },
  ],
}

/** Answer every POST to the density endpoint with `status`, replacing any earlier answer. */
async function answerDensity(page: Page, status: number): Promise<void> {
  await page.unroute(DENSITY_ENDPOINT)
  await page.route(DENSITY_ENDPOINT, (route) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(status < 300 ? { density: 'compact' } : { error: 'Read-only profile' }),
    })
  )
}

test.describe('US-PAGES-OVERLAYS-003: Popover Component — closing from inside', () => {
  test(
    'APP-PAGES-POPOVER-006: a button inside a popover whose onSuccess sets close closes the popover once its request succeeds, and a refused request leaves it open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the report page, its density popover open
      await startServerWithSchema(densitySchema)
      await answerDensity(page, 200)
      await page.goto('/report')
      await page.locator('#page-trigger').click()
      const apply = page.getByRole('button', { name: 'Use the compact density' })
      await expect(apply).toBeVisible()

      // WHEN: the reader applies the compact density
      await apply.click()

      // THEN: the setting is confirmed and the popover closes
      await expect(page.locator('[data-toast]', { hasText: 'Density saved' })).toBeVisible()
      await expect(page.getByText('Show more rows on each screen.')).toBeHidden()

      // GIVEN: the popover open again, the next save about to be refused
      await answerDensity(page, 403)
      await page.locator('#page-trigger').click()
      await expect(apply).toBeVisible()

      // WHEN: the reader applies it again
      await apply.click()

      // THEN: the refusal is shown and the popover stays open
      await expect(
        page.locator('[data-toast]', { hasText: 'The density could not be saved' })
      ).toBeVisible()
      await expect(page.getByText('Show more rows on each screen.')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-POPOVER-007: a popover opened inside a dialog closes alone when a button inside it asks to close, and the dialog around it stays open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the Display settings dialog open, its density popover open inside it
      await startServerWithSchema(densitySchema)
      await answerDensity(page, 200)
      await page.goto('/report')
      await page.locator('#open-display-dialog').click()
      const dialog = page.getByRole('dialog', { name: 'Display settings' })
      await expect(dialog).toBeVisible()
      await dialog.locator('#dialog-trigger').click()
      const hint = page.getByText('Show more rows on each screen.')
      await expect(hint).toBeVisible()

      // WHEN: the reader applies the compact density from the popover, from the
      // keyboard — the floating panel keeps re-measuring inside the dialog, so
      // a pointer click never sees it stable
      await page.getByRole('button', { name: 'Use the compact density' }).press('Enter')

      // THEN: the setting is confirmed and only the popover closes
      await expect(page.locator('[data-toast]', { hasText: 'Density saved' })).toBeVisible()
      await expect(hint).toBeHidden()
      await expect(dialog).toBeVisible()
      await expect(dialog.getByText('How the report is laid out.')).toBeVisible()
    }
  )
})

test.describe('US-PAGES-OVERLAYS-003: Popover Component — the trigger', () => {
  test(
    'APP-PAGES-POPOVER-008: a popover trigger looks like the button beside it of the same kind, before the island mounts and after',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: a notes toolbar with a Quick note popover beside an Archive button
      await startServerWithSchema(notesToolbarSchema)

      // WHEN: a reader opens the page and the popover island has mounted
      await page.goto('/notes')
      const trigger = page.locator('#quick-note-trigger')
      await expect(trigger).toBeEnabled()
      await expect(trigger).toHaveText('Quick note')

      // THEN: the trigger looks exactly like the Archive button
      const archive = page.locator('#archive-button')
      expect(await buttonLook(trigger)).toEqual(await buttonLook(archive))

      // AND: it still opens the popover
      await trigger.click()
      await expect(page.locator('#quick-note-panel')).toBeVisible()

      // WHEN: the same page is drawn before any script runs
      const noScript = await browser.newContext({ javaScriptEnabled: false })
      const still = await noScript.newPage()
      await still.goto(page.url())

      // THEN: the placeholder already has the Archive button's look, so the
      // trigger does not change colour or size as the island mounts
      const placeholder = still.locator('#quick-note-trigger')
      await expect(placeholder).toHaveText('Quick note')
      expect(await buttonLook(placeholder)).toEqual(
        await buttonLook(still.locator('#archive-button'))
      )
      await noScript.close()
    }
  )

  test(
    'APP-PAGES-POPOVER-009: a first-child button written with its own label key names the trigger before and after the island mounts, and the other children fill the panel',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: an order page whose popover opens from an "Order 1043" button,
      // written as any button is (`label`, not `props.label`), with the
      // payment detail in its panel
      await startServerWithSchema(orderPopoverSchema)

      // WHEN: a reader opens the page and the popover island has mounted
      await page.goto('/orders/1043')
      const trigger = page.locator('[data-slot="popover-trigger"]').first()
      await expect(trigger).toBeEnabled()

      // THEN: the trigger shows the button's words, and is named by them
      await expect(trigger).toHaveText('Order 1043')
      await expect(trigger).toHaveAccessibleName('Order 1043')
      await expect(page.getByRole('button', { name: 'Open', exact: true })).toHaveCount(0)

      // WHEN: the reader clicks it
      await trigger.click()

      // THEN: the panel shows the rest of what the author wrote
      await expect(page.getByText('Paid by card.')).toBeVisible()

      // THEN: a button whose words are its `content` names its trigger the same way
      await page.keyboard.press('Escape')
      const delivery = page.locator('[data-slot="popover-trigger"]').nth(1)
      await expect(delivery).toHaveText('Delivery')
      await delivery.click()
      await expect(page.getByText('Ships within two days.')).toBeVisible()

      // WHEN: the same page is drawn before any script runs
      const noScript = await browser.newContext({ javaScriptEnabled: false })
      const still = await noScript.newPage()
      await still.goto(page.url())

      // THEN: the server-drawn triggers already read the buttons' words
      await expect(still.locator('[data-slot="popover-trigger"]')).toHaveText([
        'Order 1043',
        'Delivery',
      ])
      await noScript.close()
    }
  )

  test(
    'APP-PAGES-POPOVER-010: a popover whose first child is not a button loses no child: every child is in its panel, and its trigger reads the built-in word in the page language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a French order page whose popover holds only a delivery note,
      // and an English one with the same popover
      await startServerWithSchema(deliveryNotePopoverSchema)

      // WHEN: a reader opens the French page
      await page.goto('/fr/livraison')
      const frenchTrigger = page.locator('[data-slot="popover-trigger"]')
      await expect(frenchTrigger).toBeEnabled()

      // THEN: the trigger reads the built-in word in French
      await expect(frenchTrigger).toHaveText('Ouvrir')

      // WHEN: the reader opens it
      await frenchTrigger.click()

      // THEN: the note the author wrote is in the panel
      await expect(page.getByText('Expédiée sous deux jours.')).toBeVisible()

      // WHEN: a reader opens the English page and the popover
      await page.goto('/delivery')
      const englishTrigger = page.locator('[data-slot="popover-trigger"]')
      await expect(englishTrigger).toHaveText('Open')
      await englishTrigger.click()

      // THEN: its only child is in the panel too
      await expect(page.getByText('Ships within two days.')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-POPOVER-011: two labelled fields with the same name, each in its own popover, get two control ids, the same on every serve, and an id the author writes is kept',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a pottery order page with a « Bowls » and a « Plates » popover,
      // each asking for a quantity, the plates one also for a gift note whose
      // control carries the id its author wrote
      await startServerWithSchema(quantityPopoversSchema)

      // WHEN: a reader opens the bowls popover and reads its quantity control
      await page.goto('/pottery-order')
      const controlIdIn = async (trigger: string, label: string) => {
        await page.getByRole('button', { name: trigger }).click()
        const control = page.getByLabel(label, { exact: true })
        await expect(control).toBeVisible()
        const id = await control.getAttribute('id')
        await page.keyboard.press('Escape')
        await expect(control).toHaveCount(0)
        return id
      }
      const bowls = await controlIdIn('Bowls', 'Quantity')

      // AND: then the plates popover
      const plates = await controlIdIn('Plates', 'Quantity')

      // THEN: each label names a control with an id, and the two ids differ
      expect(bowls).toBeTruthy()
      expect(plates).toBeTruthy()
      expect(plates).not.toBe(bowls)

      // AND: the gift note keeps the id its author wrote
      expect(await controlIdIn('Plates', 'Gift note')).toBe('gift-note')

      // WHEN: the page is served again
      await page.reload()

      // THEN: each quantity control carries the same id as before
      expect(await controlIdIn('Bowls', 'Quantity')).toBe(bowls)
      expect(await controlIdIn('Plates', 'Quantity')).toBe(plates)
    }
  )
})

// ── Naming the trigger, and keeping every child (APP-PAGES-POPOVER-009, -010) ──
//
// The first child becomes the trigger when it is a button, named by the words
// that button would show alone; a first child that is not a button stays in
// the panel, and the trigger reads the built-in word in the page language.

/** An order page: an "Order 1043" button opens the payment detail. */
const orderPopoverSchema = {
  name: 'order-desk',
  pages: [
    {
      name: 'order',
      path: '/orders/1043',
      meta: { lang: 'en-US', title: 'Order 1043', description: 'One order' },
      components: [
        {
          type: 'popover',
          children: [
            { type: 'button', label: 'Order 1043' },
            { type: 'text', element: 'p', content: 'Paid by card.' },
          ],
        },
        {
          type: 'popover',
          children: [
            { type: 'button', content: 'Delivery', variant: 'outline' },
            { type: 'text', element: 'p', content: 'Ships within two days.' },
          ],
        },
      ],
    },
  ],
} as const

/** The same delivery note on a French page and an English one, its only child a text. */
const deliveryNotePopoverSchema = {
  name: 'order-desk',
  pages: [
    {
      name: 'livraison',
      path: '/fr/livraison',
      meta: { lang: 'fr-FR', title: 'Livraison', description: 'Délais de livraison' },
      components: [
        {
          type: 'popover',
          children: [{ type: 'text', element: 'p', content: 'Expédiée sous deux jours.' }],
        },
      ],
    },
    {
      name: 'delivery',
      path: '/delivery',
      meta: { lang: 'en-US', title: 'Delivery', description: 'Delivery times' },
      components: [
        {
          type: 'popover',
          children: [{ type: 'text', element: 'p', content: 'Ships within two days.' }],
        },
      ],
    },
  ],
} as const

// ── A generated id is unique across popovers (APP-PAGES-POPOVER-011) ──
//
// A popover's panel is drawn apart from the page. A labelled field's control
// takes a generated id, which must not repeat in the other popover's panel.

/** A pottery order page: two popovers each asking for a quantity, the second a gift note too. */
const quantityPopoversSchema = {
  name: 'pottery-orders',
  pages: [
    {
      name: 'pottery-order',
      path: '/pottery-order',
      meta: { lang: 'en-US', title: 'Pottery order', description: 'Order bowls and plates' },
      components: [
        {
          type: 'popover',
          children: [
            { type: 'button', label: 'Bowls' },
            {
              type: 'field',
              fieldLabel: 'Quantity',
              children: [{ type: 'input', props: { name: 'quantity', type: 'number' } }],
            },
          ],
        },
        {
          type: 'popover',
          children: [
            { type: 'button', label: 'Plates' },
            {
              type: 'field',
              fieldLabel: 'Quantity',
              children: [{ type: 'input', props: { name: 'quantity', type: 'number' } }],
            },
            {
              type: 'field',
              fieldLabel: 'Gift note',
              children: [{ type: 'input', props: { id: 'gift-note', name: 'note' } }],
            },
          ],
        },
      ],
    },
  ],
} as const
