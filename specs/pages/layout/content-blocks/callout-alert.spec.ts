/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for callout alert
 *
 * `props.dismissible` is handled by `specialized-renderers.tsx`, which renders the close button;
 * the button rides the page's event-delegated click-toggle script.
 */

test.describe('US-PAGES-LAYOUT-CONTENT-BLOCKS-003: callout alert', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-CONTENT-010: type: alert renders a styled callout block with role=alert',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an alert component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'alert',
                props: { variant: 'info' },
                children: [
                  {
                    type: 'text',
                    element: 'p',
                    content:
                      'Sovrium validates your config on every startup, catching errors before production.',
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: the alert block is visible with role=alert and its content
      const alert = page.getByRole('alert')
      await expect(alert).toBeVisible()
      await expect(alert).toContainText(
        'Sovrium validates your config on every startup, catching errors before production.'
      )
    }
  )

  test(
    'APP-PAGES-CONTENT-011: variants info, warning, destructive, success each render with variant attribute',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with all four alert variants (note: schema uses 'destructive' not 'error')
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'alert',
                props: { variant: 'info', 'data-testid': 'alert-info' },
                children: [{ type: 'text', element: 'p', content: 'Info message' }],
              },
              {
                type: 'alert',
                props: { variant: 'warning', 'data-testid': 'alert-warning' },
                children: [{ type: 'text', element: 'p', content: 'Warning message' }],
              },
              {
                type: 'alert',
                props: { variant: 'destructive', 'data-testid': 'alert-error' },
                children: [{ type: 'text', element: 'p', content: 'Error message' }],
              },
              {
                type: 'alert',
                props: { variant: 'success', 'data-testid': 'alert-success' },
                children: [{ type: 'text', element: 'p', content: 'Success message' }],
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: all four alerts render with the variant prop and content
      await expect(page.getByText('Info message')).toBeVisible()
      await expect(page.getByText('Warning message')).toBeVisible()
      await expect(page.getByText('Error message')).toBeVisible()
      await expect(page.getByText('Success message')).toBeVisible()

      // AND: each carries the variant attribute on its container (variant=>theme-color
      // styling applies when a theme is configured; spec validates the variant routing).
      await expect(page.getByTestId('alert-info')).toHaveAttribute('variant', 'info')
      await expect(page.getByTestId('alert-warning')).toHaveAttribute('variant', 'warning')
      await expect(page.getByTestId('alert-error')).toHaveAttribute('variant', 'destructive')
      await expect(page.getByTestId('alert-success')).toHaveAttribute('variant', 'success')
    }
  )

  test(
    'APP-PAGES-CONTENT-012: alert variant carries role=alert (assistive-tech surfaces the message)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an alert variant
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'alert',
                props: { variant: 'warning' },
                children: [
                  {
                    type: 'text',
                    element: 'p',
                    content: 'Breaking changes require a migration.',
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: the alert renders with role=alert (a11y contract)
      await expect(page.getByText('Breaking changes require a migration.')).toBeVisible()
      await expect(page.getByRole('alert')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CONTENT-013: props.dismissible: true renders a close button that hides the alert',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a dismissible alert and a non-dismissible alert
      // alongside it (to assert the dismiss action targets only the right one).
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'alert',
                props: {
                  variant: 'success',
                  dismissible: true,
                  'data-testid': 'alert-dismissible',
                },
                children: [
                  {
                    type: 'text',
                    element: 'p',
                    content: 'Your application deployed successfully to production.',
                  },
                ],
              },
              {
                type: 'alert',
                props: { variant: 'info', 'data-testid': 'alert-static' },
                children: [
                  {
                    type: 'text',
                    element: 'p',
                    content: 'This static alert stays visible.',
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: both alerts are initially visible — and the dismissible one
      // carries an accessible close button labelled "Dismiss" (or "Close").
      const dismissibleAlert = page.getByTestId('alert-dismissible')
      const staticAlert = page.getByTestId('alert-static')
      await expect(dismissibleAlert).toBeVisible()
      await expect(staticAlert).toBeVisible()

      const closeButton = dismissibleAlert.getByRole('button', { name: /dismiss|close/i })
      await expect(closeButton).toBeVisible()

      // WHEN: the user clicks the close button
      await closeButton.click()

      // THEN: the dismissible alert is hidden — and the sibling static alert
      // is still visible (dismiss did not nuke unrelated alerts).
      await expect(dismissibleAlert).toBeHidden()
      await expect(staticAlert).toBeVisible()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-CONTENT-CALLOUT-REGRESSION: user can view styled alert blocks on pages',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with multiple alert types, the success one dismissible
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'alert',
                props: { variant: 'info', 'data-testid': 'alert-info' },
                children: [{ type: 'text', element: 'p', content: 'Informational note.' }],
              },
              {
                type: 'alert',
                props: { variant: 'warning', 'data-testid': 'alert-warning' },
                children: [{ type: 'text', element: 'p', content: 'Caution advised.' }],
              },
              {
                type: 'alert',
                props: { variant: 'success', dismissible: true, 'data-testid': 'alert-success' },
                children: [{ type: 'text', element: 'p', content: 'Deploy succeeded.' }],
              },
            ],
          },
        ],
      })

      await page.goto('/docs')

      await test.step('APP-PAGES-CONTENT-010: alert renders styled callout with role=alert', async () => {
        await expect(page.getByText('Informational note.')).toBeVisible()
        await expect(page.getByRole('alert').first()).toBeVisible()
      })

      await test.step('APP-PAGES-CONTENT-011: variants carry distinct variant attributes', async () => {
        await expect(page.getByText('Caution advised.')).toBeVisible()
        await expect(page.getByTestId('alert-info')).toHaveAttribute('variant', 'info')
        await expect(page.getByTestId('alert-warning')).toHaveAttribute('variant', 'warning')
        await expect(page.getByTestId('alert-success')).toHaveAttribute('variant', 'success')
      })

      await test.step('APP-PAGES-CONTENT-012: variant exposes role=alert', async () => {
        // Three role=alert elements (one per variant)
        await expect(page.getByRole('alert')).toHaveCount(3)
      })

      await test.step('APP-PAGES-CONTENT-013: the close button hides only the dismissible alert', async () => {
        const dismissible = page.getByTestId('alert-success')
        await dismissible.getByRole('button', { name: /dismiss|close/i }).click()
        await expect(dismissible).toBeHidden()
        await expect(page.getByTestId('alert-info')).toBeVisible()
        await expect(page.getByTestId('alert-warning')).toBeVisible()
      })
    }
  )
})
