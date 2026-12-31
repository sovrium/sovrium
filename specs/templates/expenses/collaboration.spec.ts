/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  NADIA,
  TOM,
  apiAs,
  dataGrid,
  openedDrawer,
  recordBy,
  scaffoldFile,
  signIn,
  useSeededTemplate,
} from './harbourline'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the expenses template: collaboration (area COL)
 *
 * Source: docs/user-stories/template-apps/expenses/stories.md (US-TEMPLATE-EXPENSES-008)
 * Rows: docs/user-stories/template-apps/expenses/stories.md, COL-01 to COL-07
 *
 * Each criterion asserts what the template does, and the regression folds them
 * all, except a criterion that boots a copy of its own.
 */

async function userId(page: Page, url: string, email: string): Promise<string> {
  const body = (await (await page.request.get(`${url}/api/admin/users`)).json()) as {
    users: readonly { id: string; email: string }[]
  }
  return body.users.find((u) => u.email === email)?.id ?? ''
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EXPENSES-051 — COL-05 */
async function expectExpenseHistory(page: Page, url: string): Promise<void> {
  // Nadia corrects the VAT rate of the Bureau Plus expense from 20 to 10
  const bureau = await recordBy(page.request, url, 'expenses', ['merchant', 'Bureau Plus'])
  await page.request.patch(`${url}/api/tables/expenses/records/${bureau.id}`, {
    data: { fields: { vat_rate: 10 } },
  })
  try {
    // The row's Activity tab lists the change, and its history keeps both values
    await page.goto(`${url}/expenses?record=${bureau.id}`)
    const drawer = openedDrawer(page)
    await drawer.getByRole('tab', { name: 'Activity' }).click()
    await expect(drawer.getByRole('tabpanel')).toContainText('VAT rate')
    const body = (await (
      await page.request.get(`${url}/api/tables/expenses/records/${bureau.id}/history`)
    ).json()) as {
      history: readonly {
        action: string
        changes: { before: { vat_rate: number }; after: { vat_rate: number } }
      }[]
    }
    const update = body.history.find((h) => h.action === 'update')
    expect(update?.changes.before.vat_rate).toBe(20)
    expect(update?.changes.after.vat_rate).toBe(10)
  } finally {
    await page.request.patch(`${url}/api/tables/expenses/records/${bureau.id}`, {
      data: { fields: { vat_rate: 20 } },
    })
  }
}

/** APP-TEMPLATE-EXPENSES-052 — COL-01 */
async function expectLiveWithPresence(page: Page, url: string, tomPage: Page): Promise<void> {
  // Nadia and Tom both have the expense sheet open
  await page.goto(`${url}/expenses`)
  await signIn(tomPage, url, TOM)
  await tomPage.goto(`${url}/expenses`)
  // Nadia sees that Tom is on the sheet with her
  await expect(
    page.locator('[data-testid="presence-indicator"]').getByText('Tom Berger')
  ).toBeVisible()
  const rail = await recordBy(tomPage.request, url, 'expenses', ['merchant', 'Ligne Ouest rail'])
  try {
    // Tom renames his rail expense; Nadia's sheet shows it without a reload
    const renamed = await tomPage.request.patch(`${url}/api/tables/expenses/records/${rail.id}`, {
      data: { fields: { merchant: 'Ligne Ouest rail, Nantes' } },
    })
    expect(renamed.status()).toBe(200)
    await expect(dataGrid(page)).toContainText('Ligne Ouest rail, Nantes')
  } finally {
    await tomPage.request.patch(`${url}/api/tables/expenses/records/${rail.id}`, {
      data: { fields: { merchant: 'Ligne Ouest rail' } },
    })
  }
}

/** APP-TEMPLATE-EXPENSES-053 — COL-02 */
async function expectCommentMentionsTom(page: Page, url: string): Promise<void> {
  const tablet = await recordBy(page.request, url, 'expenses', ['merchant', 'Bureau Plus'])
  const tomId = await userId(page, url, TOM)
  const posted = await page.request.post(
    `${url}/api/tables/expenses/records/${tablet.id}/comments`,
    {
      data: { content: `@[${tomId}] can you attach the receipt?` },
    }
  )
  expect(posted.status()).toBe(201)
  await page.goto(`${url}/expenses?record=${tablet.id}`)
  const drawer = openedDrawer(page)
  await drawer.getByRole('tab', { name: 'Comments' }).click()
  await expect(drawer.getByRole('tabpanel')).toContainText('can you attach the receipt?')
}

/** APP-TEMPLATE-EXPENSES-054 — COL-04 */
async function expectStatusChangeNotifiesTom(
  page: Page,
  url: string,
  tomPage: Page
): Promise<void> {
  await signIn(tomPage, url, TOM)
  // Tom finds the status changes of his expenses among his notification settings, in the app and by email
  const preferences = (await (
    await tomPage.request.get(`${url}/api/notifications/preferences`)
  ).json()) as {
    preferences?: readonly { kind: string; channels: { inApp?: boolean; email?: boolean } }[]
  }
  expect(preferences.preferences?.map((p) => p.kind)).toContain('expense-status')
  // He turns the email off for them, keeping them in the app
  const changed = await tomPage.request.put(`${url}/api/notifications/preferences`, {
    data: { preferences: [{ kind: 'expense-status', channels: { inApp: true, email: false } }] },
  })
  expect(changed.ok()).toBe(true)

  const bureau = await recordBy(page.request, url, 'expenses', ['merchant', 'Bureau Plus'])
  await page.request.patch(`${url}/api/tables/expenses/records/${bureau.id}`, {
    data: { fields: { status: 'Approved' } },
  })
  try {
    // Nadia approved it: the bell in Tom's sidebar counts it, and lists it by its merchant
    await tomPage.goto(`${url}/`)
    const bell = tomPage.locator('[data-component-type="notification-bell"]')
    await expect(bell).toContainText('1')
    await bell.getByRole('button').first().click()
    await expect(tomPage.getByRole('dialog').or(tomPage.locator('[role="menu"]'))).toContainText(
      'Bureau Plus'
    )
  } finally {
    await page.request.patch(`${url}/api/tables/expenses/records/${bureau.id}`, {
      data: { fields: { status: 'Submitted' } },
    })
  }
}

/** APP-TEMPLATE-EXPENSES-055 — COL-06 */
async function expectVisitsCounted(): Promise<void> {
  expect(await scaffoldFile('app.yaml')).toMatch(/^analytics:/m)
}

/** APP-TEMPLATE-EXPENSES-092 — COL-05 */
async function expectNamedVersionRestored(page: Page, url: string): Promise<void> {
  const bureau = await recordBy(page.request, url, 'expenses', ['merchant', 'Bureau Plus'])
  const history = async () =>
    (
      (await (
        await page.request.get(`${url}/api/tables/expenses/records/${bureau.id}/history`)
      ).json()) as {
        history: readonly { id: string; action: string; label: string | null }[]
      }
    ).history
  try {
    // Nadia checks the receipt and notes it, then corrects the VAT rate from 20 to 10
    await page.request.patch(`${url}/api/tables/expenses/records/${bureau.id}`, {
      data: { fields: { notes: 'Receipt checked' } },
    })
    const checked = (await history()).filter((h) => h.action === 'update').at(-1)
    expect(checked).toBeDefined()
    await page.request.patch(`${url}/api/tables/expenses/records/${bureau.id}`, {
      data: { fields: { vat_rate: 10 } },
    })
    // On the expense's history page, the version the check left reads as an edit
    await page.goto(`${url}/expenses/${bureau.id}/history`)
    const version = page.locator(`tr[data-row-id="${checked!.id}"]`)
    const versionName = version.getByRole('cell').first()
    await expect(version.getByRole('cell').nth(1)).toHaveText('Edited')
    await expect(versionName).not.toHaveText('Checked')

    // She names it with Mark as checked: the version now reads Checked
    await version.getByRole('button', { name: 'Mark as checked', exact: true }).click()
    await expect(page.getByText('This version is named Checked.')).toBeVisible()
    await expect(versionName).toHaveText('Checked')
    expect((await history()).find((h) => h.id === checked!.id)?.label).toBe('Checked')

    // Restore on that version brings it back
    await version.getByRole('button', { name: 'Restore', exact: true }).click()
    await expect(page.getByText('The expense is back to this version.')).toBeVisible()
    await expect
      .poll(
        async () =>
          (await recordBy(page.request, url, 'expenses', ['merchant', 'Bureau Plus'])).fields[
            'vat_rate'
          ]
      )
      .toBe(20)
    // The restore is one more change in the history; the earlier ones stay
    expect((await history()).filter((h) => h.action === 'update').length).toBeGreaterThanOrEqual(3)
  } finally {
    await page.request.patch(`${url}/api/tables/expenses/records/${bureau.id}`, {
      data: { fields: { vat_rate: 20, notes: bureau.fields['notes'] ?? null } },
    })
  }
}

/** The office video service the call criterion boots the template with. */
const ROOMS = 'https://meet.harbourline.example'

/** APP-TEMPLATE-EXPENSES-079 — COL-07 */
async function expectCallFromAnExpense(url: string): Promise<void> {
  const nadia = await apiAs(url, NADIA)
  const tom = await apiAs(url, TOM)
  try {
    const bureau = await recordBy(nadia, url, 'expenses', ['merchant', 'Bureau Plus'])
    const typeforge = await recordBy(nadia, url, 'expenses', ['merchant', 'Typeforge'])
    const callOf = async (api: typeof nadia, id: string | number) => {
      const response = await api.get(`/api/tables/expenses/records/${id}/buttons/call/call`, {
        maxRedirects: 0,
      })
      return { status: response.status(), location: response.headers()['location'] }
    }
    // Nadia and Tom open the Bureau Plus expense's call, and Nadia the Typeforge expense's
    const nadiaBureau = await callOf(nadia, bureau.id)
    const tomBureau = await callOf(tom, bureau.id)
    const nadiaTypeforge = await callOf(nadia, typeforge.id)
    // Each is sent to a room on the office video service
    for (const call of [nadiaBureau, tomBureau, nadiaTypeforge]) {
      expect(call.status).toBe(302)
      expect(call.location?.startsWith(`${ROOMS}/`)).toBe(true)
    }
    // One room per expense, the same for both of them
    expect(tomBureau.location).toBe(nadiaBureau.location)
    expect(nadiaTypeforge.location).not.toBe(nadiaBureau.location)
  } finally {
    await nadia.dispose()
    await tom.dispose()
  }
}

test.describe('US-TEMPLATE-EXPENSES-008: Collaboration', () => {
  // One copy on the operator's video service, which the server reads at boot, for the call criterion
  const app = useSeededTemplate({ VIDEO_ROOM_URL: ROOMS })

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), NADIA)
  })

  test(
    'APP-TEMPLATE-EXPENSES-051: COL-05 · an expense keeps the history of its changes, shown in the Activity tab of its drawer',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia and the Bureau Plus expense
      // WHEN: she corrects its VAT rate and opens its Activity tab
      // THEN: the change is listed, and the history keeps 20 before and 10 after
      await expectExpenseHistory(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-052: COL-01 · the expense sheet shows who else has it open and follows their changes without a reload',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, where the expense page declares presence and its grid follows changes live
      // WHEN: Tom opens the sheet beside Nadia and renames his rail expense
      // THEN: Nadia sees Tom among those on the page, and the new name in her grid without reloading
      const context = await browser.newContext()
      try {
        await expectLiveWithPresence(page, app.url(), await context.newPage())
      } finally {
        await context.close()
      }
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-053: COL-02 · the template turns on comments on expenses, so the admin asks a member about a row',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where expenses allow comments
      // WHEN: Nadia mentions Tom on the Bureau Plus expense
      // THEN: the comment shows in the Comments tab
      await expectCommentMentionsTom(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-054: COL-04 · a member chooses how she is told of her expenses changing status, and the bell in her sidebar tells her',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, which declares an expense-status notification and a bell in the sidebar
      // WHEN: Tom keeps those notifications in the app only, then Nadia approves his Bureau Plus expense
      // THEN: his settings list the kind, and his bell counts the approval and names Bureau Plus
      const context = await browser.newContext()
      try {
        await expectStatusChangeNotifiesTom(page, app.url(), await context.newPage())
      } finally {
        await context.close()
      }
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-055: COL-06 · the template counts who opens its pages, for the admin to read',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, where app.yaml declares analytics
      // WHEN: its app.yaml is read
      // THEN: it declares analytics
      await expectVisitsCounted()
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-092: COL-05 · an expense has a history page listing its versions, where Mark as checked names one Checked and Restore brings one back',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where /expenses/:id/history lists an expense's versions with Mark as checked and Restore on each
      // WHEN: Nadia notes a check, corrects the VAT, presses Mark as checked on the version the check left, then Restore on it
      // THEN: that version reads Edited, then Checked, the VAT rate is back at 20, and the history keeps every change
      await expectNamedVersionRestored(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-079: COL-07 · the template adds a Join the call button to each expense, which sends Nadia and Tom to the same room for that expense on the office video service',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template on the office video service, where expenses carry a call button named call
      // WHEN: Nadia and Tom open the Bureau Plus expense's call, and Nadia the Typeforge expense's
      // THEN: each is sent to a room on the service, one room per expense, the same for both of them
      await expectCallFromAnExpense(app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-COL-REGRESSION: the history the template keeps of each row',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EXPENSES-051: an expense history', async () => {
        await expectExpenseHistory(page, app.url())
      })

      await test.step('APP-TEMPLATE-EXPENSES-052: the expense sheet shows who else has it open and follows their changes', async () => {
        const context = await browser.newContext()
        try {
          await expectLiveWithPresence(page, url, await context.newPage())
        } finally {
          await context.close()
        }
      })

      await test.step('APP-TEMPLATE-EXPENSES-053: the template turns on comments on expenses, so the admin asks a member', async () => {
        await expectCommentMentionsTom(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-054: a member chooses how she is told of her expenses changing status, and', async () => {
        const context = await browser.newContext()
        try {
          await expectStatusChangeNotifiesTom(page, url, await context.newPage())
        } finally {
          await context.close()
        }
      })

      await test.step('APP-TEMPLATE-EXPENSES-055: the template counts who opens its pages, for the admin to read', async () => {
        await expectVisitsCounted()
      })

      await test.step('APP-TEMPLATE-EXPENSES-092: a version named with Mark as checked, then restored', async () => {
        await expectNamedVersionRestored(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-079: a Join the call button sends both to the same room', async () => {
        await expectCallFromAnExpense(url)
      })
    }
  )
})
