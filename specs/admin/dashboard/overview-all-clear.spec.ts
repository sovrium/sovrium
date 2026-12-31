/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * E2E specs for the console Overview when nothing needs attention.
 *
 * Source story: docs/user-stories/as-business-admin/admin/dashboard/overview-all-clear.md
 *
 * The criteria share their ID family with `specs/admin/dashboard/overview.spec.ts`,
 * whose story is at the size one story may hold.
 */

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Overview Admin' }

/** An app with sign-in and nothing else: no run, no form, no file, no connection. */
const quietApp = {
  name: 'admin-dashboard-overview-all-clear-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

/** The same app holding one table. */
/**
 * A kind this app does not declare, named as a noun: « runs » the automation
 * kind, not the verb of the Instance card's « What this instance runs on »
 * (`overview.spec.ts`, `-049`).
 */
const UNDECLARED_KIND = /\b(runs(?! on)|connections|submissions|files)\b/i

const tableApp = {
  ...quietApp,
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

test.describe('US-ADMIN-DASHBOARD-OVERVIEW-ALL-CLEAR: an overview with nothing to report says so in one line', () => {
  test(
    'ADMIN-DASHBOARD-OVERVIEW-050: when nothing needs attention one line outside any card says so, the card gives way to it and returns with the first item, and the page names no kind the app does not declare',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an app with sign-in and nothing else
      await startServerWithSchema(quietApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console root
      await page.goto('/_admin')

      // THEN: one sentence says it, with no card around it
      const main = page.getByRole('main')
      await expect(main.getByText('Nothing needs attention right now.')).toBeVisible()
      await expect(main.getByTestId('welcome-attention')).toHaveCount(0)

      // AND: the subline says what the page is for
      await expect(main.getByText(/Start with what needs you\./)).toBeVisible()

      // AND: nothing promises runs, connections, submissions or files on an app
      // declaring none of them
      await expect(main).not.toContainText(UNDECLARED_KIND)
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-051: the empty headline-figures row is gone, and the Access card’s label is a link to Access like its neighbours',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an app holding one table, so Access has a page to open
      await startServerWithSchema(tableApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console root
      await page.goto('/_admin')
      const main = page.getByRole('main')

      // THEN: no empty grid holds a place for figures this app does not have
      await expect(main.getByTestId('welcome-headline-figures')).toHaveCount(0)

      // AND: Access opens from its label
      await expect(main.getByRole('link', { name: /^Access/ })).toHaveAttribute(
        'href',
        '/_admin/organisation'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-ALL-CLEAR-REGRESSION: an operator opens a quiet instance and reads one line, then finds Access from its card',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      await test.step('ADMIN-DASHBOARD-OVERVIEW-050: one line says nothing needs attention, and no undeclared kind is named', async () => {
        await startServerWithSchema(quietApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin')
        const main = page.getByRole('main')
        await expect(main.getByText('Nothing needs attention right now.')).toBeVisible()
        await expect(main.getByTestId('welcome-attention')).toHaveCount(0)
        await expect(main).not.toContainText(UNDECLARED_KIND)
      })

      await test.step('ADMIN-DASHBOARD-OVERVIEW-051: the Access card label links to Access', async () => {
        await startServerWithSchema(tableApp, { adminBootstrap: ADMIN, freshDatabase: true })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin')
        const main = page.getByRole('main')
        await expect(main.getByTestId('welcome-headline-figures')).toHaveCount(0)
        await expect(main.getByRole('link', { name: /^Access/ })).toHaveAttribute(
          'href',
          '/_admin/organisation'
        )
      })
    }
  )
})
