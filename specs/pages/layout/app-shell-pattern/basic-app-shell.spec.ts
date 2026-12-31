/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Basic App Shell Pattern
 *
 * Source: docs/user-stories/as-developer/pages/layout/app-shell-pattern.md
 * User Story: US-PAGES-LAYOUT-APP-SHELL-PATTERN-001
 */

test.describe('US-PAGES-LAYOUT-APP-SHELL-PATTERN-001: Basic App Shell', () => {
  const appShellSchema = {
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'dashboard',
        path: '/dashboard',
        components: [
          {
            type: 'container',
            props: { className: 'flex min-h-screen' },
            children: [
              {
                type: 'container',
                element: 'aside',
                props: { className: 'flex flex-col w-64 bg-gray-900 text-white' },
                children: [
                  {
                    type: 'text',
                    element: 'h2',
                    props: { className: 'px-4 py-6 text-lg font-bold' },
                    content: 'Sovrium',
                  },
                  {
                    type: 'navigation-menu',
                    props: { 'aria-label': 'Main navigation', className: 'flex-col' },
                    navItems: [
                      { label: 'Dashboard', href: '/dashboard', icon: 'layout-dashboard' },
                      { label: 'Contacts', href: '/contacts', icon: 'users' },
                      { label: 'Settings', href: '/settings', icon: 'settings' },
                    ],
                  },
                ],
              },
              {
                type: 'container',
                props: { className: 'flex-1 flex flex-col' },
                children: [
                  {
                    type: 'container',
                    element: 'header',
                    props: { className: 'h-16 border-b flex items-center px-6' },
                    children: [
                      {
                        type: 'text',
                        element: 'h2',
                        props: { className: 'text-xl font-semibold' },
                        content: 'Dashboard',
                      },
                    ],
                  },
                  {
                    type: 'container',
                    element: 'main',
                    props: { className: 'flex-1 p-6' },
                    children: [
                      {
                        type: 'text',
                        element: 'p',
                        content:
                          'Welcome to your dashboard. Select a section from the sidebar to get started.',
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-LAYOUT-APP-SHELL-PATTERN-001: a page with sidebar, header, and main components renders a dashboard-style layout',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page configured with sidebar, header, and main
      await startServerWithSchema(appShellSchema)

      // WHEN: user navigates to the dashboard
      await page.goto('/dashboard')

      // THEN: the sidebar (aside == complementary), header, and inner main render
      const pageWrapper = page.getByTestId('page-dashboard')
      await expect(pageWrapper.getByRole('complementary')).toBeVisible()
      await expect(pageWrapper.locator('header')).toBeVisible()
      // The inner <main> declared in the schema has class flex-1 p-6
      await expect(pageWrapper.locator('main.flex-1')).toBeVisible()

      // AND: the heading is rendered in the header
      await expect(pageWrapper.getByRole('heading', { name: 'Dashboard' })).toBeVisible()

      // AND: the welcome text is in the main area
      await expect(pageWrapper.getByText('Welcome to your dashboard')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-LAYOUT-APP-SHELL-PATTERN-002: the sidebar renders as a fixed-width panel on the left side',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a sidebar layout
      await startServerWithSchema(appShellSchema)

      // WHEN: user navigates to the dashboard
      await page.goto('/dashboard')

      // THEN: the sidebar has a constrained width
      const sidebar = page.getByRole('complementary')
      await expect(sidebar).toBeVisible()
      const sidebarBox = await sidebar.boundingBox()
      expect(sidebarBox).not.toBeNull()
      expect(sidebarBox!.width).toBeGreaterThanOrEqual(180)
      expect(sidebarBox!.width).toBeLessThanOrEqual(320)

      // AND: the sidebar is positioned on the left (x near 0)
      expect(sidebarBox!.x).toBeLessThan(50)
    }
  )

  test(
    'APP-PAGES-LAYOUT-APP-SHELL-PATTERN-003: the main content area fills remaining width beside the sidebar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with sidebar and main content
      await startServerWithSchema(appShellSchema)

      // WHEN: user navigates to the dashboard
      await page.goto('/dashboard')

      // THEN: the (inner) main content area is wider than the sidebar
      const innerMain = page.locator('main.flex-1')
      const mainBox = await innerMain.boundingBox()
      const sidebarBox = await page.getByRole('complementary').boundingBox()
      expect(mainBox).not.toBeNull()
      expect(sidebarBox).not.toBeNull()
      expect(mainBox!.width).toBeGreaterThan(sidebarBox!.width)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-LAYOUT-APP-SHELL-PATTERN-BASIC-REGRESSION: basic app shell layout renders correctly',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(appShellSchema)
      await page.goto('/dashboard')

      const pageWrapper = page.getByTestId('page-dashboard')
      const innerMain = page.locator('main.flex-1')

      await test.step('APP-PAGES-LAYOUT-APP-SHELL-PATTERN-001: all layout sections visible', async () => {
        await expect(pageWrapper.getByRole('complementary')).toBeVisible()
        await expect(innerMain).toBeVisible()
        await expect(pageWrapper.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
      })

      await test.step('APP-PAGES-LAYOUT-APP-SHELL-PATTERN-002: sidebar has fixed width', async () => {
        const sidebarBox = await pageWrapper.getByRole('complementary').boundingBox()
        expect(sidebarBox!.width).toBeGreaterThanOrEqual(180)
        expect(sidebarBox!.width).toBeLessThanOrEqual(320)
      })

      await test.step('APP-PAGES-LAYOUT-APP-SHELL-PATTERN-003: main fills remaining width', async () => {
        const mainBox = await innerMain.boundingBox()
        const sidebarBox = await pageWrapper.getByRole('complementary').boundingBox()
        expect(mainBox!.width).toBeGreaterThan(sidebarBox!.width)
      })
    }
  )
})
