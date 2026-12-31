/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/** A French booking page whose deposit fails twice: from the button itself, and from a refused request (`-019`). */
const frenchBooking = (translations?: Record<string, string>) => ({
  name: 'test-app',
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' } as const],
    ...(translations ? { translations: { fr: translations } } : {}),
  },
  pages: [
    {
      id: '1',
      name: 'reservation',
      path: '/reservation',
      meta: { lang: 'fr-FR', title: 'Réservation', description: 'Réserver une place' },
      components: [
        {
          type: 'button' as const,
          content: 'Payer l’acompte',
          action: {
            type: 'toast' as const,
            message: 'Le paiement a été refusé',
            variant: 'error' as const,
          },
        },
        {
          type: 'button' as const,
          content: 'Envoyer la demande',
          action: {
            type: 'fetch' as const,
            url: '/api/tables/inconnue/records',
            method: 'POST' as const,
            body: { name: 'Camille' },
            onError: {
              type: 'toast' as const,
              variant: 'error' as const,
              message: 'La demande n’a pas été envoyée',
            },
          },
        },
      ],
    },
  ],
})

/**
 * E2E Tests for Toast Display
 *
 * User Story: US-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-001
 */

test.describe('US-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-001: Toast Display', () => {
  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-001: type toast in an action response renders a notification message',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A page with a button that triggers a toast on success
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
            ],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'contacts',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts' },
            components: [
              {
                type: 'button',
                content: 'Save Contact',
                props: { id: 'save-btn' },
                action: {
                  type: 'fetch',
                  url: '/api/tables/contacts/records',
                  method: 'POST',
                  body: { name: 'Alice Johnson', email: 'alice@example.com' },
                  onSuccess: {
                    type: 'toast',
                    variant: 'success',
                    message: 'Contact saved successfully!',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Clicking the Save Contact button
      await page.goto('/contacts')
      await page.getByRole('button', { name: 'Save Contact' }).click()

      // THEN: A success toast notification appears with the configured message
      const toast = page.getByRole('status').filter({ hasText: 'Contact saved successfully!' })
      await expect(toast).toBeVisible()
    }
  )

  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-002: Toast supports variant styling: default, success, destructive, warning',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A page with buttons that trigger toasts of different variants
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'toast-demo',
            path: '/toast-demo',
            meta: { lang: 'en-US', title: 'Toast Demo', description: 'Demo' },
            components: [
              {
                type: 'button',
                content: 'Show Success',
                props: { id: 'success-btn' },
                action: {
                  type: 'fetch',
                  url: '/api/tables/contacts/records',
                  method: 'POST',
                  body: { name: 'Test' },
                  onSuccess: {
                    type: 'toast',
                    variant: 'success',
                    message: 'Operation succeeded',
                  },
                },
              },
              {
                type: 'button',
                content: 'Show Error',
                props: { id: 'error-btn' },
                action: {
                  type: 'fetch',
                  url: '/api/tables/nonexistent/records',
                  method: 'POST',
                  body: { name: 'Test' },
                  onError: {
                    type: 'toast',
                    variant: 'destructive',
                    message: 'Operation failed',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Clicking the success button
      await page.goto('/toast-demo')
      await page.getByRole('button', { name: 'Show Success' }).click()

      // THEN: A toast with success variant styling appears
      const successToast = page.locator('[data-variant="success"]')
      await expect(successToast).toBeVisible()
      await expect(successToast).toContainText('Operation succeeded')

      // WHEN: Clicking the error button
      await page.getByRole('button', { name: 'Show Error' }).click()

      // THEN: A toast with destructive variant styling appears
      const errorToast = page.locator('[data-variant="destructive"]')
      await expect(errorToast).toBeVisible()
      await expect(errorToast).toContainText('Operation failed')
    }
  )

  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-017: an error toast is drawn in the error colours, never in the colours of a success toast',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a booking page with one button that confirms and one that fails
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'booking',
            path: '/booking',
            meta: { lang: 'en-US', title: 'Booking', description: 'Book a workshop seat' },
            components: [
              {
                type: 'button',
                content: 'Confirm seat',
                action: { type: 'toast', message: 'Seat booked for Thursday', variant: 'success' },
              },
              {
                type: 'button',
                content: 'Pay deposit',
                action: { type: 'toast', message: 'The payment was declined', variant: 'error' },
              },
            ],
          },
        ],
      })
      await page.goto('/booking')

      // WHEN: the visitor raises the confirmation, then the failure
      await page.getByRole('button', { name: 'Confirm seat' }).click()
      const success = page.locator('[data-sonner-toaster] [data-toast][data-variant="success"]')
      await expect(success).toBeVisible()
      await page.getByRole('button', { name: 'Pay deposit' }).click()
      const failure = page.locator('[data-sonner-toaster] [data-toast][data-variant="error"]')
      await expect(failure).toBeVisible()

      // THEN: the failure takes the error roles the inline alerts use
      const errorRoles = await page.evaluate(() => {
        const probe = document.createElement('div')
        probe.style.backgroundColor = 'var(--color-error-bg)'
        probe.style.color = 'var(--color-error-fg)'
        document.body.append(probe)
        const style = getComputedStyle(probe)
        const roles = { background: style.backgroundColor, color: style.color }
        probe.remove()
        return roles
      })
      const colours = (toast: typeof failure) =>
        toast.evaluate((el) => {
          const style = getComputedStyle(el)
          return { background: style.backgroundColor, color: style.color }
        })
      const failureColours = await colours(failure)
      expect(failureColours).toEqual(errorRoles)

      // AND: a reader cannot mistake it for the confirmation standing beside it
      const successColours = await colours(success)
      expect(successColours.background).not.toBe(failureColours.background)
    }
  )

  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-018: design.components.toast reaches every toast, and a variant only the toasts of that variant',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app whose design squares every toast and gives a failure a
      // heavy border, set once for the app
      await startServerWithSchema({
        name: 'test-app',
        design: {
          components: {
            toast: {
              parts: { root: 'rounded-none' },
              variants: { error: { root: 'border-4' } },
            },
          },
        },
        pages: [
          {
            id: '1',
            name: 'booking',
            path: '/booking',
            meta: { lang: 'en-US', title: 'Booking', description: 'Book a workshop seat' },
            components: [
              {
                type: 'button',
                content: 'Confirm seat',
                action: { type: 'toast', message: 'Seat booked for Thursday', variant: 'success' },
              },
              {
                type: 'button',
                content: 'Pay deposit',
                action: { type: 'toast', message: 'The payment was declined', variant: 'error' },
              },
            ],
          },
        ],
      })
      await page.goto('/booking')

      // WHEN: the visitor raises a confirmation and a failure
      await page.getByRole('button', { name: 'Confirm seat' }).click()
      await page.getByRole('button', { name: 'Pay deposit' }).click()
      const success = page.locator('[data-sonner-toaster] [data-toast][data-variant="success"]')
      const failure = page.locator('[data-sonner-toaster] [data-toast][data-variant="error"]')
      await expect(success).toBeVisible()
      await expect(failure).toBeVisible()

      // THEN: the app-wide classes are on both toasts and take effect
      await expect(success).toHaveClass(/(^|\s)rounded-none(\s|$)/)
      await expect(failure).toHaveClass(/(^|\s)rounded-none(\s|$)/)
      await expect(success).toHaveCSS('border-top-left-radius', '0px')
      await expect(failure).toHaveCSS('border-top-left-radius', '0px')

      // AND: the error variant's classes are on the failure only
      await expect(failure).toHaveClass(/(^|\s)border-4(\s|$)/)
      await expect(failure).toHaveCSS('border-top-width', '4px')
      await expect(success).not.toHaveClass(/(^|\s)border-4(\s|$)/)
      await expect(success).not.toHaveCSS('border-top-width', '4px')
    }
  )

  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-019: on a French page the toast close button is named « Fermer », and an author renames it under sovrium.toast.dismiss',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a French booking page whose deposit button fails — once raised
      // by the button itself, once by a request the server refuses
      await startServerWithSchema(frenchBooking())
      await page.goto('/reservation')

      // WHEN: the visitor raises both failures
      await page.getByRole('button', { name: 'Payer l’acompte' }).click()
      await page.getByRole('button', { name: 'Envoyer la demande' }).click()
      const toasts = page.locator('[data-sonner-toaster] [data-toast][data-variant="error"]')
      await expect(toasts).toHaveCount(2)

      // THEN: each close button is named in French, and none in English
      for (const toast of await toasts.all()) {
        await expect(toast.getByRole('button', { name: 'Fermer', exact: true })).toBeVisible()
      }
      await expect(page.getByRole('button', { name: 'Dismiss' })).toHaveCount(0)

      // WHEN: the author renames the control under sovrium.toast.dismiss
      await startServerWithSchema(frenchBooking({ 'sovrium.toast.dismiss': 'Masquer' }), {
        freshDatabase: true,
      })
      await page.goto('/reservation')
      await page.getByRole('button', { name: 'Payer l’acompte' }).click()
      await page.getByRole('button', { name: 'Envoyer la demande' }).click()
      await expect(toasts).toHaveCount(2)

      // THEN: the author's word names every close button
      for (const toast of await toasts.all()) {
        await expect(toast.getByRole('button', { name: 'Masquer', exact: true })).toBeVisible()
      }
      await expect(page.getByRole('button', { name: 'Fermer', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-020: should draw a raised status toast’s icon hidden from assistive technology, and put the `toast` entry’s `icon`, `title` and `description` parts on it, as on a placed toast',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an address book whose design sets a toast's title in bold over
      // a smaller message, with a larger icon, and whose contact page confirms
      // a save with a titled success toast
      await startServerWithSchema({
        name: 'address-book',
        design: {
          components: {
            toast: { parts: { icon: 'size-6', title: 'font-bold', description: 'text-xs' } },
          },
        },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'email', type: 'email', required: true },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'contact',
            path: '/contacts/:id',
            meta: { lang: 'en-US', title: 'Contact', description: 'One contact' },
            components: [
              {
                type: 'form',
                props: { id: 'edit-contact-form' },
                dataSource: { table: 'contacts', mode: 'single', param: 'id' },
                action: {
                  type: 'crud',
                  operation: 'update',
                  table: 'contacts',
                  onSuccess: {
                    toast: {
                      title: 'Saved.',
                      message: 'Ada Lovelace is up to date.',
                      variant: 'success',
                    },
                  },
                },
              },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO contacts (name, email) VALUES ('Ada Byron', 'ada.byron@example.com')"
      )

      // WHEN: the reader corrects the contact's name and saves
      await page.goto('/contacts/1')
      await page.locator('[name="name"]').fill('Ada Lovelace')
      await page.locator('#edit-contact-form button[type="submit"]').click()

      // THEN: the save raised its titled toast
      const title = page.locator('[data-slot="toast-title"]').filter({ hasText: 'Saved.' })
      await expect(title).toBeVisible()
      const toast = page.locator('[data-toast]').filter({ has: title })
      const message = toast.locator('[data-slot="toast-description"]')
      await expect(message).toHaveText('Ada Lovelace is up to date.')

      // AND: the success toast draws its icon before its text, hidden from
      // assistive technology
      const icon = toast.locator('[data-slot="toast-icon"]')
      await expect(icon).toBeVisible()
      await expect(icon).toHaveAttribute('aria-hidden', 'true')
      expect(
        await icon.evaluate(
          (element, other) =>
            other !== null &&
            (element.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
          await title.elementHandle()
        )
      ).toBe(true)

      // AND: the entry's parts reach the icon, the title and the message
      await expect(icon).toHaveCSS('width', '24px')
      await expect(title).toHaveCSS('font-weight', '700')
      await expect(message).toHaveCSS('font-size', '12px')
    }
  )

  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-021: should show the `title` of an action’s toast wherever the action raises it, on a button and on a table’s row action alike',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, context, startServerWithSchema, executeQuery }) => {
      // GIVEN: a webhooks page with a "Copy URL" button, and a list of
      // webhooks whose rows each copy their own URL, every copy confirmed by a
      // titled toast
      const copied = {
        toast: { title: 'Copied.', message: 'The address is on your clipboard.' },
      }
      await startServerWithSchema({
        name: 'shop-webhooks',
        tables: [
          {
            id: 1,
            name: 'webhooks',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'url', type: 'single-line-text' },
            ],
            permissions: { read: 'all' },
          },
        ],
        pages: [
          {
            name: 'webhooks',
            path: '/',
            meta: { lang: 'en-US', title: 'Webhooks', description: 'Every webhook endpoint' },
            components: [
              {
                type: 'button',
                content: 'Copy the orders URL',
                action: {
                  type: 'clipboard',
                  value: 'https://hooks.shop.example/orders/7f3a',
                  onSuccess: copied,
                },
              },
              {
                type: 'table',
                props: { 'aria-label': 'Webhooks' },
                dataSource: { table: 'webhooks' },
                columns: [
                  { field: 'name', label: 'Name' },
                  {
                    type: 'actions',
                    actions: [
                      {
                        label: 'Copy URL',
                        action: { type: 'clipboard', value: '$record.url', onSuccess: copied },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO webhooks (id, name, url) VALUES (1, 'Refunds', 'https://hooks.shop.example/refunds/c21d')"
      )
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await page.goto('/')
      const titled = page.locator('[data-slot="toast-title"]').filter({ hasText: 'Copied.' })

      // WHEN: the reader copies with the button
      await page.getByRole('button', { name: 'Copy the orders URL' }).click()

      // THEN: the toast shows its message, and its title before it
      await expect(page.getByText('The address is on your clipboard.').first()).toBeVisible()
      await expect(titled).toHaveCount(1)

      // WHEN: the reader copies a row's URL with its row action
      await page.reload()
      const refunds = page.getByRole('row').filter({ hasText: 'Refunds' })
      await refunds.getByRole('button', { name: /Copy URL/ }).click()

      // THEN: that toast shows its title too
      await expect(page.getByText('The address is on your clipboard.').first()).toBeVisible()
      await expect(titled).toHaveCount(1)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-DISPLAY-REGRESSION: toast display renders with correct variants',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, context, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'toast-demo',
            path: '/toast-demo',
            meta: { lang: 'en-US', title: 'Toast', description: 'Demo' },
            components: [
              {
                type: 'button',
                content: 'Save',
                props: { id: 'save-btn' },
                action: {
                  type: 'fetch',
                  url: '/api/tables/contacts/records',
                  method: 'POST',
                  body: { name: 'Test' },
                  onSuccess: {
                    type: 'toast',
                    variant: 'success',
                    message: 'Saved!',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await page.goto('/toast-demo')

      await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-001: toast renders on action', async () => {
        await page.getByRole('button', { name: 'Save' }).click()
        await expect(page.getByText('Saved!')).toBeVisible()
      })

      await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-002: variant styling applied', async () => {
        await expect(page.locator('[data-variant="success"]')).toBeVisible()
      })

      {
        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-DISPLAY-REGRESSION-2: a visitor clicks a button that only shows a toast', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              pages: [
                {
                  id: '1',
                  name: 'share',
                  path: '/share',
                  meta: { lang: 'en-US', title: 'Share', description: 'Share the workshop page' },
                  components: [
                    {
                      type: 'button',
                      content: 'Copy link',
                      action: { type: 'toast', message: 'Link copied to the clipboard' },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-009: a button whose action is a toast shows that toast when clicked', async () => {
          await page.goto('/share')
          await page.getByRole('button', { name: 'Copy link' }).click()
          await expect(
            page.getByRole('status').filter({ hasText: 'Link copied to the clipboard' })
          ).toBeVisible()
        })
      }

      {
        const success = page.locator('[data-sonner-toaster] [data-toast][data-variant="success"]')
        const failure = page.locator('[data-sonner-toaster] [data-toast][data-variant="error"]')

        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-DISPLAY-REGRESSION-3: a booking page whose design squares every toast and borders a failure', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              design: {
                components: {
                  toast: {
                    parts: { root: 'rounded-none' },
                    variants: { error: { root: 'border-4' } },
                  },
                },
              },
              pages: [
                {
                  id: '1',
                  name: 'booking',
                  path: '/booking',
                  meta: { lang: 'en-US', title: 'Booking', description: 'Book a workshop seat' },
                  components: [
                    {
                      type: 'button',
                      content: 'Confirm seat',
                      action: {
                        type: 'toast',
                        message: 'Seat booked for Thursday',
                        variant: 'success',
                      },
                    },
                    {
                      type: 'button',
                      content: 'Pay deposit',
                      action: {
                        type: 'toast',
                        message: 'The payment was declined',
                        variant: 'error',
                      },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await page.goto('/booking')
          await page.getByRole('button', { name: 'Confirm seat' }).click()
          await expect(success).toBeVisible()
          await page.getByRole('button', { name: 'Pay deposit' }).click()
          await expect(failure).toBeVisible()
        })

        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-017: an error toast is drawn in the error colours, never in those of a success toast', async () => {
          const errorRoles = await page.evaluate(() => {
            const probe = document.createElement('div')
            probe.style.backgroundColor = 'var(--color-error-bg)'
            probe.style.color = 'var(--color-error-fg)'
            document.body.append(probe)
            const style = getComputedStyle(probe)
            const roles = { background: style.backgroundColor, color: style.color }
            probe.remove()
            return roles
          })
          const colours = (toast: typeof failure) =>
            toast.evaluate((el) => {
              const style = getComputedStyle(el)
              return { background: style.backgroundColor, color: style.color }
            })
          const failureColours = await colours(failure)
          expect(failureColours).toEqual(errorRoles)
          expect((await colours(success)).background).not.toBe(failureColours.background)
        })

        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-018: design.components.toast reaches every toast, and a variant only its own', async () => {
          await expect(success).toHaveClass(/(^|\s)rounded-none(\s|$)/)
          await expect(failure).toHaveClass(/(^|\s)rounded-none(\s|$)/)
          await expect(success).toHaveCSS('border-top-left-radius', '0px')
          await expect(failure).toHaveCSS('border-top-left-radius', '0px')
          await expect(failure).toHaveClass(/(^|\s)border-4(\s|$)/)
          await expect(failure).toHaveCSS('border-top-width', '4px')
          await expect(success).not.toHaveClass(/(^|\s)border-4(\s|$)/)
          await expect(success).not.toHaveCSS('border-top-width', '4px')
        })
      }

      {
        const toasts = page.locator('[data-sonner-toaster] [data-toast][data-variant="error"]')
        const raiseBothFailures = async () => {
          await page.goto('/reservation')
          await page.getByRole('button', { name: 'Payer l’acompte' }).click()
          await page.getByRole('button', { name: 'Envoyer la demande' }).click()
          await expect(toasts).toHaveCount(2)
        }

        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-019: on a French page every toast close button is named « Fermer »', async () => {
          await startServerWithSchema(frenchBooking(), { freshDatabase: true })
          await raiseBothFailures()
          for (const toast of await toasts.all()) {
            await expect(toast.getByRole('button', { name: 'Fermer', exact: true })).toBeVisible()
          }
          await expect(page.getByRole('button', { name: 'Dismiss' })).toHaveCount(0)
        })

        await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-019b: an author renames it under sovrium.toast.dismiss', async () => {
          await startServerWithSchema(frenchBooking({ 'sovrium.toast.dismiss': 'Masquer' }), {
            freshDatabase: true,
          })
          await raiseBothFailures()
          for (const toast of await toasts.all()) {
            await expect(toast.getByRole('button', { name: 'Masquer', exact: true })).toBeVisible()
          }
          await expect(page.getByRole('button', { name: 'Fermer', exact: true })).toHaveCount(0)
        })
      }

      await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-020: a raised status toast draws its icon hidden from assistive technology, and the entry’s parts reach it', async () => {
        await startServerWithSchema(
          {
            name: 'address-book',
            design: {
              components: {
                toast: { parts: { icon: 'size-6', title: 'font-bold', description: 'text-xs' } },
              },
            },
            tables: [
              {
                id: 1,
                name: 'contacts',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  { id: 2, name: 'email', type: 'email', required: true },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
            pages: [
              {
                name: 'contact',
                path: '/contacts/:id',
                meta: { lang: 'en-US', title: 'Contact', description: 'One contact' },
                components: [
                  {
                    type: 'form',
                    props: { id: 'edit-contact-form' },
                    dataSource: { table: 'contacts', mode: 'single', param: 'id' },
                    action: {
                      type: 'crud',
                      operation: 'update',
                      table: 'contacts',
                      onSuccess: {
                        toast: {
                          title: 'Saved.',
                          message: 'Ada Lovelace is up to date.',
                          variant: 'success',
                        },
                      },
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery(
          "INSERT INTO contacts (name, email) VALUES ('Ada Byron', 'ada.byron@example.com')"
        )
        await page.goto('/contacts/1')
        await page.locator('[name="name"]').fill('Ada Lovelace')
        await page.locator('#edit-contact-form button[type="submit"]').click()
        const title = page.locator('[data-slot="toast-title"]').filter({ hasText: 'Saved.' })
        await expect(title).toBeVisible()
        const toast = page.locator('[data-toast]').filter({ has: title })
        const message = toast.locator('[data-slot="toast-description"]')
        await expect(message).toHaveText('Ada Lovelace is up to date.')
        const icon = toast.locator('[data-slot="toast-icon"]')
        await expect(icon).toBeVisible()
        await expect(icon).toHaveAttribute('aria-hidden', 'true')
        expect(
          await icon.evaluate(
            (element, other) =>
              other !== null &&
              (element.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
            await title.elementHandle()
          )
        ).toBe(true)
        await expect(icon).toHaveCSS('width', '24px')
        await expect(title).toHaveCSS('font-weight', '700')
        await expect(message).toHaveCSS('font-size', '12px')
      })

      await test.step('APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-021: an action’s toast shows its title on a button and on a table’s row action alike', async () => {
        const copied = {
          toast: { title: 'Copied.', message: 'The address is on your clipboard.' },
        }
        await startServerWithSchema(
          {
            name: 'shop-webhooks',
            tables: [
              {
                id: 1,
                name: 'webhooks',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'url', type: 'single-line-text' },
                ],
                permissions: { read: 'all' },
              },
            ],
            pages: [
              {
                name: 'webhooks',
                path: '/',
                meta: { lang: 'en-US', title: 'Webhooks', description: 'Every webhook endpoint' },
                components: [
                  {
                    type: 'button',
                    content: 'Copy the orders URL',
                    action: {
                      type: 'clipboard',
                      value: 'https://hooks.shop.example/orders/7f3a',
                      onSuccess: copied,
                    },
                  },
                  {
                    type: 'table',
                    props: { 'aria-label': 'Webhooks' },
                    dataSource: { table: 'webhooks' },
                    columns: [
                      { field: 'name', label: 'Name' },
                      {
                        type: 'actions',
                        actions: [
                          {
                            label: 'Copy URL',
                            action: { type: 'clipboard', value: '$record.url', onSuccess: copied },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery(
          "INSERT INTO webhooks (id, name, url) VALUES (1, 'Refunds', 'https://hooks.shop.example/refunds/c21d')"
        )
        await context.grantPermissions(['clipboard-read', 'clipboard-write'])
        await page.goto('/')
        const titled = page.locator('[data-slot="toast-title"]').filter({ hasText: 'Copied.' })
        await page.getByRole('button', { name: 'Copy the orders URL' }).click()
        await expect(page.getByText('The address is on your clipboard.').first()).toBeVisible()
        await expect(titled).toHaveCount(1)
        await page.reload()
        const refunds = page.getByRole('row').filter({ hasText: 'Refunds' })
        await refunds.getByRole('button', { name: /Copy URL/ }).click()
        await expect(page.getByText('The address is on your clipboard.').first()).toBeVisible()
        await expect(titled).toHaveCount(1)
      })
    }
  )

  test(
    'APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-009: a button whose action is a toast shows that toast when clicked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a share page whose "Copy link" button declares a pure toast
      // action — no fetch, no navigation, only a confirmation to show
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'share',
            path: '/share',
            meta: { lang: 'en-US', title: 'Share', description: 'Share the workshop page' },
            components: [
              {
                type: 'button',
                content: 'Copy link',
                props: { id: 'copy-link' },
                action: {
                  type: 'toast',
                  message: 'Link copied to the clipboard',
                  variant: 'success',
                },
              },
            ],
          },
        ],
      })
      await page.goto('/share')
      await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible()

      // THEN (before): no toast is standing
      await expect(page.getByText('Link copied to the clipboard')).toHaveCount(0)

      // WHEN: the visitor clicks the button
      await page.getByRole('button', { name: 'Copy link' }).click()

      // THEN: the declared toast appears, announced as a status
      await expect(
        page.getByRole('status').filter({ hasText: 'Link copied to the clipboard' })
      ).toBeVisible()
    }
  )
})
