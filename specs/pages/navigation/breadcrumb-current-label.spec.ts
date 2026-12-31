/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for naming the current crumb of a derived breadcrumb
 *
 * User Story: US-PAGES-NAVIGATION-BREADCRUMB-CURRENT-LABEL
 * Source: src/domain/models/app/pages/components/component-types/navigation/breadcrumb.ts → currentLabel
 *
 * A record page at `/orders/:id`: a derived trail would end in the id. With
 * `currentLabel: $record.reference` it ends in the order's reference, marked
 * as the current page. The second spec places the same breadcrumb inside a
 * container placed by reference — the way every library block reaches a
 * page — where record-bound values must resolve exactly as they do inline.
 */

const breadcrumb = {
  type: 'breadcrumb',
  derive: 'path' as const,
  labels: { orders: 'Orders' },
  currentLabel: '$record.reference',
}

const ordersApp = (components: readonly Record<string, unknown>[]) => ({
  name: 'order-desk',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
  ],
  components: [{ name: 'record-header', type: 'container', children: [breadcrumb] }],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'All orders' },
      components: [{ type: 'text', element: 'h1', content: 'Orders' }],
    },
    {
      name: 'order',
      path: '/orders/:id',
      meta: { lang: 'en-GB', title: 'Order', description: 'One order' },
      dataSource: { table: 'orders', mode: 'single' as const, param: 'id' },
      components,
    },
  ],
})

test.describe('US-PAGES-NAVIGATION-BREADCRUMB-CURRENT-LABEL: Current crumb label', () => {
  test(
    'APP-PAGES-BREADCRUMB-CURRENT-LABEL-001: should end a derived trail with the record’s own name, marked as the current page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: order 100, ORD-0412, on its record page
      await startServerWithSchema(ordersApp([breadcrumb]))
      await executeQuery("INSERT INTO orders (id, reference) VALUES (100, 'ORD-0412')")

      // WHEN: the page loads
      await page.goto('/orders/100')

      // THEN: the trail reads Orders / ORD-0412, the last crumb current and unlinked
      const trail = page.getByRole('navigation', { name: 'Breadcrumb' })
      await expect(trail.getByRole('link', { name: 'Orders' })).toHaveAttribute('href', '/orders')
      await expect(trail.getByText('ORD-0412')).toHaveAttribute('aria-current', 'page')
      await expect(trail).not.toContainText('100')
    }
  )

  test(
    'APP-PAGES-BREADCRUMB-CURRENT-LABEL-002: should name the record the same way when the breadcrumb is placed by reference inside a block',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the breadcrumb inside a referenced header block
      await startServerWithSchema(ordersApp([{ component: 'record-header' }]))
      await executeQuery("INSERT INTO orders (id, reference) VALUES (100, 'ORD-0412')")

      // WHEN: the page loads
      await page.goto('/orders/100')

      // THEN: the trail is drawn and ends in the reference, not empty and not the id
      const trail = page.getByRole('navigation', { name: 'Breadcrumb' })
      await expect(trail.getByText('ORD-0412')).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'APP-PAGES-BREADCRUMB-CURRENT-LABEL-003: should end an enumerated trail with currentLabel as the current crumb, without derive',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: order 100, ORD-0412, whose trail is enumerated (no derive) and
      // names the current crumb with currentLabel
      await startServerWithSchema(
        ordersApp([
          {
            type: 'breadcrumb',
            breadcrumbItems: [{ label: 'Orders', href: '/orders' }],
            currentLabel: '$record.reference',
          },
        ])
      )
      await executeQuery("INSERT INTO orders (id, reference) VALUES (100, 'ORD-0412')")

      // WHEN: the page loads
      await page.goto('/orders/100')

      // THEN: Orders is not the last crumb, so it is drawn as a link
      const trail = page.getByRole('navigation', { name: 'Breadcrumb' })
      await expect(trail.getByRole('link', { name: 'Orders' })).toHaveAttribute('href', '/orders')

      // AND: the trail ends in the reference, current and unlinked
      await expect(trail.getByText('ORD-0412')).toHaveAttribute('aria-current', 'page')
      await expect(trail.getByRole('link', { name: 'ORD-0412' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-BREADCRUMB-CURRENT-LABEL-REGRESSION: a reader on a record page sees where she is, inline or in a block',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      await test.step('APP-PAGES-BREADCRUMB-CURRENT-LABEL-001: inline trail names the record', async () => {
        await startServerWithSchema(ordersApp([breadcrumb]))
        await executeQuery("INSERT INTO orders (id, reference) VALUES (100, 'ORD-0412')")
        await page.goto('/orders/100')
        await expect(
          page.getByRole('navigation', { name: 'Breadcrumb' }).getByText('ORD-0412')
        ).toBeVisible()
      })

      await test.step('APP-PAGES-BREADCRUMB-CURRENT-LABEL-002: the block trail names it too', async () => {
        // A second boot inside one test keeps the database: ORD-0412 is still there.
        await startServerWithSchema(ordersApp([{ component: 'record-header' }]))
        await page.goto('/orders/100')
        await expect(
          page.getByRole('navigation', { name: 'Breadcrumb' }).getByText('ORD-0412')
        ).toBeVisible()
      })

      await test.step('APP-PAGES-BREADCRUMB-CURRENT-LABEL-003: an enumerated trail ends in currentLabel', async () => {
        await startServerWithSchema(
          ordersApp([
            {
              type: 'breadcrumb',
              breadcrumbItems: [{ label: 'Orders', href: '/orders' }],
              currentLabel: '$record.reference',
            },
          ])
        )
        await page.goto('/orders/100')
        const trail = page.getByRole('navigation', { name: 'Breadcrumb' })
        await expect(trail.getByRole('link', { name: 'Orders' })).toHaveAttribute('href', '/orders')
        await expect(trail.getByText('ORD-0412')).toHaveAttribute('aria-current', 'page')
      })
    }
  )
})
