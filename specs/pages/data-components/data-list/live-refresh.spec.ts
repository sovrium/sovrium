/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a list's live refresh: a `list` that draws its rows with
 * `listDisplay.itemTemplate` (the list island) follows its table for a
 * signed-in reader, over the page's one connection, with no key.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-list/live-refresh.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-LIST-LIVE-REFRESH
 *
 * No key asks for this, and a table is never polled on a timer.
 *
 * The platform primitive — the change frames and their read rules — is owned by `specs/records-api/real-time-subscriptions/`; this file tests the
 * list's CONSUMPTION of it, as `data-table/live-refresh-and-realtime.spec.ts`
 * does for the grid.
 *
 * "Without a reload" is checked, not assumed: a marker is set on `window`
 * before the change, and a reload would erase it.
 */

const inboxApp = () =>
  ({
    name: 'list-live-refresh',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        name: 'conversations',
        permissions: {
          read: 'authenticated' as const,
          create: 'authenticated' as const,
          update: 'authenticated' as const,
        },
        fields: [
          { name: 'contact', type: 'single-line-text' as const },
          { name: 'last_message', type: 'single-line-text' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'inbox',
        path: '/inbox',
        meta: { lang: 'en-US', title: 'Inbox', description: 'Conversations' },
        components: [
          {
            type: 'list' as const,
            props: { 'data-testid': 'inbox' },
            dataSource: { table: 'conversations' },
            listDisplay: {
              itemTemplate: { title: '$record.contact', subtitle: '$record.last_message' },
            },
          },
        ],
      },
    ],
  }) as const

const SEED = [
  `INSERT INTO conversations (contact, last_message) VALUES
    ('Amélie Durand', 'Thanks, Thursday works for me'),
    ('Bruno Caron', 'Can you send the deck again?')`,
]

/** Opens the inbox signed in, waits for its two seeded rows, and marks the document. */
const openInbox = async (page: Page) => {
  await page.goto('/inbox')
  await waitForIslandReady(page, '[data-island="list"]')
  const inbox = page.getByTestId('inbox')
  await expect(inbox.getByRole('listitem')).toHaveCount(2)
  await page.evaluate(() => {
    ;(window as unknown as { __sameDocument?: boolean }).__sameDocument = true
  })
  return inbox
}

const isSameDocument = (page: Page) =>
  page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true)

test.describe('US-PAGES-DATA-COMPONENTS-DATA-LIST-LIVE-REFRESH: Live refresh', () => {
  test(
    'APP-LIST-LIVE-REFRESH-001: a list follows its table for a signed-in reader and shows a conversation created elsewhere without a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an inbox list over two conversations, read by a
      // signed-in member
      await startServerWithSchema(inboxApp())
      await executeQuery(SEED)
      await createAuthenticatedMember({ email: 'lea@inbox.example' })

      // AND: the page's connection, which carries the changes to `conversations` is awaited before writing
      const inbox = await openInbox(page)
      await expect(page.locator('html[data-page-connection="connected"]')).toHaveCount(1)

      // WHEN: a new conversation is created through the records API — the way an
      // automation, a form or another tab writes
      const created = await page.request.post('/api/tables/conversations/records', {
        data: { contact: 'Chloé Martin', last_message: 'Is the pilot still on?' },
      })
      expect(created.ok(), `create failed: ${created.status()}`).toBe(true)

      // THEN: the list shows it, in the same document
      await expect(inbox.getByRole('listitem').filter({ hasText: 'Chloé Martin' })).toBeVisible({
        timeout: 10_000,
      })
      await expect(inbox.getByRole('listitem')).toHaveCount(3)
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
    }
  )

  test(
    'APP-LIST-LIVE-REFRESH-REGRESSION: an inbox list follows new conversations live',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      await test.step('APP-LIST-LIVE-REFRESH-001: a list shows a conversation created elsewhere without a reload', async () => {
        await startServerWithSchema(inboxApp())
        await executeQuery(SEED)
        await createAuthenticatedMember({ email: 'lea@inbox.example' })
        const inbox = await openInbox(page)
        await expect(page.locator('html[data-page-connection="connected"]')).toHaveCount(1)
        const created = await page.request.post('/api/tables/conversations/records', {
          data: { contact: 'Chloé Martin', last_message: 'Is the pilot still on?' },
        })
        expect(created.ok()).toBe(true)
        await expect(inbox.getByRole('listitem').filter({ hasText: 'Chloé Martin' })).toBeVisible({
          timeout: 10_000,
        })
        expect(await isSameDocument(page)).toBe(true)
      })
    }
  )
})
