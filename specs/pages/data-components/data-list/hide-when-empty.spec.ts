/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a list that draws nothing when it is empty:
 * `listDisplay.hideWhenEmpty`.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-list/hide-when-empty.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-LIST-HIDE-WHEN-EMPTY
 *
 * A notice that should appear only when a record matches is written as a list
 * filtered on that condition. The account page below warns the reader that
 * their accounting tool is not linked yet: the warning is a list over the
 * `integrations` table, filtered on the Pennylane row whose status is
 * `not-linked`. While no such row exists the page must show no warning, no
 * empty message and no empty box.
 *
 * Both specs judge the empty state against a positive control on the same
 * page — a list over the same table WITHOUT the key, which still draws its
 * empty message — so "nothing is drawn" is read once the page has finished
 * drawing, not before.
 */

const NOT_LINKED_LABEL = 'Your account is not linked to Pennylane yet.'

/** Rows of the Pennylane integration that is still waiting to be linked. */
const pennylaneNotLinked = [
  { field: 'provider', operator: 'eq', value: 'pennylane' },
  { field: 'status', operator: 'eq', value: 'not-linked' },
] as const

const accountApp = {
  name: 'account-notices',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'integrations',
      fields: [
        { name: 'provider', type: 'single-line-text' as const },
        { name: 'status', type: 'single-line-text' as const },
        { name: 'label', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'account',
      path: '/account',
      meta: { lang: 'en-US', title: 'Account', description: 'Your account and its integrations' },
      components: [
        { type: 'text' as const, content: 'Your account' },
        {
          // The notice drawn in the browser: an itemTemplate list fetches its rows.
          type: 'container' as const,
          props: { 'data-testid': 'notices' },
          children: [
            {
              type: 'list' as const,
              props: { id: 'pennylane-notice' },
              dataSource: { table: 'integrations', filter: pennylaneNotLinked },
              listDisplay: {
                hideWhenEmpty: true,
                emptyMessage: 'Nothing to report',
                itemTemplate: { title: '$record.label' },
              },
            },
          ],
        },
        {
          // The same notice drawn by the server: a list with a per-row template.
          type: 'list' as const,
          props: { id: 'pennylane-banner' },
          dataSource: { table: 'integrations', filter: pennylaneNotLinked },
          listDisplay: { hideWhenEmpty: true, emptyMessage: '' },
          children: [{ type: 'text' as const, content: '$record.label' }],
        },
        {
          // The positive control: the same binding without the key keeps its empty state.
          type: 'list' as const,
          props: { id: 'pending-links' },
          dataSource: { table: 'integrations', filter: pennylaneNotLinked },
          listDisplay: {
            emptyMessage: 'Every tool is linked',
            itemTemplate: { title: '$record.label' },
          },
        },
      ],
    },
  ],
} as const

const INSERT_NOT_LINKED = `INSERT INTO integrations (provider, status, label) VALUES ('pennylane', 'not-linked', '${NOT_LINKED_LABEL}')`

/** A linked Qonto integration: a row of the table that the notice's filter must not match. */
const INSERT_LINKED_QONTO =
  "INSERT INTO integrations (provider, status, label) VALUES ('qonto', 'linked', 'Qonto is linked.')"

test.describe('US-PAGES-DATA-COMPONENTS-DATA-LIST-HIDE-WHEN-EMPTY: a list that draws nothing when empty', () => {
  test(
    'APP-LIST-HIDE-WHEN-EMPTY-001: a list whose rows the browser fetches draws nothing when no record matches, and draws the record once one does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an account page whose Pennylane notice hides when empty, and a
      // table holding only a linked Qonto integration
      await startServerWithSchema(accountApp)
      await createAuthenticatedAdmin({ email: 'claire@example.com', password: 'AccountPass123!' })
      await executeQuery(INSERT_LINKED_QONTO)

      // WHEN: the reader opens the account page
      await page.goto('/account')

      // THEN: the list without the key has fetched and drawn its empty message
      await expect(page.locator('#pending-links').getByText('Every tool is linked')).toBeVisible()

      // AND: the notice draws nothing — no row, no empty message, no loading
      // rows, no visible box
      const notice = page.locator('#pennylane-notice')
      await expect(notice).toBeHidden()
      await expect(page.getByText('Nothing to report')).toHaveCount(0)
      await expect(notice.getByRole('status')).toHaveCount(0)
      await expect(notice.getByRole('listitem')).toHaveCount(0)

      // WHEN: the Pennylane integration turns out not to be linked, and the
      // reader comes back to the page
      await executeQuery(INSERT_NOT_LINKED)
      await page.reload()

      // THEN: the notice draws the record, as any list does
      await expect(notice.getByRole('listitem')).toHaveText([NOT_LINKED_LABEL])
      await expect(page.getByText('Nothing to report')).toHaveCount(0)
    }
  )

  test(
    'APP-LIST-HIDE-WHEN-EMPTY-002: a list the server draws puts nothing in the page when no record matches, not even an empty box, and draws the record once one does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the same account page, whose server-drawn banner hides when empty and declares an
      // empty message of ''
      await startServerWithSchema(accountApp)
      await createAuthenticatedAdmin({ email: 'claire@example.com', password: 'AccountPass123!' })
      await executeQuery(INSERT_LINKED_QONTO)

      // WHEN: the reader opens the account page
      const html = await (await page.request.get('/account')).text()
      await page.goto('/account')
      await expect(page.locator('#pending-links').getByText('Every tool is linked')).toBeVisible()

      // THEN: the served page holds no element for the banner at all
      expect(html).toContain('Your account')
      expect(html).not.toContain('id="pennylane-banner"')

      // AND: the drawn page shows none either
      await expect(page.locator('#pennylane-banner')).toHaveCount(0)

      // WHEN: a Pennylane integration waits to be linked, and the reader comes back
      await executeQuery(INSERT_NOT_LINKED)
      await page.reload()

      // THEN: the banner is drawn with the record's label
      await expect(page.locator('#pennylane-banner')).toContainText(NOT_LINKED_LABEL)
      expect(await (await page.request.get('/account')).text()).toContain('id="pennylane-banner"')
    }
  )

  test(
    'APP-LIST-HIDE-WHEN-EMPTY-REGRESSION: an account page shows its Pennylane notice only while the integration waits to be linked',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      await startServerWithSchema(accountApp)
      await createAuthenticatedAdmin({ email: 'claire@example.com', password: 'AccountPass123!' })
      await executeQuery(INSERT_LINKED_QONTO)
      const notice = page.locator('#pennylane-notice')
      const banner = page.locator('#pennylane-banner')

      await test.step('APP-LIST-HIDE-WHEN-EMPTY-001 + APP-LIST-HIDE-WHEN-EMPTY-002: with no matching record, neither list draws anything', async () => {
        const html = await (await page.request.get('/account')).text()
        expect(html).not.toContain('id="pennylane-banner"')
        await page.goto('/account')
        await expect(page.locator('#pending-links').getByText('Every tool is linked')).toBeVisible()
        await expect(notice).toBeHidden()
        await expect(page.getByText('Nothing to report')).toHaveCount(0)
        await expect(banner).toHaveCount(0)
      })

      await test.step('APP-LIST-HIDE-WHEN-EMPTY-001 + APP-LIST-HIDE-WHEN-EMPTY-002: once a record matches, both draw it', async () => {
        await executeQuery(INSERT_NOT_LINKED)
        await page.reload()
        await expect(notice.getByRole('listitem')).toHaveText([NOT_LINKED_LABEL])
        await expect(banner).toContainText(NOT_LINKED_LABEL)
      })
    }
  )
})
