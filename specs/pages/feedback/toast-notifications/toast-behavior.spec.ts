/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { holdRequests } from '@/specs/fixtures/in-flight'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Toast Behavior
 *
 * User Story: US-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-002
 */

// ── A confirmation follows the reader to the next page (-010, -011) ──────────
//
// A success that shows a toast and then moves to another page hands the toast to the page the
// reader lands on, which shows it once as it loads — a reload does not repeat it — and that page
// raises no toast of its own.

/** An invoicing page whose button creates an invoice, confirms it, and opens the invoice list. */
const invoiceCreatedApp = {
  name: 'atelier-invoicing',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'invoices',
      fields: [
        { name: 'customer', type: 'single-line-text' as const },
        { name: 'amount', type: 'decimal' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'new-invoice',
      path: '/invoices/new',
      meta: { lang: 'en-GB', title: 'New invoice', description: 'Draft an invoice' },
      components: [
        {
          type: 'button',
          content: 'Create the invoice',
          action: {
            type: 'fetch' as const,
            url: '/api/tables/invoices/records',
            method: 'POST' as const,
            body: { customer: 'Maison Dufour', amount: 1240 },
            onSuccess: {
              type: 'toast' as const,
              variant: 'success' as const,
              message: 'Invoice created for Maison Dufour',
              navigate: '/invoices',
            },
          },
        },
      ],
    },
    {
      name: 'invoices',
      path: '/invoices',
      meta: { lang: 'en-GB', title: 'Invoices', description: 'Every invoice' },
      components: [{ type: 'text', element: 'h1', content: 'Invoices' }],
    },
  ],
}

/** A blog whose edit form confirms a save with a toast and returns to the post list. */
const postSavedApp = {
  name: 'atelier-journal',
  tables: [
    {
      name: 'posts',
      fields: [{ name: 'title', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'edit-post',
      path: '/posts/:id/edit',
      meta: { lang: 'en-GB', title: 'Edit post', description: 'Edit a post' },
      components: [
        {
          type: 'form',
          action: {
            type: 'crud' as const,
            operation: 'update' as const,
            table: 'posts',
            submitLabel: 'Save the post',
            onSuccess: {
              toast: { message: 'Post saved', variant: 'success' as const },
              navigate: '/posts',
            },
          },
          dataSource: { table: 'posts', mode: 'single' as const, param: 'id' },
        },
      ],
    },
    {
      name: 'posts',
      path: '/posts',
      meta: { lang: 'en-GB', title: 'Posts', description: 'Every post' },
      components: [{ type: 'text', element: 'h1', content: 'All posts' }],
    },
  ],
}

/** The landing page shows the carried toast once, and a reload of it shows nothing more. */
const expectToastCarriedOnce = async (
  page: Page,
  landing: { readonly url: string; readonly heading: string; readonly toast: string }
): Promise<void> => {
  await expect(page).toHaveURL(landing.url)
  await expect(page.getByRole('heading', { name: landing.heading })).toBeVisible()
  await expect(page.locator('[data-toast]', { hasText: landing.toast })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: landing.heading })).toBeVisible()
  await expect(page.locator('[data-toast]', { hasText: landing.toast })).toHaveCount(0)
}

/**
 * The same invoicing app with the command palette switched off, so the invoice
 * list ships neither a palette nor the interactive runtime: whatever shows the
 * carried toast there is the script every page carries, and nothing the page
 * opted into.
 */
const invoiceCreatedAppWithoutPalette = { ...invoiceCreatedApp, palette: { enabled: false } }

/**
 * Prove the landing page is bare: no palette, and no interactive runtime. Every
 * app page carries exactly one engine script, the runtime's loader for in-page
 * navigation; a bare page's loader asks for navigation alone, never `core`.
 * Finding the loader is the positive control: the selector does see the page.
 */
const expectBareLandingPage = async (page: Page): Promise<void> => {
  await expect(page.locator('[data-command-palette-config]')).toHaveCount(0)
  const loaders = page.locator('script[src*="/assets/client"]')
  await expect(loaders).toHaveCount(1)
  await expect(loaders).toHaveAttribute('data-sovrium-runtime', 'navigation')
}

test.describe('US-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-002: Toast Behavior', () => {
  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-003: Toast auto-dismisses after a configurable duration in milliseconds',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A page with a button that triggers a toast with a 2-second duration
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'tasks',
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'tasks',
            path: '/tasks',
            meta: { lang: 'en-US', title: 'Tasks', description: 'Tasks' },
            components: [
              {
                type: 'button',
                content: 'Delete Task',
                props: { id: 'delete-btn' },
                action: {
                  type: 'fetch',
                  url: '/api/tables/tasks/records',
                  method: 'POST',
                  body: { name: 'Cleanup' },
                  onSuccess: {
                    type: 'toast',
                    variant: 'default',
                    message: 'Task deleted.',
                    duration: 2000,
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Seed a task so the DELETE has a record to remove
      await page.goto('/tasks')

      // WHEN: Clicking the delete button to trigger the toast
      await page.getByRole('button', { name: 'Delete Task' }).click()

      // THEN: The toast appears immediately
      const toast = page.getByText('Task deleted.')
      await expect(toast).toBeVisible()

      // AND: After waiting for the duration + buffer, the toast auto-dismisses
      await page.waitForTimeout(3000) // 2000ms duration + 1000ms buffer
      await expect(toast).toBeHidden()
    }
  )

  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-004: Toast can include an action button (actionLabel) for user interaction',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A page with a button that triggers a toast with an undo action
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'tasks',
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'tasks',
            path: '/tasks',
            meta: { lang: 'en-US', title: 'Tasks', description: 'Tasks' },
            components: [
              {
                type: 'button',
                content: 'Archive Task',
                props: { id: 'archive-btn' },
                action: {
                  type: 'fetch',
                  url: '/api/tables/tasks/records',
                  method: 'POST',
                  body: { name: 'Archive me' },
                  onSuccess: {
                    type: 'toast',
                    variant: 'default',
                    message: 'Task archived.',
                    duration: 5000,
                    actionLabel: 'Undo',
                    actionUrl: '/api/tables/tasks/records',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Clicking the archive button to trigger the toast with action
      await page.goto('/tasks')
      await page.getByRole('button', { name: 'Archive Task' }).click()

      // THEN: The toast appears with the message and an Undo action button
      await expect(page.getByText('Task archived.')).toBeVisible()
      const undoButton = page.getByRole('button', { name: 'Undo' })
      await expect(undoButton).toBeVisible()

      // AND: Clicking the Undo button triggers the configured action URL
      await undoButton.click()
      // The toast should dismiss after the undo action
      await expect(page.getByText('Task archived.')).toBeHidden()
    }
  )

  /**
   * The DEFAULT dismissal policy — what happens when the author writes no
   * `duration` at all, which is what almost every real config does.
   *
   * `-003` above pins the EXPLICIT case: a toast carrying `duration: 2000` goes away after two
   * seconds. The absent case is the one operators meet. The toaster is `position: fixed; bottom:
   * 16px; right: 16px; z-index: 9999` — so a toast that stayed forever would take the bottom-right
   * corner of the viewport out of service for the rest of the session.
   *
   * ─── WHY THE ORACLE IS `elementsFromPoint` AND NOT `toBeVisible` ───────────
   *
   * "The toast is hidden" is the wrong question. A toast could be transparent,
   * zero-opacity or moved off-screen and still swallow every click aimed at the
   * control underneath it — which is the damage, and which `toBeHidden()` reads
   * as a pass. So this asserts the property an operator actually has: whether
   * the topmost element at the toast's own centre belongs to the toaster.
   *
   * The first probe is the positive control. It asserts the point IS covered
   * while the toast is up, so the second probe cannot pass vacuously by
   * measuring a coordinate nothing ever occupied.
   *
   * ─── AND WHY AN ERROR TOAST IS IN THE SAME TEST ───────────────────────────
   *
   * A blanket "everything disappears after five seconds" would satisfy the
   * first half and be wrong: a failure the operator never read is a failure
   * that did not happen. The error clause is therefore also the control that
   * proves the wait was long enough — if the timer were simply removing every
   * toast, the error toast would be gone too and this test would fail.
   */
  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-005: a toast with no duration auto-dismisses after the documented default and frees the corner it covered, while an error toast stays',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a page whose two buttons each raise a toast that declares NO
      // `duration` — one on success, one on failure. The page deliberately does
      // not configure `page.toasts`, so the toaster is the client-built
      // `position: fixed` container pinned to the bottom-right corner.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'tasks',
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'tasks',
            path: '/tasks',
            meta: { lang: 'en-US', title: 'Tasks', description: 'Tasks' },
            components: [
              {
                type: 'button',
                content: 'Save Task',
                props: { id: 'save-btn' },
                action: {
                  type: 'fetch',
                  url: '/api/tables/tasks/records',
                  method: 'POST',
                  body: { name: 'Water the plants' },
                  onSuccess: {
                    type: 'toast',
                    variant: 'success',
                    message: 'Task saved.',
                  },
                },
              },
              {
                type: 'button',
                content: 'Save To Nowhere',
                props: { id: 'fail-btn' },
                action: {
                  type: 'fetch',
                  url: '/api/tables/no-such-table/records',
                  method: 'POST',
                  body: { name: 'Water the plants' },
                  onError: {
                    type: 'toast',
                    variant: 'error',
                    message: 'Could not save the task.',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await page.goto('/tasks')

      // WHEN: the save succeeds and raises its success toast
      await page.getByRole('button', { name: 'Save Task' }).click()
      const successToast = page.locator('[data-toast]').filter({ hasText: 'Task saved.' })
      await expect(successToast).toBeVisible()

      // THEN (control): that corner is genuinely blocked while the toast is up —
      // the topmost element at the toast's own centre belongs to the toaster.
      const box = await successToast.boundingBox()
      expect(box).not.toBeNull()
      const centre = [box!.x + box!.width / 2, box!.y + box!.height / 2] as const
      const topmostIsToaster = async (): Promise<boolean> =>
        page.evaluate(([x, y]: readonly [number, number]) => {
          const top = document.elementsFromPoint(x, y)[0]
          return Boolean(top?.closest('[data-sonner-toaster]'))
        }, centre)
      expect(await topmostIsToaster()).toBe(true)

      // THEN: with no `duration` declared, the toast leaves the DOM on the
      // documented 5000 ms default rather than staying for the session.
      await expect(successToast).toHaveCount(0, { timeout: 9000 })

      // AND: the corner it covered takes clicks again. This is the operator-
      // facing half — a control under the toaster is reachable once more.
      expect(await topmostIsToaster()).toBe(false)

      // WHEN: the same page raises a FAILURE toast, also without a `duration`
      await page.getByRole('button', { name: 'Save To Nowhere' }).click()
      const errorToast = page
        .locator('[data-toast]')
        .filter({ hasText: 'Could not save the task.' })
      await expect(errorToast).toBeVisible()

      // THEN: it is still there well past the default. A failure the operator
      // never read is a failure that did not happen, so an error toast waits to
      // be dismissed rather than expiring on a timer.
      await page.waitForTimeout(7000)
      await expect(errorToast).toBeVisible()
    }
  )

  /**
   * ─── THE OTHER HALF OF `-005`: THE WAY OUT ────────────────────────────────
   *
   * An `error` toast is never put on a timer: a failure the operator never read is a failure that
   * did not happen. So it carries a dismiss control, whichever renderer raises it, and errors that
   * accumulate in the corner are cleared one at a time.
   *
   * ─── THE DOM CONTRACT ─────────────────────────────────────────────────────
   *
   * 1. The message lives in its OWN node, `[data-toast-message]`, inside `[data-toast]`: a control
   *   inside the toast joins that element's `textContent`, so an exact-text assertion reads the
   *   message node.
   * 2. The dismiss control is a real `<button type="button">` marked `data-toast-dismiss`, carrying
   *   a non-empty ACCESSIBLE NAME. This spec asserts the name is non-empty and never asserts its
   *   words: the label is localisable, and a spec matching `/dismiss|close/i` would pin the product
   *   to English.
   * 3. Only a toast that PERSISTS carries one. A toast on a timer has a way out. Asserted below as
   *   a control.
   * 4. `Escape` dismisses the most recent persistent toast, so the keyboard route does not depend
   *   on reaching the control first.
   *
   * How a failure is ANNOUNCED is a separate capability, asserted by `-007`.
   */
  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-006: a toast that never expires can be dismissed by the operator, by keyboard, one at a time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a page with two buttons that each raise an `error` toast — the
      // variant the dismissal policy deliberately never puts on a timer, so
      // both stay up until something removes them — plus a third that raises an
      // ordinary success toast on the 5000 ms default.
      //
      // TWO errors, not one, and that is the criterion's second half. "Dismiss
      // works" is satisfied by a control that empties the whole toaster, which
      // is a different and worse behaviour: an operator clearing the failure
      // they have read would silently lose the one they have not.
      //
      // The third button is the control for the OTHER direction: a toast that expires carries no
      // control.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'tasks',
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'tasks',
            path: '/tasks',
            meta: { lang: 'en-US', title: 'Tasks', description: 'Tasks' },
            components: [
              {
                type: 'button',
                content: 'Fail One',
                props: { id: 'fail-one' },
                action: {
                  type: 'fetch',
                  url: '/api/tables/no-such-table/records',
                  method: 'POST',
                  body: { name: 'Water the plants' },
                  onError: {
                    type: 'toast',
                    variant: 'error',
                    message: 'Could not water the plants.',
                  },
                },
              },
              {
                type: 'button',
                content: 'Fail Two',
                props: { id: 'fail-two' },
                action: {
                  type: 'fetch',
                  url: '/api/tables/no-such-table/records',
                  method: 'POST',
                  body: { name: 'Feed the cat' },
                  onError: {
                    type: 'toast',
                    variant: 'error',
                    message: 'Could not feed the cat.',
                  },
                },
              },
              {
                type: 'button',
                content: 'Save Quietly',
                props: { id: 'save-quietly' },
                action: {
                  type: 'fetch',
                  url: '/api/tables/tasks/records',
                  method: 'POST',
                  body: { name: 'Quiet task' },
                  onSuccess: {
                    type: 'toast',
                    variant: 'success',
                    message: 'Saved quietly.',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await page.goto('/tasks')

      // WHEN: the SUCCESS path runs first. This is the control for clause 3 of
      // the contract above, a toast on a timer has a way out, so it carries NO button.
      await page.getByRole('button', { name: 'Save Quietly' }).click()
      const quiet = page.locator('[data-toast]').filter({ hasText: 'Saved quietly.' })
      await expect(quiet).toBeVisible()

      // THEN: the message has its own node, and it holds the message EXACTLY.
      // The exactness is the point — a message node that also swallowed a control's label would
      // move the problem rather than solve it.
      await expect(
        quiet.locator('[data-toast-message]'),
        'the message has no node of its own, so an exact-text assertion has nowhere to be re-pointed and every one of them breaks the moment a control is added'
      ).toHaveText('Saved quietly.')

      // AND: it carries no dismiss control.
      await expect(
        quiet.locator('[data-toast-dismiss]'),
        'a toast that already expires on its own grew a control the published docs do not describe, and every exact-text read of an auto-dismissing toast breaks with it'
      ).toHaveCount(0)

      // Let it expire, so the column below holds only the two failures.
      await expect(quiet).toHaveCount(0, { timeout: 9000 })

      // WHEN: both failures are raised, so the corner holds two of them.
      await page.getByRole('button', { name: 'Fail One' }).click()
      await page.getByRole('button', { name: 'Fail Two' }).click()

      // Addressed by SUBSTRING throughout, never by exact text: a dismiss
      // control inside `[data-toast]` joins that element's `textContent`, so an
      // exact matcher here would fail on precisely the implementation this
      // criterion asks for.
      const first = page.locator('[data-toast]').filter({ hasText: 'Could not water the plants.' })
      const second = page.locator('[data-toast]').filter({ hasText: 'Could not feed the cat.' })
      await expect(first).toBeVisible()
      await expect(second).toBeVisible()

      // THEN: each toast carries its OWN dismiss control.
      const dismissFirst = first.locator('[data-toast-dismiss]')
      await expect(
        dismissFirst,
        'the toast that never expires offers no way out — an operator who triggers one keeps it, and the corner under it, for the rest of the session'
      ).toHaveCount(1)
      await expect(second.locator('[data-toast-dismiss]')).toHaveCount(1)

      // AND: it is a real BUTTON with a name. Addressed by the data hook rather
      // than by its words on purpose — the console ships French, so a spec that
      // matched `/dismiss|close/i` would pin the label to English. What has to
      // hold in every language is that a screen reader announces a named button
      // rather than an anonymous one.
      await expect(
        first.getByRole('button'),
        'the dismiss control is not exposed as a button — this toast carries no action, so the only button inside it should be the one that closes it'
      ).toHaveCount(1)
      await expect(
        first.getByRole('button', { name: /\S/ }),
        'the dismiss control has no accessible name, so a screen reader announces "button" and nothing about what it closes'
      ).toHaveCount(1)

      // AND: it is in the TAB ORDER, not merely focusable. `.focus()` succeeds
      // on anything carrying `tabindex="-1"`, so focusing it proves less than it
      // looks — a control a keyboard operator cannot REACH leaves them with a permanent toast.
      const tabIndex = await dismissFirst.evaluate((el) => (el as HTMLElement).tabIndex)
      expect(
        tabIndex,
        'the dismiss control is out of the tab order, so a keyboard operator cannot reach it and the toast is permanent for them'
      ).toBeGreaterThan(-1)

      await dismissFirst.focus()
      await expect(dismissFirst).toBeFocused()
      await page.keyboard.press('Enter')

      // THEN: that toast is gone, and the OTHER one is not. The negative half
      // is the one worth having: acknowledging a failure you have read must not
      // clear one you have not.
      await expect(first).toHaveCount(0)
      await expect(
        second,
        'dismissing one toast took the others with it, so an unread failure can be cleared by acknowledging a different one'
      ).toBeVisible()

      // AND: the space it occupied takes clicks again — the same operator-facing
      // check `-005` makes for an expiring toast, which for an error toast is
      // reachable only through this control. Probed ABOVE the surviving toast,
      // where the dismissed one stood in the column.
      const box = await second.boundingBox()
      expect(box).not.toBeNull()
      const stillBlocked = await page.evaluate(
        ([x, y]: readonly [number, number]) =>
          Boolean(document.elementsFromPoint(x, y)[0]?.closest('[data-sonner-toaster]')),
        [box!.x + box!.width / 2, box!.y - box!.height / 2] as const
      )
      expect(
        stillBlocked,
        'the dismissed toast still intercepts pointer events where it stood'
      ).toBe(false)

      // AND: `Escape` clears the most recent persistent toast, so the keyboard
      // route does not depend on tabbing to the control first. Pressed with
      // focus on the page body, which is where focus lands once the control that
      // held it is removed from the DOM.
      await page.locator('body').click({ position: { x: 5, y: 5 } })
      await page.keyboard.press('Escape')
      await expect(
        second,
        'Escape does not reach the toast that never expires, so clearing one is a pointer-only gesture once focus has left the control'
      ).toHaveCount(0)
    }
  )

  /**
   * ─── A FAILURE INTERRUPTS, A CONFIRMATION DOES NOT ────────────────────────
   *
   * Separate from `-006` on purpose: a criterion asserting two capabilities fails for two reasons
   * under one message.
   *
   * A polite live region announces an inserted child once, at insertion. That suits a confirmation.
   * A failure is announced assertively (`error` and `destructive`), because an operator who missed
   * a single polite announcement has no way back to a message that is still on the screen in front
   * of them. A blanket assertive politeness is refused by the control below: every success
   * confirmation would then interrupt whatever a screen reader was saying.
   *
   * ─── ONE STANDING LIVE REGION PER PAGE ────────────────────────────────────
   *
   * A page that declares `page.toasts` is served an SSR container — `PageToastContainer` in
   * `render/page/dynamic-page.tsx` — which the renderers ADOPT rather than replace. This test takes
   * that path, because a container rendered by the server is the harder one to vary per toast.
   * `action-feedback.spec.ts` reads the live region of such a page with strict single-element
   * matchers, so a second standing container is refused: that is asserted below rather than left as
   * prose.
   */
  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-007: a failure is announced assertively, and a confirmation is not',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a page that can raise one of each — the success path and the
      // failure path, neither declaring a `duration` — and that declares
      // `page.toasts`, so the container is the SSR one the renderers adopt.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'tasks',
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'tasks',
            path: '/tasks',
            meta: { lang: 'en-US', title: 'Tasks', description: 'Tasks' },
            components: [
              {
                type: 'button',
                content: 'Save Task',
                props: { id: 'save-btn' },
                action: {
                  type: 'fetch',
                  url: '/api/tables/tasks/records',
                  method: 'POST',
                  body: { name: 'Water the plants' },
                  onSuccess: {
                    type: 'toast',
                    variant: 'success',
                    message: 'Task saved.',
                  },
                },
              },
              {
                type: 'button',
                content: 'Save To Nowhere',
                props: { id: 'fail-btn' },
                action: {
                  type: 'fetch',
                  url: '/api/tables/no-such-table/records',
                  method: 'POST',
                  body: { name: 'Water the plants' },
                  onError: {
                    type: 'toast',
                    variant: 'error',
                    message: 'Could not save the task.',
                  },
                },
              },
            ],
            toasts: { position: 'bottom-right' },
          },
        ],
      })
      await createAuthenticatedAdmin()
      await page.goto('/tasks')

      // THEN (the standing-container control, asserted BEFORE any toast is
      // raised): the page serves exactly ONE live region. Eight assertions in
      // `action-feedback.spec.ts` read this same union with a strict matcher, so
      // a second server-rendered container reds that file on a strict-mode
      // violation rather than on anything it tests.
      await expect(
        page.locator('[data-toast-container], [role="status"], [aria-live="polite"]'),
        'the page serves more than one standing live region, which breaks every strict read of that selector union elsewhere in the suite'
      ).toHaveCount(1)

      /**
       * How a toast is announced, read from wherever the live region sits.
       *
       * Deliberately NOT written as "the container has `aria-live=assertive`": the region may sit
       * on the toast or on a container, and a spec that named one would be specifying the
       * implementation rather than the behaviour. So this walks up from the toast to the nearest
       * ancestor-or-self that announces anything, and reports the politeness a screen reader would
       * actually use.
       */
      const politenessOf = (text: string) =>
        page
          .locator('[data-toast]')
          .filter({ hasText: text })
          .evaluate((toast) => {
            const region = toast.closest('[role="alert"], [role="status"], [aria-live]')
            if (!region) return 'none'
            if (region.getAttribute('role') === 'alert') return 'assertive'
            return region.getAttribute('aria-live') ?? 'none'
          })

      // WHEN: the save succeeds.
      await page.getByRole('button', { name: 'Save Task' }).click()
      await expect(page.locator('[data-toast]').filter({ hasText: 'Task saved.' })).toBeVisible()

      // THEN (the control): a confirmation stays POLITE. Without this half, a
      // blanket switch to assertive passes — and every success would then interrupt whatever a
      // screen reader was saying.
      expect(
        await politenessOf('Task saved.'),
        'a confirmation interrupts the screen reader, which trades a missed failure for a constant one'
      ).toBe('polite')

      // WHEN: the failing action raises the toast that will never expire.
      await page.getByRole('button', { name: 'Save To Nowhere' }).click()
      await expect(
        page.locator('[data-toast]').filter({ hasText: 'Could not save the task.' })
      ).toBeVisible()

      // THEN: the failure is announced ASSERTIVELY. It is announced once, at
      // insertion, and the operator cannot navigate back to it — so the one
      // announcement has to carry the urgency the message does.
      expect(
        await politenessOf('Could not save the task.'),
        'a failure is announced with the politeness of a confirmation — once, on an element that is neither focusable nor in the tab order, so an operator who missed it has no way back to a message still on screen'
      ).toBe('assertive')
    }
  )

  /**
   * ─── ONE POLICY, WHOEVER RAISES THE TOAST ─────────────────────────────────
   *
   * `-005`, `-006` and `-007` raise their toasts through an ACTION handler. Two other surfaces
   * raise toasts of their own, and this criterion holds them to the same policy:
   *
   * - the command palette, whose built-in `Toggle dark mode` quick action raises a plain
   *   confirmation;
   * - the reorderable list (`render/registry/reorderable-list-component.tsx`), through a declared
   *   `onReorder: { type: 'toast' }`, whose `variant` may be `error`.
   *
   * A confirmation leaves on its own after the documented default; a failure persists, carries the
   * way out and interrupts. The dismissibility and urgency clauses reach only the reorderable list,
   * since the palette's toast takes no variant.
   *
   * The error toast is also the CONTROL for the wait, in the shape `-005` uses: if the reads below
   * passed because something blanket-removed every toast, the failure would be gone too and its own
   * read would fail.
   */
  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-008: a toast raised by a page inline runtime obeys the policy an action-raised toast obeys',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page carrying both surfaces — a command palette (whose built-in dark-mode action
      // raises an unvariant confirmation) and two reorderable lists, one declaring a confirmation
      // toast and one declaring an `error` toast. No action handler anywhere on the page.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'priorities',
            path: '/priorities',
            meta: { lang: 'en-US', title: 'Priorities', description: 'Priorities' },
            components: [
              { type: 'command', props: { id: 'page-palette' } },
              {
                type: 'reorderable-list',
                props: { id: 'saved-list' },
                reorderable: true,
                onReorder: { type: 'toast', message: 'Order saved.' },
                children: [
                  { type: 'item', props: { id: 's-1' }, content: 'Water the plants' },
                  { type: 'item', props: { id: 's-2' }, content: 'Feed the cat' },
                ],
              },
              {
                type: 'reorderable-list',
                props: { id: 'failing-list' },
                reorderable: true,
                onReorder: {
                  type: 'toast',
                  variant: 'error',
                  message: 'Could not save the new order.',
                },
                children: [
                  { type: 'item', props: { id: 'f-1' }, content: 'Renew the licence' },
                  { type: 'item', props: { id: 'f-2' }, content: 'File the accounts' },
                ],
              },
            ],
          },
        ],
      })
      await page.goto('/priorities')

      /** Move a list's first row down one place, by keyboard. */
      const reorderFirstRow = async (listId: string): Promise<void> => {
        await page.locator(`#${listId} [data-drag-handle]`).first().focus()
        await page.keyboard.press('Space')
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Space')
      }

      const saved = page.locator('[data-toast]').filter({ hasText: 'Order saved.' })
      const darkMode = page.locator('[data-toast]').filter({ hasText: 'Dark mode enabled' })
      const failure = page
        .locator('[data-toast]')
        .filter({ hasText: 'Could not save the new order.' })

      await test.step('raise both confirmations', async () => {
        // WHEN: each surface raises a plain confirmation — the reorderable list through its
        // declared `onReorder`, the palette through its built-in dark-mode action.
        await reorderFirstRow('saved-list')
        await expect(saved).toBeVisible()

        await page.keyboard.press('Control+k')
        await page.getByRole('option', { name: 'Toggle dark mode' }).click()
        await expect(darkMode).toBeVisible()
      })

      await test.step('raise the failure', async () => {
        // WHEN: the second list raises the `error` toast it declares.
        await reorderFirstRow('failing-list')
        await expect(failure).toBeVisible()
      })

      await test.step('only the failure is still up', async () => {
        // Past the documented default plus a buffer, the way `-005` waits out
        // an action-raised toast.
        await page.waitForTimeout(7000)

        // THEN: both confirmations have left on their own, as one raised by an
        // action handler would.
        await expect(
          saved,
          'a confirmation raised by the reorderable list never leaves — its runtime arms no timer at all, so it holds the corner of the viewport for the rest of the session'
        ).toHaveCount(0)
        await expect(
          darkMode,
          'a confirmation raised by the command palette never leaves — toggling dark mode strands a toast the operator has no way to remove'
        ).toHaveCount(0)

        // The control: the wait took the two that should go and nothing else.
        await expect(
          failure,
          'the failure went away too, so the two reads above passed on a blanket removal rather than on the policy'
        ).toHaveCount(1)
      })

      await test.step('the failure can be read and cleared', async () => {
        // THEN: the failure that stayed carries the way out and the urgency
        // `-006` and `-007` give every action-raised failure.
        await expect(
          failure.locator('[data-toast-dismiss]'),
          'a failure raised by the reorderable list offers no way out, though the same failure raised by an action has carried one since -006'
        ).toHaveCount(1)

        await expect(
          failure,
          'a failure raised by the reorderable list is announced with the politeness of a confirmation, though the same failure raised by an action has interrupted since -007'
        ).toHaveAttribute('role', 'alert')
      })
    }
  )

  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-010: a fetch button whose toast sits beside a navigate shows the toast on the page it lands on, once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a bookkeeper on the new-invoice page
      await startServerWithSchema(invoiceCreatedApp)
      await createAuthenticatedAdmin()
      await page.goto('/invoices/new')

      // WHEN: she creates the invoice — the success confirms it, then opens the invoice list
      await page.getByRole('button', { name: 'Create the invoice' }).click()

      // THEN: the invoice list shows the confirmation as it loads, a page that
      // raises no toast of its own — and a reload does not show it again
      await expectToastCarriedOnce(page, {
        url: '/invoices',
        heading: 'Invoices',
        toast: 'Invoice created for Maison Dufour',
      })

      // AND: the same holds when the app switches the command palette off and
      // the invoice list ships no interactive runtime, only the navigation loader
      await startServerWithSchema(invoiceCreatedAppWithoutPalette, { freshDatabase: true })
      await createAuthenticatedAdmin()
      await page.goto('/invoices/new')
      await page.getByRole('button', { name: 'Create the invoice' }).click()
      await expectToastCarriedOnce(page, {
        url: '/invoices',
        heading: 'Invoices',
        toast: 'Invoice created for Maison Dufour',
      })
      await expectBareLandingPage(page)
    }
  )

  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-011: an edit form whose save is confirmed by a toast and followed by a move shows the toast on the page it lands on',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an editor on the edit page of the spring menu post
      await startServerWithSchema(postSavedApp)
      await executeQuery("INSERT INTO posts (id, title) VALUES (1, 'Spring menu')")
      await page.goto('/posts/1/edit')
      await waitForIslandReady(page)

      // WHEN: he retitles it and saves
      await page.locator('[name="title"]').fill('Spring menu, with morels')
      await page.getByRole('button', { name: 'Save the post' }).click()

      // THEN: the record is saved
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM posts WHERE id = 1')).rows)
        .toEqual([{ title: 'Spring menu, with morels' }])

      // AND: the post list shows the confirmation as it loads, once
      await expectToastCarriedOnce(page, {
        url: '/posts',
        heading: 'All posts',
        toast: 'Post saved',
      })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-BEHAVIOR-REGRESSION: toast auto-dismisses and supports action buttons',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'tasks',
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'tasks',
            path: '/tasks',
            meta: { lang: 'en-US', title: 'Tasks', description: 'Tasks' },
            components: [
              {
                type: 'button',
                content: 'Quick Delete',
                props: { id: 'quick-delete' },
                action: {
                  type: 'fetch',
                  url: '/api/tables/tasks/records',
                  method: 'POST',
                  body: { name: 'Quick task' },
                  onSuccess: {
                    type: 'toast',
                    variant: 'default',
                    message: 'Deleted.',
                    duration: 2000,
                    actionLabel: 'Undo',
                    actionUrl: '/api/tables/tasks/records',
                  },
                },
              },
              {
                type: 'button',
                content: 'Save Quietly',
                props: { id: 'save-quietly' },
                action: {
                  type: 'fetch',
                  url: '/api/tables/tasks/records',
                  method: 'POST',
                  body: { name: 'Quiet task' },
                  onSuccess: {
                    type: 'toast',
                    variant: 'success',
                    message: 'Saved quietly.',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await page.goto('/tasks')

      await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-003: auto-dismiss after duration', async () => {
        await page.getByRole('button', { name: 'Quick Delete' }).click()
        await expect(page.getByText('Deleted.')).toBeVisible()
        await page.waitForTimeout(3000)
        await expect(page.getByText('Deleted.')).toBeHidden()
      })

      await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-004: action button present', async () => {
        await page.getByRole('button', { name: 'Quick Delete' }).click()
        await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible()
      })

      await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-005: a toast declaring no duration still goes away, and frees the corner', async () => {
        await page.getByRole('button', { name: 'Save Quietly' }).click()
        const quiet = page.locator('[data-toast]').filter({ hasText: 'Saved quietly.' })
        await expect(quiet).toBeVisible()
        const box = await quiet.boundingBox()
        expect(box).not.toBeNull()
        const centre = [box!.x + box!.width / 2, box!.y + box!.height / 2] as const
        await expect(quiet).toHaveCount(0, { timeout: 9000 })
        const stillCovered = await page.evaluate(([x, y]: readonly [number, number]) => {
          const top = document.elementsFromPoint(x, y)[0]
          return Boolean(top?.closest('[data-sonner-toaster]'))
        }, centre)
        expect(stillCovered).toBe(false)
      })

      {
        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-BEHAVIOR-REGRESSION-2: a failure can be read and cleared', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  name: 'tasks',
                  fields: [{ name: 'name', type: 'single-line-text' }],
                },
              ],
              pages: [
                {
                  id: '1',
                  name: 'tasks',
                  path: '/tasks',
                  meta: { lang: 'en-US', title: 'Tasks', description: 'Tasks' },
                  components: [
                    {
                      type: 'button',
                      content: 'Save Task',
                      props: { id: 'save-btn' },
                      action: {
                        type: 'fetch',
                        url: '/api/tables/tasks/records',
                        method: 'POST',
                        body: { name: 'Water the plants' },
                        onSuccess: {
                          type: 'toast',
                          variant: 'success',
                          message: 'Task saved.',
                        },
                      },
                    },
                    {
                      type: 'button',
                      content: 'Fail One',
                      props: { id: 'fail-one' },
                      action: {
                        type: 'fetch',
                        url: '/api/tables/no-such-table/records',
                        method: 'POST',
                        body: { name: 'Water the plants' },
                        onError: {
                          type: 'toast',
                          variant: 'error',
                          message: 'Could not water the plants.',
                        },
                      },
                    },
                    {
                      type: 'button',
                      content: 'Fail Two',
                      props: { id: 'fail-two' },
                      action: {
                        type: 'fetch',
                        url: '/api/tables/no-such-table/records',
                        method: 'POST',
                        body: { name: 'Feed the cat' },
                        onError: {
                          type: 'toast',
                          variant: 'error',
                          message: 'Could not feed the cat.',
                        },
                      },
                    },
                    // Last on the page on purpose: the steps above drive the action
                    // buttons and press Escape, and a second dismissible toast in
                    // flight would change which one Escape clears.
                    {
                      type: 'reorderable-list',
                      props: { id: 'chores' },
                      reorderable: true,
                      onReorder: {
                        type: 'toast',
                        variant: 'error',
                        message: 'Could not save the new order.',
                      },
                      children: [
                        { type: 'item', props: { id: 'c-1' }, content: 'Water the plants' },
                        { type: 'item', props: { id: 'c-2' }, content: 'Feed the cat' },
                      ],
                    },
                  ],
                  toasts: { position: 'bottom-right' },
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
          await page.goto('/tasks')
        })

        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-007: urgency', async () => {
          await expect(
            page.locator('[data-toast-container], [role="status"], [aria-live="polite"]')
          ).toHaveCount(1)

          const politenessOf = (text: string) =>
            page
              .locator('[data-toast]')
              .filter({ hasText: text })
              .evaluate((toast) => {
                const region = toast.closest('[role="alert"], [role="status"], [aria-live]')
                if (!region) return 'none'
                if (region.getAttribute('role') === 'alert') return 'assertive'
                return region.getAttribute('aria-live') ?? 'none'
              })

          await page.getByRole('button', { name: 'Save Task' }).click()
          await expect(
            page.locator('[data-toast]').filter({ hasText: 'Task saved.' })
          ).toBeVisible()
          expect(await politenessOf('Task saved.')).toBe('polite')

          await page.getByRole('button', { name: 'Fail One' }).click()
          await expect(
            page.locator('[data-toast]').filter({ hasText: 'Could not water the plants.' })
          ).toBeVisible()
          expect(await politenessOf('Could not water the plants.')).toBe('assertive')
        })

        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-006: dismissal', async () => {
          await page.getByRole('button', { name: 'Fail Two' }).click()
          const first = page
            .locator('[data-toast]')
            .filter({ hasText: 'Could not water the plants.' })
          const second = page.locator('[data-toast]').filter({ hasText: 'Could not feed the cat.' })
          await expect(second).toBeVisible()

          await expect(first.locator('[data-toast-message]')).toHaveText(
            'Could not water the plants.'
          )
          const dismissFirst = first.locator('[data-toast-dismiss]')
          await expect(dismissFirst).toHaveCount(1)
          await expect(first.getByRole('button', { name: /\S/ })).toHaveCount(1)

          await dismissFirst.focus()
          await expect(dismissFirst).toBeFocused()
          await page.keyboard.press('Enter')

          await expect(first).toHaveCount(0)
          await expect(second).toBeVisible()

          await page.locator('body').click({ position: { x: 5, y: 5 } })
          await page.keyboard.press('Escape')
          await expect(second).toHaveCount(0)
        })

        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-008: inline runtime', async () => {
          // The same failure, raised by an inline SSR runtime rather than by an
          // action handler: it must carry the same way out and the same urgency.
          await page.locator('#chores [data-drag-handle]').first().focus()
          await page.keyboard.press('Space')
          await page.keyboard.press('ArrowDown')
          await page.keyboard.press('Space')

          const refused = page
            .locator('[data-toast]')
            .filter({ hasText: 'Could not save the new order.' })
          await expect(refused).toBeVisible()
          await expect(refused).toHaveAttribute('role', 'alert')
          await expect(refused.locator('[data-toast-dismiss]')).toHaveCount(1)

          await page.keyboard.press('Escape')
          await expect(refused).toHaveCount(0)
        })
      }

      {
        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-BEHAVIOR-REGRESSION-3: a confirmation follows the reader to the next page — APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-010: a fetch button carries its toast to the invoice list', async () => {
          await startServerWithSchema(invoiceCreatedApp, { freshDatabase: true })
          await createAuthenticatedAdmin()
          await page.goto('/invoices/new')
          await page.getByRole('button', { name: 'Create the invoice' }).click()
          await expectToastCarriedOnce(page, {
            url: '/invoices',
            heading: 'Invoices',
            toast: 'Invoice created for Maison Dufour',
          })
        })

        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-010: with the palette off, the bare invoice list still shows the carried toast once', async () => {
          await startServerWithSchema(invoiceCreatedAppWithoutPalette, { freshDatabase: true })
          await createAuthenticatedAdmin()
          await page.goto('/invoices/new')
          await page.getByRole('button', { name: 'Create the invoice' }).click()
          await expectToastCarriedOnce(page, {
            url: '/invoices',
            heading: 'Invoices',
            toast: 'Invoice created for Maison Dufour',
          })
          await expectBareLandingPage(page)
        })

        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-011: an edit form carries its toast to the post list', async () => {
          await startServerWithSchema(postSavedApp, { freshDatabase: true })
          await executeQuery("INSERT INTO posts (id, title) VALUES (1, 'Spring menu')")
          await page.goto('/posts/1/edit')
          await waitForIslandReady(page)
          await page.locator('[name="title"]').fill('Spring menu, with morels')
          await page.getByRole('button', { name: 'Save the post' }).click()
          await expectToastCarriedOnce(page, {
            url: '/posts',
            heading: 'All posts',
            toast: 'Post saved',
          })
        })
      }

      {
        // ── Story: APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-LOADING-REGRESSION (-012..-015)
        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-LOADING-REGRESSION: a bookkeeper watches an invoice go out through one toast, then undoes an import from another — APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-012: the loading toast resolves to success', async () => {
          await startServerWithSchema(sendInvoiceApp, { freshDatabase: true })
          const send = await holdRequests(page, '**/api/mock/invoices/inv-0193/send', {
            answer: { status: 200, body: { sent: true } },
          })
          await page.goto('/invoices/inv-0193')
          await page.getByRole('button', { name: 'Send invoice' }).click()
          await expect(
            page.locator('[data-toast][data-variant="loading"]', {
              hasText: 'Sending the invoice…',
            })
          ).toBeVisible()
          send.release()
          await expect(
            page.locator('[data-toast]', { hasText: 'Invoice sent to Maison Dufour' })
          ).toBeVisible()
          await expect(page.locator('[data-toast]')).toHaveCount(1)
          await page.unrouteAll({ behavior: 'ignoreErrors' })
        })

        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-013: the loading toast resolves to the error', async () => {
          const send = await holdRequests(page, '**/api/mock/invoices/inv-0193/send', {
            answer: { status: 502, body: { error: 'Mail relay unavailable' } },
          })
          send.release()
          await page.goto('/invoices/inv-0193')
          await page.getByRole('button', { name: 'Send invoice' }).click()
          await expect(
            page.locator('[data-toast]', { hasText: 'The invoice could not be sent' })
          ).toHaveAttribute('data-variant', 'error')
          await expect(page.locator('[data-toast]')).toHaveCount(1)
          await page.unrouteAll({ behavior: 'ignoreErrors' })
        })

        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-014: the placed toast posts its action', async () => {
          await startServerWithSchema(
            placedToastApp({
              toastVariant: 'warning',
              duration: 2000,
              actionLabel: 'Undo import',
              actionUrl: '/api/mock/imports/imp-77/undo',
            })
          )
          const undo = await holdRequests(page, '**/api/mock/imports/imp-77/undo', {
            answer: { status: 200, body: { undone: true } },
          })
          undo.release()
          await page.goto('/imports')
          await expect(
            page.locator('[data-toast]', { hasText: '42 contacts imported' })
          ).toHaveAttribute('data-variant', 'warning')
          await page.getByRole('button', { name: 'Undo import' }).click()
          await expect.poll(() => undo.count()).toBe(1)
        })

        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-015: the placed toast dismisses itself', async () => {
          await page.goto('/imports')
          const toast = page.locator('[data-toast]', { hasText: '42 contacts imported' })
          await expect(toast).toBeVisible()
          await expect(toast).toHaveCount(0, { timeout: 5000 })
        })
      }

      {
        // ── Story: US-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-002, retrying from a failure toast (-016)
        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-016: Retry on a failure toast runs the action again without asking twice', async () => {
          await startServerWithSchema(pauseSyncApp, { freshDatabase: true })
          let sent = 0
          await page.route('**/api/mock/syncs/nightly/pause', (route) => {
            sent += 1
            return route.fulfill({
              status: sent === 1 ? 503 : 200,
              contentType: 'application/json',
              body: sent === 1 ? '{"error":"Sync worker unavailable"}' : '{"paused":true}',
            })
          })
          await page.goto('/sync')
          await page.getByRole('button', { name: 'Pause the nightly sync' }).click()
          const confirmation = page.getByRole('alertdialog', { name: 'Pause the nightly sync?' })
          await confirmation.getByRole('button', { name: 'Pause' }).click()
          const failed = page.locator('[data-toast]', {
            hasText: 'Could not pause the nightly sync',
          })
          await failed.getByRole('button', { name: 'Retry' }).click()
          await expect.poll(() => sent).toBe(2)
          await expect(confirmation).toHaveCount(0)
          await expect(failed).toHaveCount(0)
          await expect(
            page.locator('[data-toast]', { hasText: 'Nightly sync paused' })
          ).toHaveAttribute('data-variant', 'success')
          await page.unrouteAll({ behavior: 'ignoreErrors' })
        })
      }
    }
  )
})

// ── Loading toasts and the placed toast
//
// A toast may be `loading`, a fetch toast takes a `loadingMessage` (a promise toast: one toast that
// resolves to the success or the error message), and the placed `toast` component takes
// `toastVariant`, `duration`, `actionLabel` and `actionUrl` — the pair a fetch toast carries
// (Reference: shadcn/ui Sonner). A toast is read as `[data-toast]` and its `data-variant`.

/** An invoice page whose Send button posts to a mocked endpoint and toasts through it. */
const sendInvoiceApp = {
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'invoice',
      path: '/invoices/inv-0193',
      meta: { lang: 'en-US', title: 'Invoice INV-0193', description: 'An invoice' },
      components: [
        {
          type: 'button',
          content: 'Send invoice',
          action: {
            type: 'fetch',
            url: '/api/mock/invoices/inv-0193/send',
            method: 'POST',
            body: { channel: 'email' },
            onSuccess: {
              type: 'toast',
              variant: 'success',
              message: 'Invoice sent to Maison Dufour',
              loadingMessage: 'Sending the invoice…',
            },
            onError: {
              type: 'toast',
              variant: 'error',
              message: 'The invoice could not be sent',
              loadingMessage: 'Sending the invoice…',
            },
          },
        },
      ],
    },
  ],
}

/** A page carrying one placed toast with the given keys spread in. */
const placedToastApp = (toast: Record<string, unknown>) => ({
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'imports',
      path: '/imports',
      meta: { lang: 'en-US', title: 'Imports', description: 'Contact imports' },
      components: [
        {
          type: 'toast',
          content: '42 contacts imported, 3 skipped as duplicates',
          ...toast,
        },
      ],
    },
  ],
})

test.describe('US-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-002: loading toasts and the placed toast', () => {
  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-012: loadingMessage shows a loading toast while the request is in flight, and the same toast turns into the success message',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A Send button whose request is held until the spec lets it go
      await startServerWithSchema(sendInvoiceApp)
      const send = await holdRequests(page, '**/api/mock/invoices/inv-0193/send', {
        answer: { status: 200, body: { sent: true } },
      })
      await page.goto('/invoices/inv-0193')

      // WHEN: The bookkeeper sends the invoice
      await page.getByRole('button', { name: 'Send invoice' }).click()

      // THEN: One loading toast says what is happening while the request waits
      const loading = page.locator('[data-toast]', { hasText: 'Sending the invoice…' })
      await expect(loading).toBeVisible()
      await expect(loading).toHaveAttribute('data-variant', 'loading')
      await expect.poll(() => send.count()).toBe(1)

      // WHEN: The server answers
      send.release()

      // THEN: The toast resolves to the success message — one toast, not two
      const sent = page.locator('[data-toast]', { hasText: 'Invoice sent to Maison Dufour' })
      await expect(sent).toBeVisible()
      await expect(sent).toHaveAttribute('data-variant', 'success')
      await expect(page.locator('[data-toast]', { hasText: 'Sending the invoice…' })).toHaveCount(0)
      await expect(page.locator('[data-toast]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-013: when the request fails the loading toast turns into the error message',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same Send button, whose request the server will refuse
      await startServerWithSchema(sendInvoiceApp)
      const send = await holdRequests(page, '**/api/mock/invoices/inv-0193/send', {
        answer: { status: 502, body: { error: 'Mail relay unavailable' } },
      })
      await page.goto('/invoices/inv-0193')

      // WHEN: The bookkeeper sends the invoice and the request fails
      await page.getByRole('button', { name: 'Send invoice' }).click()
      await expect(page.locator('[data-toast]', { hasText: 'Sending the invoice…' })).toBeVisible()
      send.release()

      // THEN: The one toast now carries the error
      const failed = page.locator('[data-toast]', { hasText: 'The invoice could not be sent' })
      await expect(failed).toBeVisible()
      await expect(failed).toHaveAttribute('data-variant', 'error')
      await expect(page.locator('[data-toast]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-014: a placed toast takes a toastVariant and an action button that posts to its actionUrl',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An import summary toast offering to undo the import
      await startServerWithSchema(
        placedToastApp({
          toastVariant: 'warning',
          actionLabel: 'Undo import',
          actionUrl: '/api/mock/imports/imp-77/undo',
        })
      )
      const undo = await holdRequests(page, '**/api/mock/imports/imp-77/undo', {
        answer: { status: 200, body: { undone: true } },
      })
      undo.release()
      await page.goto('/imports')

      // THEN: The toast is drawn in the warning variant with its action
      const toast = page.locator('[data-toast]', {
        hasText: '42 contacts imported, 3 skipped as duplicates',
      })
      await expect(toast).toBeVisible()
      await expect(toast).toHaveAttribute('data-variant', 'warning')

      // WHEN: The reader presses the action
      await toast.getByRole('button', { name: 'Undo import' }).click()

      // THEN: The action's URL received exactly one POST
      await expect.poll(() => undo.count()).toBe(1)
    }
  )

  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-015: a placed toast with a duration dismisses itself once that time has passed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The import summary, shown for two seconds
      await startServerWithSchema(placedToastApp({ toastVariant: 'success', duration: 2000 }))

      // WHEN: The page is opened
      await page.goto('/imports')
      const toast = page.locator('[data-toast]', {
        hasText: '42 contacts imported, 3 skipped as duplicates',
      })

      // THEN: The toast is shown …
      await expect(toast).toBeVisible()
      await expect(toast).toHaveAttribute('data-variant', 'success')

      // … and gone once its two seconds are up
      await expect(toast).toHaveCount(0, { timeout: 5000 })
    }
  )
})

// ── Retry from a failure toast (-016) ────────────────────────────────────────
//
// A fetch action's onError toast that declares an `actionLabel` and no
// `actionUrl` offers that label as a Retry: pressing it runs the same action
// again — the same request, then its own onSuccess or onError — without asking
// the action's confirmation a second time, and the failure toast goes away.

/** A sync page whose Pause button asks first, then posts, and offers Retry when the post fails. */
const pauseSyncApp = {
  name: 'atelier-sync',
  pages: [
    {
      id: '1',
      name: 'sync',
      path: '/sync',
      meta: { lang: 'en-GB', title: 'Nightly sync', description: 'The nightly stock sync' },
      components: [
        {
          type: 'button',
          content: 'Pause the nightly sync',
          confirm: {
            title: 'Pause the nightly sync?',
            message: 'Stock levels stop updating until it is resumed.',
            confirmLabel: 'Pause',
            cancelLabel: 'Keep it running',
          },
          action: {
            type: 'fetch' as const,
            url: '/api/mock/syncs/nightly/pause',
            method: 'POST' as const,
            body: { reason: 'stocktake' },
            onSuccess: {
              type: 'toast' as const,
              variant: 'success' as const,
              message: 'Nightly sync paused',
            },
            onError: {
              type: 'toast' as const,
              variant: 'destructive' as const,
              message: 'Could not pause the nightly sync',
              actionLabel: 'Retry',
            },
          },
        },
      ],
    },
  ],
}

test.describe('US-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-002: retrying from a failure toast', () => {
  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-016: an onError toast with an actionLabel and no actionUrl offers Retry, which runs the same action again without asking twice',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a Pause button whose first request fails and whose next one succeeds
      await startServerWithSchema(pauseSyncApp)
      const sent: { readonly method: string; readonly body: string | null }[] = []
      await page.route('**/api/mock/syncs/nightly/pause', (route) => {
        sent.push({ method: route.request().method(), body: route.request().postData() })
        return sent.length === 1
          ? route.fulfill({
              status: 503,
              contentType: 'application/json',
              body: JSON.stringify({ error: 'Sync worker unavailable' }),
            })
          : route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({ paused: true }),
            })
      })
      await page.goto('/sync')

      // WHEN: the stock manager pauses the sync and confirms
      await page.getByRole('button', { name: 'Pause the nightly sync' }).click()
      const confirmation = page.getByRole('alertdialog', { name: 'Pause the nightly sync?' })
      await confirmation.getByRole('button', { name: 'Pause' }).click()

      // THEN: the failure is a destructive toast offering Retry
      const failed = page.locator('[data-toast]', { hasText: 'Could not pause the nightly sync' })
      await expect(failed).toBeVisible()
      await expect(failed).toHaveAttribute('data-variant', 'destructive')
      const retry = failed.getByRole('button', { name: 'Retry' })
      await expect(retry).toBeVisible()
      expect(sent).toHaveLength(1)

      // WHEN: the server has recovered and she presses Retry
      await retry.click()

      // THEN: the same request is sent again, and nothing asks her to confirm a second time
      await expect.poll(() => sent.length).toBe(2)
      expect(sent[1]).toEqual(sent[0])
      await expect(confirmation).toHaveCount(0)

      // AND: the failure toast is gone, and the action's own success toast says it worked
      await expect(failed).toHaveCount(0)
      const paused = page.locator('[data-toast]', { hasText: 'Nightly sync paused' })
      await expect(paused).toBeVisible()
      await expect(paused).toHaveAttribute('data-variant', 'success')
    }
  )
})
