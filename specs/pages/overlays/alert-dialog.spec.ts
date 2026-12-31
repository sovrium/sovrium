/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectInFlight, holdRequests } from '@/specs/fixtures/in-flight'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Alert Dialog Component
 *
 */

test.describe('US-PAGES-OVERLAYS-001: Alert Dialog Component', () => {
  const alertDialogSchema = {
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'admin',
        path: '/admin',
        components: [
          {
            type: 'button',
            props: {
              id: 'delete-btn',
              label: 'Delete Account',
              interactions: { click: { modal: 'confirm-delete' } },
            },
            variant: 'destructive',
          },
          {
            type: 'alert-dialog',
            props: {
              id: 'confirm-delete',
              title: 'Are you absolutely sure?',
            },
            content:
              'This action cannot be undone. This will permanently delete your account and remove your data from our servers.',
            cancelLabel: 'Cancel',
            confirmLabel: 'Yes, delete account',
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-ALERTDIALOG-001: type: alert-dialog renders a blocking confirmation dialog',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a button that triggers an alert dialog
      await startServerWithSchema(alertDialogSchema)
      await page.goto('/admin')

      // WHEN: user clicks the delete button
      await page.locator('#delete-btn').click()

      // THEN: the alert dialog appears with title, description, and action buttons
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText('Are you absolutely sure?')
      await expect(dialog).toContainText('This action cannot be undone')
    }
  )

  test(
    'APP-PAGES-ALERTDIALOG-002: cancel button closes the dialog without action',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an open alert dialog
      await startServerWithSchema(alertDialogSchema)
      await page.goto('/admin')
      await page.locator('#delete-btn').click()
      await expect(page.getByRole('alertdialog')).toBeVisible()

      // WHEN: user clicks the Cancel button
      await page.getByRole('button', { name: 'Cancel' }).click()

      // THEN: the dialog is closed
      await expect(page.getByRole('alertdialog')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-ALERTDIALOG-003: confirm button closes the dialog and triggers the action',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an open alert dialog
      await startServerWithSchema(alertDialogSchema)
      await page.goto('/admin')
      await page.locator('#delete-btn').click()
      await expect(page.getByRole('alertdialog')).toBeVisible()

      // WHEN: user clicks the confirm button
      await page.getByRole('button', { name: 'Yes, delete account' }).click()

      // THEN: the dialog is closed (action would be triggered)
      await expect(page.getByRole('alertdialog')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-ALERTDIALOG-004: Escape closes the alert dialog like Cancel, while a click outside it does not',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an open alert dialog
      await startServerWithSchema(alertDialogSchema)
      await page.goto('/admin')
      await page.locator('#delete-btn').click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toBeVisible()

      // WHEN: the user clicks outside the dialog, on the backdrop
      await page.mouse.click(8, 8)

      // THEN: the alert dialog stays open — a stray click never dismisses a confirmation
      await expect(dialog).toBeVisible()

      // WHEN: the user presses Escape
      await page.keyboard.press('Escape')

      // THEN: the alert dialog closes, exactly as Cancel would
      await expect(dialog).toBeHidden()
    }
  )

  // An app where the alert-dialog's confirm carries an automation `action`
  // whose automation writes an observable row. Confirming must dispatch the
  // automation (form-action POST → run row → record-create side effect), then
  // close the dialog. See DEC-037.
  const confirmActionSchema = {
    name: 'alert-dialog-action-app',
    tables: [
      {
        name: 'audit_log',
        fields: [{ name: 'note', type: 'single-line-text' as const }],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    automations: [
      {
        name: 'record-confirm',
        trigger: { type: 'manual' as const },
        actions: [
          {
            name: 'writeAudit',
            type: 'record' as const,
            operator: 'create' as const,
            props: { table: 'audit_log', data: { note: 'confirmed-via-alert-dialog' } },
          },
        ],
      },
    ],
    pages: [
      {
        id: '1',
        name: 'admin',
        path: '/admin',
        components: [
          {
            type: 'button' as const,
            props: {
              id: 'open-confirm',
              label: 'Delete Account',
              interactions: { click: { modal: 'confirm-action' } },
            },
            variant: 'destructive' as const,
          },
          {
            type: 'alert-dialog' as const,
            props: { id: 'confirm-action', title: 'Are you absolutely sure?' },
            content: 'This permanently deletes your account.',
            cancelLabel: 'Cancel',
            confirmLabel: 'Yes, delete account',
            action: { type: 'automation' as const, name: 'record-confirm' },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-ALERTDIALOG-005: confirm dispatches the configured automation action and closes the dialog',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an alert dialog whose confirm carries an automation action
      await startServerWithSchema(confirmActionSchema)
      await page.goto('/admin')
      await page.locator('#open-confirm').click()
      await expect(page.getByRole('alertdialog')).toBeVisible()

      // WHEN: the user confirms
      await page.getByRole('button', { name: 'Yes, delete account' }).click()

      // THEN: the configured automation actually ran — its record/create wrote a
      // row to audit_log (observable through the public records API). A confirm that only closed
      // the dialog would write nothing.
      await expect
        .poll(
          async () => {
            const res = await page.request.get('/api/tables/audit_log/records')
            if (!res.ok()) return -1
            const body = (await res.json()) as { records?: ReadonlyArray<unknown> }
            return body.records?.length ?? 0
          },
          {
            timeout: 10_000,
            message: 'confirm never dispatched the automation — no audit_log row was written',
          }
        )
        .toBeGreaterThan(0)

      // AND: the dialog closes after confirming.
      await expect(page.getByRole('alertdialog')).toBeHidden()

      // AND: the written row carries the automation's data payload.
      const res = await page.request.get('/api/tables/audit_log/records')
      const body = (await res.json()) as {
        records?: ReadonlyArray<{ fields?: { note?: string } }>
      }
      expect(body.records?.[0]?.fields?.note).toBe('confirmed-via-alert-dialog')
    }
  )

  // A month-end page where each confirmation gates an awaited automation:
  // closing the books succeeds and should move the accountant to the closed
  // month, posting the ledger fails on its first step and should say so. A button with the same
  // `action` honours `await`, `pendingLabel`, `onSuccess` and `onError`; the alert dialog's confirm
  // does too.
  const monthEndApp = {
    name: 'month-end-app',
    automations: [
      {
        name: 'close-books',
        trigger: { type: 'manual' as const },
        actions: [
          {
            name: 'logClose',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: {
              code: 'async function execute(context: CodeContext) { context.log.info("September closed"); }',
            },
          },
        ],
      },
      {
        name: 'post-ledger',
        trigger: { type: 'manual' as const },
        actions: [
          {
            name: 'postLedger',
            type: 'code' as const,
            operator: 'runTypescript' as const,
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
            type: 'button' as const,
            content: 'Close September',
            props: { interactions: { click: { modal: 'confirm-close' } } },
          },
          {
            type: 'alert-dialog' as const,
            props: {
              id: 'confirm-close',
              title: 'Close September?',
              description: 'No entry can be added to a closed month.',
            },
            confirmLabel: 'Close the month',
            cancelLabel: 'Keep it open',
            action: {
              type: 'automation' as const,
              name: 'close-books',
              await: true,
              pendingLabel: 'Closing the month…',
              onSuccess: { navigate: '/closed' },
              onError: { toast: { variant: 'error' as const, message: 'Closing failed' } },
            },
          },
          {
            type: 'button' as const,
            content: 'Post the ledger',
            props: { interactions: { click: { modal: 'confirm-post' } } },
          },
          {
            type: 'alert-dialog' as const,
            props: { id: 'confirm-post', title: 'Post the September ledger?' },
            confirmLabel: 'Post it',
            cancelLabel: 'Not now',
            action: {
              type: 'automation' as const,
              name: 'post-ledger',
              await: true,
              onSuccess: { navigate: '/closed' },
              onError: {
                toast: { variant: 'error' as const, message: 'Posting the ledger failed' },
              },
            },
          },
        ],
      },
      {
        name: 'closed',
        path: '/closed',
        meta: { lang: 'en-GB', title: 'Closed', description: 'The month is closed' },
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'September is closed' },
        ],
      },
    ],
  }

  test(
    'APP-PAGES-ALERTDIALOG-008: confirming an awaited automation moves the reader to onSuccess.navigate once the run has ended',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the month-end page, its close confirmation gating an awaited
      // automation whose success leads to /closed
      await startServerWithSchema(monthEndApp)
      await page.goto('/month-end')
      await page.getByRole('button', { name: 'Close September' }).click()
      await expect(page.getByRole('alertdialog')).toBeVisible()

      // WHEN: the accountant confirms and the run completes
      const run = page.waitForResponse(/\/api\/automations\/close-books\/form-action/)
      await page.getByRole('button', { name: 'Close the month' }).click()
      expect(((await (await run).json()) as { status?: string }).status).toBe('completed')

      // THEN: the browser lands on /closed
      await expect(page).toHaveURL(/\/closed$/)
      await expect(page.getByRole('heading', { name: 'September is closed' })).toBeVisible()

      // AND: no error toast was shown on the way
      await expect(page.locator('[data-toast]', { hasText: 'Closing failed' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-ALERTDIALOG-009: confirming an awaited automation whose run fails shows onError.toast and does not follow onSuccess',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the post confirmation, whose automation fails on its first step
      await startServerWithSchema(monthEndApp)
      await page.goto('/month-end')
      await page.getByRole('button', { name: 'Post the ledger' }).click()
      await expect(page.getByRole('alertdialog')).toBeVisible()

      // WHEN: the accountant confirms
      const run = page.waitForResponse(/\/api\/automations\/post-ledger\/form-action/)
      await page.getByRole('button', { name: 'Post it' }).click()

      // THEN (control): the run did fail, as its answer says
      expect(((await (await run).json()) as { status?: string }).status).toBe('failed')

      // AND: the onError toast shows
      await expect(
        page.locator('[data-toast]', { hasText: 'Posting the ledger failed' })
      ).toBeVisible()

      // AND: the reader stays on the month-end page
      await expect(page).toHaveURL(/\/month-end$/)
    }
  )

  test(
    'APP-PAGES-ALERTDIALOG-010: with await and pendingLabel, the confirm button shows the pending label, disabled and busy, until the run ends, as a button does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the close confirmation, its run held open at the server's door
      await startServerWithSchema(monthEndApp)
      const run = await holdRequests(page, '**/api/automations/close-books/form-action')
      await page.goto('/month-end')
      await page.getByRole('button', { name: 'Close September' }).click()
      const confirm = page.getByRole('alertdialog').getByRole('button', { name: 'Close the month' })

      // WHEN: the accountant confirms
      await confirm.click()

      // THEN: while the run is open, the confirm button reads the pending
      // label beside the spinner, disabled and busy, and the dialog stays
      const pending = page.getByRole('alertdialog').locator('button[aria-busy="true"]')
      await expectInFlight(pending, 'Closing the month…')
      await expect(page.getByRole('alertdialog')).toBeVisible()

      // AND: only one run was started
      expect(run.count()).toBe(1)

      // WHEN: the run ends
      run.release()

      // THEN: the reader moves on to /closed
      await expect(page).toHaveURL(/\/closed$/)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-ALERTDIALOG-REGRESSION: user can interact with alert dialog confirmation flow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(alertDialogSchema)
      await page.goto('/admin')

      await test.step('APP-PAGES-ALERTDIALOG-001: renders blocking dialog', async () => {
        await page.locator('#delete-btn').click()
        await expect(page.getByRole('alertdialog')).toBeVisible()
        await expect(page.getByRole('alertdialog')).toContainText('Are you absolutely sure?')
      })

      await test.step('APP-PAGES-ALERTDIALOG-002: cancel closes dialog', async () => {
        await page.getByRole('button', { name: 'Cancel' }).click()
        await expect(page.getByRole('alertdialog')).toBeHidden()
      })

      await test.step('APP-PAGES-ALERTDIALOG-003: confirm closes and triggers action', async () => {
        await page.locator('#delete-btn').click()
        await page.getByRole('button', { name: 'Yes, delete account' }).click()
        await expect(page.getByRole('alertdialog')).toBeHidden()
      })

      await test.step('APP-PAGES-ALERTDIALOG-004: Escape closes the alert dialog like Cancel, while a click outside it does not', async () => {
        await page.locator('#delete-btn').click()
        await expect(page.getByRole('alertdialog')).toBeVisible()
        await page.mouse.click(8, 8)
        await expect(page.getByRole('alertdialog')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('alertdialog')).toBeHidden()
      })

      {
        await test.step('APP-PAGES-ALERTDIALOG-ACTION-REGRESSION: confirming an alert-dialog dispatches its configured automation and closes', async () => {
          await startServerWithSchema(confirmActionSchema, { freshDatabase: true })
          await page.goto('/admin')
        })

        await test.step('APP-PAGES-ALERTDIALOG-001: opening shows the blocking dialog', async () => {
          await page.locator('#open-confirm').click()
          await expect(page.getByRole('alertdialog')).toBeVisible()
          await expect(page.getByRole('alertdialog')).toContainText('Are you absolutely sure?')
        })

        await test.step('APP-PAGES-ALERTDIALOG-005: confirm dispatches the automation and closes', async () => {
          await page.getByRole('button', { name: 'Yes, delete account' }).click()
          await expect
            .poll(async () => {
              const res = await page.request.get('/api/tables/audit_log/records')
              if (!res.ok()) return -1
              const body = (await res.json()) as { records?: ReadonlyArray<unknown> }
              return body.records?.length ?? 0
            })
            .toBeGreaterThan(0)
          await expect(page.getByRole('alertdialog')).toBeHidden()
        })
      }

      {
        // ── Story: APP-PAGES-ALERTDIALOG-SIZE-REGRESSION (-006, -007)
        await test.step('APP-PAGES-ALERTDIALOG-SIZE-REGRESSION: a workspace owner confirms a cancellation from a small alert dialog with a warning icon', async () => {
          await startServerWithSchema(
            cancelSubscriptionApp({ size: 'sm', icon: 'triangle-alert' }),
            { freshDatabase: true }
          )
          await openedWidth(page)
        })

        await test.step('APP-PAGES-ALERTDIALOG-006: the confirmation names its small size', async () => {
          await expect(page.getByRole('alertdialog')).toHaveAttribute('data-size', 'sm')
        })

        await test.step('APP-PAGES-ALERTDIALOG-007: the icon sits in the media slot, above the title', async () => {
          const dialog = page.getByRole('alertdialog', { name: 'Cancel your subscription?' })
          const media = dialog.locator('[data-slot="alert-dialog-media"]')
          await expect(media.locator('svg')).toBeVisible()
          await expect(media).toHaveAttribute('aria-hidden', 'true')
          const mediaBox = await media.boundingBox()
          const titleBox = await dialog.getByText('Cancel your subscription?').boundingBox()
          expect(mediaBox && titleBox).toBeTruthy()
          if (!mediaBox || !titleBox) return
          expect(mediaBox.y + mediaBox.height).toBeLessThanOrEqual(titleBox.y + 1)
        })
      }

      {
        await test.step('APP-PAGES-ALERTDIALOG-010: with await and pendingLabel, the confirm button is pending until the run ends', async () => {
          await startServerWithSchema(monthEndApp, { freshDatabase: true })
          const run = await holdRequests(page, '**/api/automations/close-books/form-action')
          await page.goto('/month-end')
          await page.getByRole('button', { name: 'Close September' }).click()
          await page
            .getByRole('alertdialog')
            .getByRole('button', { name: 'Close the month' })
            .click()
          const pending = page.getByRole('alertdialog').locator('button[aria-busy="true"]')
          await expectInFlight(pending, 'Closing the month…')
          await expect(page.getByRole('alertdialog')).toBeVisible()
          expect(run.count()).toBe(1)
          run.release()
        })

        await test.step('APP-PAGES-ALERTDIALOG-008: the awaited run ends and the reader moves on to onSuccess.navigate', async () => {
          await expect(page).toHaveURL(/\/closed$/)
          await expect(page.getByRole('heading', { name: 'September is closed' })).toBeVisible()
          await expect(page.locator('[data-toast]', { hasText: 'Closing failed' })).toHaveCount(0)
          await page.unrouteAll({ behavior: 'ignoreErrors' })
        })

        await test.step('APP-PAGES-ALERTDIALOG-009: a failed awaited run shows onError.toast and stays on the page', async () => {
          await page.goto('/month-end')
          await page.getByRole('button', { name: 'Post the ledger' }).click()
          const run = page.waitForResponse(/\/api\/automations\/post-ledger\/form-action/)
          await page.getByRole('button', { name: 'Post it' }).click()
          expect(((await (await run).json()) as { status?: string }).status).toBe('failed')
          await expect(
            page.locator('[data-toast]', { hasText: 'Posting the ledger failed' })
          ).toBeVisible()
          await expect(page).toHaveURL(/\/month-end$/)
        })
      }

      await test.step('APP-PAGES-ALERTDIALOG-011: a body written as a translation key reads in the page language', async () => {
        await startServerWithSchema(leaveWorkspaceApp, { freshDatabase: true })
        for (const [path, open, body] of [
          [
            '/en/settings',
            'Leave workspace',
            'Your projects stay with the team, and you lose access to them.',
          ],
          [
            '/fr/settings',
            "Quitter l'espace",
            "Vos projets restent à l'équipe, et vous n'y avez plus accès.",
          ],
        ] as const) {
          await page.goto(path)
          await page.getByRole('button', { name: open, exact: true }).click()
          await expect(page.getByRole('alertdialog')).toHaveAccessibleDescription(body)
        }
      })
    }
  )
})

// ── Size and media icon ───────────────
//
// `size` and `icon` on `alert-dialog` (Reference: shadcn/ui Alert Dialog, its `size` and media
// slot).
//
// Where the media sits follows shadcn's header: at the small size it stacks
// above the title on every viewport, while at the default size from the `sm`
// breakpoint up it sits BESIDE the title (the header becomes a two-row grid
// and the media spans both rows). So the "above the title" criterion is read
// on a small confirmation, and the default size's layout is shadcn's to keep.

/** A billing page whose "Cancel subscription" confirmation takes a size and an icon. */
const cancelSubscriptionApp = (extra: Record<string, unknown>) => ({
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'billing',
      path: '/billing',
      meta: { lang: 'en-US', title: 'Billing', description: 'Subscription and invoices' },
      components: [
        {
          type: 'button',
          variant: 'destructive',
          props: {
            id: 'cancel-subscription',
            label: 'Cancel subscription',
            interactions: { click: { modal: 'confirm-cancel' } },
          },
        },
        {
          type: 'alert-dialog',
          props: { id: 'confirm-cancel', title: 'Cancel your subscription?' },
          content: 'Your workspace stays readable until the end of the billing period.',
          cancelLabel: 'Keep subscription',
          confirmLabel: 'Cancel subscription',
          ...extra,
        },
      ],
    },
  ],
})

/** Open the confirmation and return its width. */
const openedWidth = async (page: Page): Promise<number> => {
  await page.goto('/billing')
  await page.locator('#cancel-subscription').click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toBeVisible()
  const box = await dialog.boundingBox()
  if (!box) throw new Error('the alert dialog has no layout box')
  return box.width
}

test.describe('US-PAGES-OVERLAYS-001: alert dialog size and icon', () => {
  test(
    'APP-PAGES-ALERTDIALOG-006: size sm draws a narrower confirmation than the default size, and names its size',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: The confirmation at its default size
      await page.setViewportSize({ width: 1280, height: 800 })
      await startServerWithSchema(cancelSubscriptionApp({}))
      const defaultWidth = await openedWidth(page)
      await expect(page.getByRole('alertdialog')).toHaveAttribute('data-size', 'default')

      // WHEN: The same confirmation is declared small
      await startServerWithSchema(cancelSubscriptionApp({ size: 'sm' }))
      const smallWidth = await openedWidth(page)

      // THEN: It names its size and is drawn narrower
      await expect(page.getByRole('alertdialog')).toHaveAttribute('data-size', 'sm')
      expect(smallWidth).toBeLessThan(defaultWidth)

      // AND: Its two actions are still both there
      await expect(page.getByRole('button', { name: 'Keep subscription' })).toBeVisible()
      await expect(
        page.getByRole('alertdialog').getByRole('button', { name: 'Cancel subscription' })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ALERTDIALOG-007: icon draws a Lucide icon in the media slot, above the title of a small confirmation, hidden from assistive technology',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A small confirmation with a warning icon, on a desktop viewport
      // where only the small size stacks the media above the title
      await page.setViewportSize({ width: 1280, height: 800 })
      await startServerWithSchema(cancelSubscriptionApp({ size: 'sm', icon: 'triangle-alert' }))

      // WHEN: The confirmation is opened
      await openedWidth(page)
      const dialog = page.getByRole('alertdialog')

      // THEN: An icon is drawn in the media slot …
      const media = dialog.locator('[data-slot="alert-dialog-media"]')
      await expect(media.locator('svg')).toBeVisible()
      await expect(media).toHaveAttribute('aria-hidden', 'true')

      // … above the title, which stays the dialog's accessible name
      const title = dialog.getByText('Cancel your subscription?')
      const mediaBox = await media.boundingBox()
      const titleBox = await title.boundingBox()
      expect(mediaBox && titleBox).toBeTruthy()
      if (!mediaBox || !titleBox) return
      expect(mediaBox.y + mediaBox.height).toBeLessThanOrEqual(titleBox.y + 1)
      await expect(
        page.getByRole('alertdialog', { name: 'Cancel your subscription?' })
      ).toBeVisible()
    }
  )
})

/** A workspace settings page in English and French, every word of its confirmation a translation key. */
const leaveWorkspaceApp = {
  name: 'workspace-settings',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: {
        'leave.open': 'Leave workspace',
        'leave.title': 'Leave this workspace?',
        'leave.body': 'Your projects stay with the team, and you lose access to them.',
        'leave.confirm': 'Leave now',
        'leave.cancel': 'Stay',
      },
      fr: {
        'leave.open': "Quitter l'espace",
        'leave.title': 'Quitter cet espace ?',
        'leave.body': "Vos projets restent à l'équipe, et vous n'y avez plus accès.",
        'leave.confirm': 'Quitter maintenant',
        'leave.cancel': 'Rester',
      },
    },
  },
  pages: [
    {
      name: 'settings',
      path: '/settings',
      meta: { title: 'Settings', description: 'Workspace settings' },
      components: [
        {
          type: 'button' as const,
          content: '$t:leave.open',
          interactions: { click: { modal: 'leave-workspace' } },
        },
        {
          type: 'alert-dialog' as const,
          props: { id: 'leave-workspace', title: '$t:leave.title' },
          content: '$t:leave.body',
          confirmLabel: '$t:leave.confirm',
          cancelLabel: '$t:leave.cancel',
        },
      ],
    },
  ],
}

test.describe('US-PAGES-OVERLAYS-001: alert dialog in the page language', () => {
  // The body is translated like the title and the two labels beside it, never printed as its key.
  test(
    'APP-PAGES-ALERTDIALOG-011: the body of an alert dialog written as a translation key reads in the page language, as its title and its two labels do',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a settings page in English and French whose confirmation is
      // written with translation keys only
      await startServerWithSchema(leaveWorkspaceApp)

      for (const said of [
        {
          path: '/en/settings',
          open: 'Leave workspace',
          title: 'Leave this workspace?',
          body: 'Your projects stay with the team, and you lose access to them.',
          confirm: 'Leave now',
          cancel: 'Stay',
        },
        {
          path: '/fr/settings',
          open: "Quitter l'espace",
          title: 'Quitter cet espace ?',
          body: "Vos projets restent à l'équipe, et vous n'y avez plus accès.",
          confirm: 'Quitter maintenant',
          cancel: 'Rester',
        },
      ]) {
        // WHEN: the reader opens the confirmation in this language
        await page.goto(said.path)
        await page.getByRole('button', { name: said.open, exact: true }).click()
        const dialog = page.getByRole('alertdialog', { name: said.title })

        // THEN (control): its title and its two buttons read in this language
        await expect(dialog).toBeVisible()
        await expect(dialog.getByRole('button', { name: said.confirm, exact: true })).toBeVisible()
        await expect(dialog.getByRole('button', { name: said.cancel, exact: true })).toBeVisible()

        // THEN: its body reads in this language too, on screen and to a screen reader
        await expect(dialog.getByText(said.body, { exact: true })).toBeVisible()
        await expect(dialog).toHaveAccessibleDescription(said.body)
      }
    }
  )
})
