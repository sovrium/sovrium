/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectAtRest, recordToasts } from '@/specs/fixtures/in-flight'
import type { AppEncoded } from '@/domain/models/app'
import type { BrowserContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the `clipboard` client action — copying a value to the reader's
 * clipboard from a button or a grid row action: an app's address, a webhook
 * URL, a key prefix, each an inline value with a small Copy control.
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/interactive-patterns.md
 *   → US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CLIPBOARD
 * Schema: src/domain/models/app/pages/components/action-client.ts → ClipboardActionSchema
 *   src/domain/models/app/pages/components/action.ts → ActionSchema (a button,
 *   a table's action column, a menu item, a record drawer's footer)
 *
 * The copy control of a `code` block, which copies that block's whole text, is not this action. The
 * sibling client actions `fill` and `seek` each live in a file of their own.
 *
 * WHAT IS OBSERVED. The clipboard itself, read back with
 * `navigator.clipboard.readText()` under a `clipboard-read` grant — a toast
 * saying "Copied" over an empty clipboard would read right and copy nothing.
 */

const ADMIN = { email: 'ops@shop.example', password: 'OpsPass123!', name: 'Ops Lead' }
const MEMBER = { email: 'dev@shop.example', password: 'DevPass123!', name: 'Dana Dev' }

/** A webhook endpoint's URL, and its signing secret only an admin may read. */
const WEBHOOK_ROWS = [
  `INSERT INTO webhooks (id, name, url, signing_secret) VALUES
    (1, 'Orders', 'https://hooks.shop.example/orders/7f3a', 'whsec_EXAMPLE_orders'),
    (2, 'Refunds', 'https://hooks.shop.example/refunds/c21d', 'whsec_EXAMPLE_refunds')`,
]

const COPIED = { toast: { message: 'Copied' } }
const NOT_COPIED = { toast: { message: 'Could not copy', variant: 'error' as const } }

/** One webhook's page, with its copy controls, and the list of every webhook. */
const webhooksApp: AppEncoded = {
  name: 'shop-webhooks',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'webhooks',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'url', type: 'url' },
        { id: 3, name: 'signing_secret', type: 'single-line-text' },
      ],
      permissions: {
        read: 'authenticated',
        fields: [{ field: 'signing_secret', read: ['admin'] }],
      },
    },
  ],
  pages: [
    {
      name: 'webhook',
      path: '/webhooks/:id',
      access: 'authenticated',
      meta: { lang: 'en-US', title: 'Webhook', description: 'One webhook endpoint' },
      dataSource: { table: 'webhooks', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.name' },
        { type: 'text', props: { 'data-testid': 'url' }, content: '$record.url' },
        {
          type: 'button',
          content: 'Copy URL',
          action: {
            type: 'clipboard',
            value: '$record.url',
            onSuccess: COPIED,
            onError: NOT_COPIED,
          },
        },
        {
          type: 'button',
          content: 'Copy secret',
          action: {
            type: 'clipboard',
            value: '$record.signing_secret',
            onSuccess: COPIED,
            onError: NOT_COPIED,
          },
        },
      ],
    },
    {
      name: 'webhooks',
      path: '/webhooks',
      access: 'authenticated',
      meta: { lang: 'en-US', title: 'Webhooks', description: 'Every webhook endpoint' },
      components: [
        {
          type: 'table',
          props: { 'aria-label': 'Webhooks' },
          dataSource: { table: 'webhooks', sort: [{ field: 'name', direction: 'asc' }] },
          columns: [
            { field: 'name', label: 'Name' },
            {
              type: 'actions',
              actions: [
                {
                  label: 'Copy URL',
                  action: { type: 'clipboard', value: '$record.url', onSuccess: COPIED },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
}

/** Grant the page the clipboard, and read what it holds. */
async function grantClipboard(context: BrowserContext): Promise<void> {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
}
const clipboardText = (page: Page): Promise<string> =>
  page.evaluate(() => navigator.clipboard.readText())

/** Put a known value on the clipboard, so a copy that writes nothing is seen. */
async function primeClipboard(page: Page): Promise<void> {
  await page.evaluate(() => navigator.clipboard.writeText('before the copy'))
  expect(await clipboardText(page)).toBe('before the copy')
}

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CLIPBOARD: Clipboard Action', () => {
  test(
    'APP-PAGES-INTERACTIVE-CLIPBOARD-001: a button whose action is a clipboard copy puts the record value on the clipboard and shows its success toast',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, context, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the Orders webhook's page, read by the ops lead
      await startServerWithSchema(webhooksApp)
      await executeQuery(WEBHOOK_ROWS)
      await createAuthenticatedAdmin(ADMIN)
      await grantClipboard(context)
      await page.goto('/webhooks/1')
      await expect(page.getByTestId('url')).toHaveText('https://hooks.shop.example/orders/7f3a')
      await primeClipboard(page)
      const toasts = await recordToasts(page)

      // WHEN: she presses "Copy URL"
      await page.getByRole('button', { name: 'Copy URL' }).click()

      // THEN: the clipboard holds the webhook's URL
      await expect.poll(() => clipboardText(page)).toBe('https://hooks.shop.example/orders/7f3a')

      // AND: the success toast says so
      await expect.poll(toasts).toContain('Copied')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-CLIPBOARD-002: a row action of an action column copies the value of the row it is drawn in',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, context, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the list of webhooks, each row with its own "Copy URL"
      await startServerWithSchema(webhooksApp)
      await executeQuery(WEBHOOK_ROWS)
      await createAuthenticatedAdmin(ADMIN)
      await grantClipboard(context)
      await page.goto('/webhooks')
      const refunds = page.getByRole('row').filter({ hasText: 'Refunds' })
      await expect(refunds).toHaveCount(1)
      await primeClipboard(page)

      // WHEN: she copies from the Refunds row
      await refunds.getByRole('button', { name: /Copy URL/ }).click()

      // THEN: the clipboard holds the Refunds URL, not the first row's
      await expect.poll(() => clipboardText(page)).toBe('https://hooks.shop.example/refunds/c21d')

      // WHEN: she copies from the Orders row
      await page
        .getByRole('row')
        .filter({ hasText: 'Orders' })
        .getByRole('button', { name: /Copy URL/ })
        .click()

      // THEN: the clipboard now holds the Orders URL
      await expect.poll(() => clipboardText(page)).toBe('https://hooks.shop.example/orders/7f3a')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-CLIPBOARD-003: a copy reading a field the reader may not read copies an empty value, and the field never reaches the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, context, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the Orders webhook's page, read by a developer who may read the
      // URL but not the signing secret
      await startServerWithSchema(webhooksApp)
      await executeQuery(WEBHOOK_ROWS)
      await createAuthenticatedMember(MEMBER)
      await grantClipboard(context)

      // WHEN: the page is read as the server sent it
      const html = await (await page.request.get('/webhooks/1')).text()

      // THEN (control): the page resolved the fields the developer may read
      expect(html).toContain('https://hooks.shop.example/orders/7f3a')

      // THEN: the secret is nowhere in the document — not in text, not in an
      // attribute the copy control carries
      expect(html).not.toContain('whsec_EXAMPLE_orders')

      // WHEN: the developer presses "Copy secret"
      await page.goto('/webhooks/1')
      await primeClipboard(page)
      await page.getByRole('button', { name: 'Copy secret' }).click()

      // THEN: what was copied is empty — never the secret
      await expect.poll(() => clipboardText(page)).not.toBe('before the copy')
      expect(await clipboardText(page)).toBe('')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-CLIPBOARD-004: a clipboard value reading $env is refused when the config is read, naming the reference',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a button that would copy the server's auth secret
      const leaking: AppEncoded = {
        name: 'shop-webhooks',
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'button',
                content: 'Copy secret',
                action: { type: 'clipboard', value: 'secret: $env.AUTH_SECRET' },
              },
            ],
          },
        ],
      }

      // WHEN: the app starts
      // THEN: it is refused, naming the reference
      await expect(startServerWithSchema(leaking)).rejects.toThrow(/\$env\.AUTH_SECRET/)

      // AND (control): the same button copying a literal starts
      await startServerWithSchema({
        ...leaking,
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'button',
                content: 'Copy command',
                action: { type: 'clipboard', value: 'sovrium deploy shop' },
              },
            ],
          },
        ],
      })
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-CLIPBOARD-005: when the browser refuses the write, onError runs and the button is idle again',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a browser whose clipboard refuses every write, as an insecure
      // context or a denied permission does
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: () =>
              Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError')),
            readText: () =>
              Promise.reject(new DOMException('Read permission denied.', 'NotAllowedError')),
          },
        })
      })
      await startServerWithSchema(webhooksApp)
      await executeQuery(WEBHOOK_ROWS)
      await createAuthenticatedAdmin(ADMIN)
      await page.goto('/webhooks/1')
      const copy = page.getByRole('button', { name: 'Copy URL' })
      await expect(copy).toBeVisible()
      const toasts = await recordToasts(page)

      // WHEN: she presses "Copy URL"
      await copy.click()

      // THEN: the error toast says the copy failed, and the success one never shows
      await expect.poll(toasts).toContain('Could not copy')
      expect(await toasts()).not.toContain('Copied')

      // AND: the button is back at rest — enabled, not busy, its own label
      await expectAtRest(copy, 'Copy URL')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  // One webhooks boot serves 001–003 and 005; 005 goes last because its
  // refusing clipboard stays installed on the page.
  test(
    'APP-PAGES-INTERACTIVE-CLIPBOARD-REGRESSION: an operator copies a webhook URL from its page and from the list, and never a secret',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      context,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      await test.step('APP-PAGES-INTERACTIVE-CLIPBOARD-004: an $env clipboard value is refused at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'shop-webhooks',
            pages: [
              {
                name: 'home',
                path: '/',
                components: [
                  {
                    type: 'button',
                    content: 'Copy secret',
                    action: { type: 'clipboard', value: 'secret: $env.AUTH_SECRET' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/\$env\.AUTH_SECRET/)
      })

      await startServerWithSchema(webhooksApp, { freshDatabase: true })
      await executeQuery(WEBHOOK_ROWS)
      await createAuthenticatedAdmin(ADMIN)
      await grantClipboard(context)

      await test.step('APP-PAGES-INTERACTIVE-CLIPBOARD-001: a button copies the record URL and toasts', async () => {
        await page.goto('/webhooks/1')
        await primeClipboard(page)
        const toasts = await recordToasts(page)
        await page.getByRole('button', { name: 'Copy URL' }).click()
        await expect.poll(() => clipboardText(page)).toBe('https://hooks.shop.example/orders/7f3a')
        await expect.poll(toasts).toContain('Copied')
      })

      await test.step('APP-PAGES-INTERACTIVE-CLIPBOARD-002: a row action copies its own row', async () => {
        await page.goto('/webhooks')
        await page
          .getByRole('row')
          .filter({ hasText: 'Refunds' })
          .getByRole('button', { name: /Copy URL/ })
          .click()
        await expect.poll(() => clipboardText(page)).toBe('https://hooks.shop.example/refunds/c21d')
      })

      await test.step('APP-PAGES-INTERACTIVE-CLIPBOARD-003: an unreadable field copies empty and never reaches the page', async () => {
        await createAuthenticatedMember(MEMBER)
        const html = await (await page.request.get('/webhooks/1')).text()
        expect(html).toContain('https://hooks.shop.example/orders/7f3a')
        expect(html).not.toContain('whsec_EXAMPLE_orders')
        await page.goto('/webhooks/1')
        await primeClipboard(page)
        await page.getByRole('button', { name: 'Copy secret' }).click()
        await expect.poll(() => clipboardText(page)).toBe('')
      })

      await test.step('APP-PAGES-INTERACTIVE-CLIPBOARD-005: a refused write runs onError and the button is idle again', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.addInitScript(() => {
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
              writeText: () =>
                Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError')),
            },
          })
        })
        await page.goto('/webhooks/1')
        const copy = page.getByRole('button', { name: 'Copy URL' })
        const toasts = await recordToasts(page)
        await copy.click()
        await expect.poll(toasts).toContain('Could not copy')
        await expectAtRest(copy, 'Copy URL')
      })
    }
  )
})
