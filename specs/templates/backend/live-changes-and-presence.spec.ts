/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { PRIYA, SAM, keyClientAs, sessionAs, useSeededTemplate } from './wrenfield'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the backend template: live changes and presence (area COL)
 *
 * Source: docs/user-stories/template-apps/backend/stories.md (US-TEMPLATE-BACKEND-007)
 * Rows: docs/user-stories/template-apps/backend/stories.md, COL-01 to COL-03
 *
 * Each criterion asserts what the template does today, and the regression
 * folds every one of them.
 */

/** Open the notes change feed in the page, signed in as `email`, and collect what it streams. */
async function openFeed(
  page: Page,
  url: string,
  email: string
): Promise<{ readonly text: () => Promise<string>; readonly close: () => Promise<void> }> {
  const { cookies } = await (await sessionAs(url, email)).storageState()
  await page.context().addCookies(cookies)
  await page.goto(`${url}/`)
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const store = window as unknown as { feed: string[]; source: EventSource }
        store.feed = []
        store.source = new EventSource('/api/tables/notes/subscribe')
        store.source.addEventListener('open', () => resolve())
        store.source.addEventListener('error', () => reject(new Error('the feed refused')))
        store.source.addEventListener('change', (event) => store.feed.push(event.data))
        store.source.addEventListener('message', (event) => store.feed.push(event.data))
      })
  )
  return {
    text: () => page.evaluate(() => (window as unknown as { feed: string[] }).feed.join('\n')),
    close: () => page.evaluate(() => (window as unknown as { source: EventSource }).source.close()),
  }
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-BACKEND-035 — COL-01 */
async function expectChangesStreamedByRule(page: Page, url: string): Promise<void> {
  const feed = await openFeed(page, url, SAM)
  const [sam, priya] = [await keyClientAs(url, SAM), await keyClientAs(url, PRIYA)]
  const ids: [typeof priya, string | number][] = []
  try {
    // Priya writes a note of her own, then Sam one of his
    const hers = await priya.post('/api/tables/notes/records', {
      data: { fields: { title: 'Priya keeps this one to herself' } },
    })
    ids.push([priya, ((await hers.json()) as { id: string | number }).id])
    const his = await sam.post('/api/tables/notes/records', {
      data: { fields: { title: 'Sam sees this arrive live' } },
    })
    ids.push([sam, ((await his.json()) as { id: string | number }).id])
    // Sam's arrives on his feed; Priya's, written first, never does
    await expect.poll(() => feed.text(), { timeout: 15_000 }).toContain('Sam sees this arrive live')
    expect(await feed.text()).not.toContain('Priya keeps this one to herself')
  } finally {
    await feed.close()
    for (const [client, id] of ids) await client.delete(`/api/tables/notes/records/${id}`)
    await sam.dispose()
    await priya.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-036 — COL-03 */
async function expectWhoIsOnline(page: Page, url: string): Promise<void> {
  // Priya has the Notes page open in a browser of her own
  const priya = await page.context().browser()?.newContext()
  if (priya === undefined) throw new Error('no browser to open a second context')
  try {
    const priyaPage = await priya.newPage()
    const { cookies } = await (await sessionAs(url, PRIYA)).storageState()
    await priya.addCookies(cookies)
    await priyaPage.goto(`${url}/notes`)
    // Sam opens the same page and sees her among the people reading it
    const own = await (await sessionAs(url, SAM)).storageState()
    await page.context().addCookies(own.cookies)
    await page.goto(`${url}/notes`)
    const indicator = page.locator('[data-island="presence-indicator"][data-island-ready]')
    await expect(indicator).toBeVisible()
    await expect(indicator).toContainText('Priya Nair')
    // When she leaves, she is no longer listed
    await priyaPage.close()
    await expect(indicator).not.toContainText('Priya Nair', { timeout: 20_000 })
  } finally {
    await priya.close()
  }
}

test.describe('US-TEMPLATE-BACKEND-007: Live changes and presence', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-BACKEND-035: COL-01 · a member subscribed to the notes receives the inserts their rule lets them read, and no other',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam subscribed to the notes change feed
      // WHEN: Priya writes a note of her own, then Sam one of his
      // THEN: his arrives on the feed, hers never does
      await expectChangesStreamedByRule(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-036: COL-03 · the Notes page shows each member who else has it open, and drops a person who leaves',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the /notes page declaring presence, Priya reading it in her own browser
      // WHEN: Sam opens it, then Priya closes hers
      // THEN: Sam sees Priya Nair among the readers, then no longer
      await expectWhoIsOnline(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-COL-REGRESSION: live changes as the template wires them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-BACKEND-035: changes streamed by rule', async () => {
        await expectChangesStreamedByRule(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-036: who else is reading', async () => {
        await expectWhoIsOnline(page, app.url())
      })
    }
  )
})
