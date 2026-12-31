/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for App Shell Sidebar Layout
 *
 */

const buildSidebarLayout = (
  sidebarChildren: readonly unknown[],
  mainChildren: readonly unknown[]
) =>
  ({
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
                children: sidebarChildren,
              },
              {
                type: 'container',
                element: 'main',
                props: { className: 'flex-1 p-6' },
                children: mainChildren,
              },
            ],
          },
        ],
      },
    ],
  }) as const

test.describe('US-PAGES-LAYOUT-APP-SHELL-SIDEBAR: App Shell Sidebar Layout', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-APPSHELL-001: a page with sidebar + header + main renders a dashboard layout',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page configured with a sidebar and main content area
      await startServerWithSchema(
        buildSidebarLayout(
          [
            {
              type: 'navigation-menu',
              props: { className: 'flex-col' },
              navItems: [
                { label: 'Home', href: '/dashboard' },
                { label: 'Settings', href: '/settings' },
              ],
            },
          ],
          [{ type: 'text', element: 'h2', content: 'Dashboard' }]
        )
      )

      // WHEN: user navigates to the dashboard page
      await page.goto('/dashboard')

      // THEN: both the sidebar and main content area are visible
      const pageWrapper = page.getByTestId('page-dashboard')
      await expect(pageWrapper.getByRole('complementary')).toBeVisible()
      await expect(pageWrapper.locator('main.flex-1')).toBeVisible()
      // AND: the main heading is rendered
      await expect(pageWrapper.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-APPSHELL-002: sidebar renders as a fixed-width panel on the left',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a sidebar layout
      await startServerWithSchema(
        buildSidebarLayout(
          [
            {
              type: 'navigation-menu',
              props: { className: 'flex-col' },
              navItems: [
                { label: 'Home', href: '/dashboard' },
                { label: 'Reports', href: '/reports' },
              ],
            },
          ],
          [{ type: 'text', element: 'p', content: 'Main content area' }]
        )
      )

      // WHEN: user navigates to the dashboard
      await page.goto('/dashboard')

      // THEN: the sidebar is visible and has a constrained width
      const sidebar = page.getByRole('complementary')
      await expect(sidebar).toBeVisible()
      const sidebarBox = await sidebar.boundingBox()
      expect(sidebarBox).not.toBeNull()
      // AND: the sidebar has a reasonable fixed width (e.g., between 180px and 320px)
      expect(sidebarBox!.width).toBeGreaterThanOrEqual(180)
      expect(sidebarBox!.width).toBeLessThanOrEqual(320)
    }
  )

  test(
    'APP-PAGES-APPSHELL-003: main content fills remaining width beside the sidebar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with sidebar and main content
      await startServerWithSchema(
        buildSidebarLayout(
          [
            {
              type: 'navigation-menu',
              props: { className: 'flex-col' },
              navItems: [{ label: 'Home', href: '/dashboard' }],
            },
          ],
          [
            { type: 'text', element: 'h2', content: 'Welcome' },
            {
              type: 'text',
              element: 'p',
              content: 'This is the main content area of the dashboard.',
            },
          ]
        )
      )

      // WHEN: user navigates to the dashboard
      await page.goto('/dashboard')

      // THEN: the (inner) main content area is visible and wider than the sidebar
      const innerMain = page.locator('main.flex-1')
      await expect(innerMain).toBeVisible()
      const mainBox = await innerMain.boundingBox()
      const sidebarBox = await page.getByRole('complementary').boundingBox()
      expect(mainBox).not.toBeNull()
      expect(sidebarBox).not.toBeNull()
      expect(mainBox!.width).toBeGreaterThan(sidebarBox!.width)
    }
  )

  test(
    'APP-PAGES-APPSHELL-004: navigation items inside sidebar render as a vertical menu',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a sidebar containing navigation items
      await startServerWithSchema(
        buildSidebarLayout(
          [
            {
              type: 'navigation-menu',
              props: { className: 'flex-col' },
              navItems: [
                { label: 'Home', href: '/dashboard' },
                { label: 'Projects', href: '/projects' },
                { label: 'Settings', href: '/settings' },
              ],
            },
          ],
          [{ type: 'text', element: 'h2', content: 'Dashboard' }]
        )
      )

      // WHEN: user navigates to the dashboard
      await page.goto('/dashboard')

      // THEN: all navigation links are visible inside the sidebar
      const sidebar = page.getByRole('complementary')
      await expect(sidebar.getByRole('link', { name: 'Home' })).toBeVisible()
      await expect(sidebar.getByRole('link', { name: 'Projects' })).toBeVisible()
      await expect(sidebar.getByRole('link', { name: 'Settings' })).toBeVisible()

      // AND: the links are stacked vertically (each subsequent link has a greater Y position)
      const homeBox = await sidebar.getByRole('link', { name: 'Home' }).boundingBox()
      const projectsBox = await sidebar.getByRole('link', { name: 'Projects' }).boundingBox()
      const settingsBox = await sidebar.getByRole('link', { name: 'Settings' }).boundingBox()
      expect(homeBox).not.toBeNull()
      expect(projectsBox).not.toBeNull()
      expect(settingsBox).not.toBeNull()
      expect(projectsBox!.y).toBeGreaterThan(homeBox!.y)
      expect(settingsBox!.y).toBeGreaterThan(projectsBox!.y)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-APPSHELL-REGRESSION: user can view a complete app shell layout with sidebar navigation',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a full app shell layout
      await startServerWithSchema(
        buildSidebarLayout(
          [
            {
              type: 'navigation-menu',
              props: { className: 'flex-col' },
              navItems: [
                { label: 'Home', href: '/dashboard' },
                { label: 'Projects', href: '/projects' },
                { label: 'Settings', href: '/settings' },
              ],
            },
          ],
          [
            { type: 'text', element: 'h2', content: 'Dashboard' },
            { type: 'text', element: 'p', content: 'Welcome to the dashboard.' },
          ]
        )
      )
      await page.goto('/dashboard')

      const pageWrapper = page.getByTestId('page-dashboard')
      const innerMain = page.locator('main.flex-1')

      await test.step('APP-PAGES-APPSHELL-001: sidebar and main content are both visible', async () => {
        await expect(pageWrapper.getByRole('complementary')).toBeVisible()
        await expect(innerMain).toBeVisible()
        await expect(pageWrapper.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
      })

      await test.step('APP-PAGES-APPSHELL-002: sidebar has a fixed width', async () => {
        const sidebarBox = await pageWrapper.getByRole('complementary').boundingBox()
        expect(sidebarBox).not.toBeNull()
        expect(sidebarBox!.width).toBeGreaterThanOrEqual(180)
        expect(sidebarBox!.width).toBeLessThanOrEqual(320)
      })

      await test.step('APP-PAGES-APPSHELL-003: main content is wider than sidebar', async () => {
        const mainBox = await innerMain.boundingBox()
        const sidebarBox = await pageWrapper.getByRole('complementary').boundingBox()
        expect(mainBox!.width).toBeGreaterThan(sidebarBox!.width)
      })

      await test.step('APP-PAGES-APPSHELL-004: navigation items are stacked vertically', async () => {
        const sidebar = pageWrapper.getByRole('complementary')
        await expect(sidebar.getByRole('link', { name: 'Home' })).toBeVisible()
        await expect(sidebar.getByRole('link', { name: 'Projects' })).toBeVisible()
        await expect(sidebar.getByRole('link', { name: 'Settings' })).toBeVisible()
        const homeBox = await sidebar.getByRole('link', { name: 'Home' }).boundingBox()
        const settingsBox = await sidebar.getByRole('link', { name: 'Settings' }).boundingBox()
        expect(settingsBox!.y).toBeGreaterThan(homeBox!.y)
      })
    }
  )
})
