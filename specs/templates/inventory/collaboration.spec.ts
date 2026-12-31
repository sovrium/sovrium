/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  LENA,
  SAM,
  apiAs,
  dataGrid,
  openedDrawer,
  recordBy,
  signIn,
  useSeededTemplate,
} from './copperleaf'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the inventory template: collaboration (area COL)
 *
 * Source: docs/user-stories/template-apps/inventory/stories.md (US-TEMPLATE-INVENTORY-008)
 * Rows: docs/user-stories/template-apps/inventory/stories.md, COL-01 to COL-05
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 *
 * The app boots with mail pointed at the shared mail catcher.
 */

const mailpit = new MailpitHelper()

/** The user id of a seeded account, read from the admin API. */
async function userId(page: Page, url: string, email: string): Promise<string> {
  const body = (await (await page.request.get(`${url}/api/admin/users`)).json()) as {
    users: readonly { id: string; email: string }[]
  }
  return body.users.find((u) => u.email === email)?.id ?? ''
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-INVENTORY-077 — COL-04 */
async function expectProductHistory(page: Page, url: string): Promise<void> {
  // Sam raises the reorder level of the Sencha from 25 to 30
  const sencha = await recordBy(page.request, url, 'products', ['sku', 'TEA-SEN-100'])
  await page.request.patch(`${url}/api/tables/products/records/${sencha.id}`, {
    data: { fields: { reorder_level: 30 } },
  })
  try {
    // The product's Activity tab lists the change
    await page.goto(`${url}/products?record=${sencha.id}`)
    const drawer = openedDrawer(page)
    await drawer.getByRole('tab', { name: 'Activity' }).click()
    await expect(drawer.getByRole('tabpanel')).toContainText('Reorder level')
    await expect(drawer.getByRole('tabpanel')).toContainText('30')

    // And the record's history keeps the value before and after
    const response = await page.request.get(
      `${url}/api/tables/products/records/${sencha.id}/history`
    )
    const body = (await response.json()) as {
      history: readonly {
        action: string
        changes: { before: { reorder_level: number }; after: { reorder_level: number } }
      }[]
    }
    const update = body.history.find((h) => h.action === 'update')
    expect(update?.changes.before.reorder_level).toBe(25)
    expect(update?.changes.after.reorder_level).toBe(30)
  } finally {
    await page.request.patch(`${url}/api/tables/products/records/${sencha.id}`, {
      data: { fields: { reorder_level: 25 } },
    })
  }
}

/** APP-TEMPLATE-INVENTORY-078 — COL-01 */
async function expectChangesAppearLive(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/products`)
  const row = dataGrid(page).locator('tbody tr').filter({ hasText: 'TEA-ERL-250' })
  // Lena changes a reorder level while Sam keeps the grid open
  const lena = await apiAs(url, LENA)
  const product = await recordBy(lena, url, 'products', ['sku', 'TEA-ERL-250'])
  try {
    await lena.patch(`/api/tables/products/records/${product.id}`, {
      data: { fields: { reorder_level: 36 } },
    })
    // The new value shows without a reload, and the page says who else is here
    await expect(row.locator('td[data-field="reorder_level"]')).toContainText('36')
    await expect(page.locator('[data-testid="presence-indicator"]')).toBeVisible()
  } finally {
    await lena.patch(`/api/tables/products/records/${product.id}`, {
      data: { fields: { reorder_level: product.fields['reorder_level'] } },
    })
    await lena.dispose()
  }
}

/** APP-TEMPLATE-INVENTORY-079 — COL-02 */
async function expectCommentMentionsLena(page: Page, url: string): Promise<void> {
  const product = await recordBy(page.request, url, 'products', ['sku', 'HRB-PEP-100'])
  const lenaId = await userId(page, url, LENA)
  const posted = await page.request.post(
    `${url}/api/tables/products/records/${product.id}/comments`,
    { data: { content: `@[${lenaId}] can you count the peppermint in Bristol?` } }
  )
  expect(posted.status()).toBe(201)
  const { comment } = (await posted.json()) as {
    comment: { mentions?: readonly { name: string }[] }
  }
  expect(comment.mentions?.map((m) => m.name)).toContain('Lena Marsh')

  // The product's sheet shows the conversation in its Comments tab
  await page.goto(`${url}/products?record=${product.id}`)
  const drawer = openedDrawer(page)
  await drawer.getByRole('tab', { name: 'Comments' }).click()
  await expect(drawer.getByRole('tabpanel')).toContainText('count the peppermint in Bristol')
}

/** APP-TEMPLATE-INVENTORY-080 — COL-03 */
async function expectMentionNotifiesLena(page: Page, url: string, lenaPage: Page): Promise<void> {
  const product = await recordBy(page.request, url, 'products', ['sku', 'TEA-ASM-250'])
  const lenaId = await userId(page, url, LENA)
  const postedAt = Date.now() - 1000
  await page.request.post(`${url}/api/tables/products/records/${product.id}/comments`, {
    data: { content: `@[${lenaId}] the Hillside delivery lands on Friday.` },
  })
  // The mention also reaches Lena's mailbox, from the tea company, naming the product
  const mail = await mailpit.waitForAnyEmail(
    (e) =>
      e.To[0]?.Address === LENA &&
      new Date(e.Created).getTime() >= postedAt &&
      e.Subject === `Sam Whitlow mentioned you on ${String(product.fields.name)}`
  )
  expect(mail.From.Name).toBe('Copperleaf Tea Co.')
  // Lena finds it in her notifications, and the bell in the sidebar counts it
  await signIn(lenaPage, url, LENA)
  await expect
    .poll(async () => {
      const body = (await (await lenaPage.request.get(`${url}/api/notifications`)).json()) as {
        unreadCount?: number
      }
      return body.unreadCount ?? 0
    })
    .toBeGreaterThan(0)
  await lenaPage.goto(`${url}/`)
  await expect(lenaPage.locator('[data-component-type="notification-bell"]')).toBeVisible()
}

/** APP-TEMPLATE-INVENTORY-081 — COL-05 */
async function expectInvitationInTheCompanyWords(page: Page, url: string): Promise<void> {
  const address = mailpit.email('clerk')
  const invited = await page.request.post(`${url}/api/auth/admin/invite-user`, {
    data: { email: address, name: 'Priya Nair', role: 'member' },
  })
  expect(invited.status()).toBeLessThan(300)
  // The invitation is the tea company's own email, signed with the inviting admin's name
  const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === address)
  expect(mail.Subject).toBe('Sam Whitlow invites you to Copperleaf Tea Co.')
}

test.describe('US-TEMPLATE-INVENTORY-008: Collaboration', () => {
  const app = useSeededTemplate(() =>
    mailpit.getSmtpEnv('stock@copperleaf.example', { fromName: 'Copperleaf Tea Co.' })
  )

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-INVENTORY-077: COL-04 · a product keeps the history of its changes, shown in the Activity tab of its sheet',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam and the Sencha
      // WHEN: he raises its reorder level and opens its Activity tab
      // THEN: the change is listed, and the history keeps 25 before and 30 after
      await expectProductHistory(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-078: COL-01 · the template makes the products grid follow changes live and shows who else has the page open',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the products grid is live and shows presence
      // WHEN: Lena changes the Earl Grey's reorder level while Sam has the grid open
      // THEN: Sam sees 36 without a reload, and who else is here
      await expectChangesAppearLive(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-079: COL-02 · the template turns on comments on products, so the team discusses a product and mentions a colleague in it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where products allow comments
      // WHEN: Sam mentions Lena on the peppermint
      // THEN: the comment names Lena and shows in the Comments tab
      await expectCommentMentionsLena(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-080: COL-03 · the template notifies a person mentioned in a comment, in a bell in the sidebar and by email',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, with comments that notify in the app and by email
      // WHEN: Sam mentions Lena on the Assam tea
      // THEN: Lena receives the email, has an unread notification and a bell
      const context = await browser.newContext()
      try {
        await expectMentionNotifiesLena(page, app.url(), await context.newPage())
      } finally {
        await context.close()
      }
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-081: COL-05 · the template writes its own invitation email, sent when the admin invites a colleague',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares its invitation email
      // WHEN: Sam invites Priya
      // THEN: she receives the company's own invitation
      await expectInvitationInTheCompanyWords(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-COL-REGRESSION: the history the template keeps of each record',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-INVENTORY-077: a product history', async () => {
        await expectProductHistory(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-078: changes appear live', async () => {
        await expectChangesAppearLive(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-079: a comment mentions Lena', async () => {
        await expectCommentMentionsLena(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-080: the mention notifies Lena', async () => {
        const context = await browser.newContext()
        try {
          await expectMentionNotifiesLena(page, url, await context.newPage())
        } finally {
          await context.close()
        }
      })

      await test.step('APP-TEMPLATE-INVENTORY-081: the invitation in the company words', async () => {
        await expectInvitationInTheCompanyWords(page, url)
      })
    }
  )
})
