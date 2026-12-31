/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Sidebar Navigation Items
 *
 * Source: docs/user-stories/as-developer/pages/layout/app-shell-pattern.md
 * User Story: US-PAGES-LAYOUT-APP-SHELL-PATTERN-002
 */

test.describe('US-PAGES-LAYOUT-APP-SHELL-PATTERN-002: Sidebar Navigation Items', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-LAYOUT-APP-SHELL-PATTERN-004: navigation items inside sidebar render as a vertical menu with labels and icons',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a sidebar (aside) containing a navigation-menu with nav items
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'app',
            path: '/app',
            components: [
              {
                type: 'container',
                element: 'aside',
                props: { className: 'flex flex-col w-60 bg-slate-800 text-slate-200' },
                children: [
                  {
                    type: 'navigation-menu',
                    props: { 'aria-label': 'App navigation', className: 'flex-col' },
                    navItems: [
                      { label: 'Overview', href: '/app', icon: 'home' },
                      { label: 'Reports', href: '/app/reports', icon: 'bar-chart-2' },
                      { label: 'Team', href: '/app/team', icon: 'users' },
                      { label: 'Billing', href: '/app/billing', icon: 'credit-card' },
                    ],
                  },
                ],
              },
              {
                type: 'container',
                element: 'main',
                children: [{ type: 'text', element: 'h2', content: 'Overview' }],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the app page
      await page.goto('/app')

      // THEN: all navigation links are visible inside the sidebar (aside == role="complementary")
      const sidebar = page.getByRole('complementary')
      await expect(sidebar.getByRole('link', { name: 'Overview' })).toBeVisible()
      await expect(sidebar.getByRole('link', { name: 'Reports' })).toBeVisible()
      await expect(sidebar.getByRole('link', { name: 'Team' })).toBeVisible()
      await expect(sidebar.getByRole('link', { name: 'Billing' })).toBeVisible()

      // AND: hrefs are wired correctly
      await expect(sidebar.getByRole('link', { name: 'Overview' })).toHaveAttribute('href', '/app')
      await expect(sidebar.getByRole('link', { name: 'Reports' })).toHaveAttribute(
        'href',
        '/app/reports'
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-LAYOUT-APP-SHELL-PATTERN-NAV-REGRESSION: sidebar navigation items render correctly',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'app',
            path: '/app',
            components: [
              {
                type: 'container',
                element: 'aside',
                props: { className: 'flex flex-col w-60' },
                children: [
                  {
                    type: 'navigation-menu',
                    props: { 'aria-label': 'App navigation' },
                    navItems: [
                      { label: 'Overview', href: '/app', icon: 'home' },
                      { label: 'Reports', href: '/app/reports', icon: 'bar-chart-2' },
                      { label: 'Team', href: '/app/team', icon: 'users' },
                    ],
                  },
                ],
              },
              {
                type: 'container',
                element: 'main',
                children: [{ type: 'text', element: 'h2', content: 'Overview' }],
              },
            ],
          },
        ],
      })
      await page.goto('/app')

      await test.step('APP-PAGES-LAYOUT-APP-SHELL-PATTERN-004: vertical nav with labels', async () => {
        const sidebar = page.getByRole('complementary')
        await expect(sidebar.getByRole('link', { name: 'Overview' })).toBeVisible()
        await expect(sidebar.getByRole('link', { name: 'Reports' })).toBeVisible()
        await expect(sidebar.getByRole('link', { name: 'Team' })).toBeVisible()
        await expect(sidebar.getByRole('link', { name: 'Overview' })).toHaveAttribute(
          'href',
          '/app'
        )
      })
    }
  )
})
