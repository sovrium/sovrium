/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import type { AppEncoded } from '@/domain/models/app'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * Read a destructive badge's ground against the two grounds it could wear.
 *
 * base-nova draws a destructive badge as a TINT — `bg-destructive/10`, the
 * destructive role at 10 % over whatever sits behind — never as the solid
 * fill a destructive button claims. So the read returns three values, all
 * through the browser's own colour serialiser on a probe beside the badge:
 * the badge's painted ground, the solid role (`var(--color-destructive)`), and
 * the role mixed to 10 % (`color-mix(in oklab, var(--color-destructive) 10%,
 * transparent)`, which is what the utility compiles to). Comparing values
 * rather than spellings keeps the read true across any notation the token is
 * written in, and the call site's controls stop it going vacuous: the solid
 * must resolve, and the tint must differ from it.
 */
const readDestructiveGround = (
  badge: Locator
): Promise<{ readonly ground: string; readonly solid: string; readonly tint: string }> =>
  badge.evaluate((element) => {
    const probe = document.createElement('span')
    probe.style.display = 'none'
    ;(element.parentElement ?? document.body).append(probe)
    const paint = (value: string): string => {
      probe.style.backgroundColor = ''
      probe.style.backgroundColor = value
      return probe.style.backgroundColor === '' ? '' : getComputedStyle(probe).backgroundColor
    }
    try {
      return {
        ground: getComputedStyle(element).backgroundColor,
        solid: paint('var(--color-destructive)'),
        tint: paint('color-mix(in oklab, var(--color-destructive) 10%, transparent)'),
      }
    } finally {
      probe.remove()
    }
  })

/**
 * E2E Tests for Component Schema Enhancements
 *
 * Source: docs/user-stories/as-developer/theming/theme-aware-components.md
 *
 * Validates pixel-perfect overrides and schema enhancements for button, badge, and alert components.
 */

test.describe('US-THEMING-THEME-AWARE-COMPONENTS-002: Component Schema Enhancements', () => {
  {
    // ── @spec tests ──────────────────────────────────────────────────────────

    test(
      'APP-THEME-OVERRIDE-001: className on a .card element adds/overrides theme-derived classes',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: App with card theme token and a card element with extra className
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: { card: '#ffffff', 'card-foreground': '#0f172a' } },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test' },
              components: [
                {
                  type: 'container',
                  props: { className: 'card bg-red-500' },
                  children: ['Override card'],
                },
              ],
            },
          ],
        })

        // WHEN: Page loads with a .card that also has bg-red-500
        await page.goto('/')
        const card = page.locator('.card')

        // THEN: The bg-red-500 utility class overrides the theme card background
        await expect(card).toBeVisible()
        const bgColor = await card.evaluate((el) => window.getComputedStyle(el).backgroundColor)
        expect(bgColor).toContain('239') // RGB for red-500 = rgb(239, 68, 68)
      }
    )

    test(
      'APP-THEME-OVERRIDE-002: style attribute provides inline CSS that overrides theme tokens',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: App with card theme token and a card element with inline style
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: { card: '#ffffff' } },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test' },
              components: [
                {
                  type: 'container',
                  props: { className: 'card', style: 'background-color: rgb(34, 197, 94)' },
                  children: ['Inline style'],
                },
              ],
            },
          ],
        })

        // WHEN: Page loads with inline style override
        await page.goto('/')
        const card = page.locator('.card')

        // THEN: Inline style takes precedence over theme token
        await expect(card).toBeVisible()
        const bgColor = await card.evaluate((el) => window.getComputedStyle(el).backgroundColor)
        expect(bgColor).toBe('rgb(34, 197, 94)') // green-500
      }
    )

    test(
      'APP-THEME-OVERRIDE-003: Arbitrary Tailwind values (bg-[#custom]) override theme tokens',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: App with card theme token and arbitrary Tailwind value
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: { card: '#ffffff' } },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test' },
              components: [
                {
                  type: 'container',
                  props: { className: 'card bg-[#8b5cf6]' },
                  children: ['Arbitrary value'],
                },
              ],
            },
          ],
        })

        // WHEN: Page loads with arbitrary Tailwind value
        await page.goto('/')
        const card = page.locator('.card')

        // THEN: Arbitrary value overrides theme token
        await expect(card).toBeVisible()
        const bgColor = await card.evaluate((el) => window.getComputedStyle(el).backgroundColor)
        expect(bgColor).toContain('139') // RGB for #8b5cf6 = rgb(139, 92, 246)
      }
    )

    test(
      'APP-THEME-OVERRIDE-004: Specificity: inline style > arbitrary value > className > theme token > fallback',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: Card element with multiple levels of override
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: { card: '#ffffff' } },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test' },
              components: [
                {
                  type: 'container',
                  props: {
                    className: 'card bg-red-500 bg-[#22c55e]',
                    style: 'background-color: rgb(59, 130, 246)',
                  },
                  children: ['All overrides'],
                },
              ],
            },
          ],
        })

        // WHEN: Page loads with all specificity levels applied
        await page.goto('/')
        const card = page.locator('.card')

        // THEN: Inline style wins (blue = rgb(59, 130, 246))
        await expect(card).toBeVisible()
        const bgColor = await card.evaluate((el) => window.getComputedStyle(el).backgroundColor)
        expect(bgColor).toBe('rgb(59, 130, 246)')
      }
    )

    test(
      'APP-THEME-OVERRIDE-005: Responsive overrides (md:bg-red-500) work on theme-aware components',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: Card element with responsive override
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: { card: '#ffffff' } },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test' },
              components: [
                {
                  type: 'container',
                  props: { className: 'card md:bg-red-500' },
                  children: ['Responsive'],
                },
              ],
            },
          ],
        })

        // WHEN: Page loads at desktop width (>768px)
        await page.setViewportSize({ width: 1024, height: 768 })
        await page.goto('/')
        const card = page.locator('.card')

        // THEN: At md breakpoint, responsive override applies
        await expect(card).toBeVisible()
        const bgColor = await card.evaluate((el) => window.getComputedStyle(el).backgroundColor)
        expect(bgColor).toContain('239') // red-500 applies at md+
      }
    )
  }

  {
    const themeColors = {
      primary: '#3b82f6',
      'primary-foreground': '#ffffff',
      destructive: '#ef4444',
      'destructive-foreground': '#ffffff',
      secondary: '#6b7280',
      'secondary-foreground': '#ffffff',
      muted: '#f1f5f9',
      'muted-foreground': '#64748b',
      input: '#e2e8f0',
      background: '#ffffff',
      foreground: '#0f172a',
    }

    // ── @spec tests ──────────────────────────────────────────────────────────

    test(
      'APP-THEME-BTN-ENH-001: variant: default applies primary background and foreground colors',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a default variant button
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'actions',
              path: '/actions',
              meta: { title: 'Actions' },
              components: [
                { type: 'button', content: 'Save Changes', variant: 'default', size: 'default' },
              ],
            },
          ],
        })

        // WHEN: page loads
        await page.goto('/actions')

        // THEN: the button uses primary background color
        const btn = page.getByRole('button', { name: 'Save Changes' })
        await expect(btn).toBeVisible()
        const bgColor = await btn.evaluate((el) => window.getComputedStyle(el).backgroundColor)
        expect(bgColor).toContain('59') // RGB for #3b82f6 blue
      }
    )

    test(
      'APP-THEME-BTN-ENH-002: variant: destructive writes its label in the destructive colour, on a tint of it',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a destructive variant button
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'actions',
              path: '/actions',
              meta: { title: 'Actions' },
              components: [
                { type: 'button', content: 'Delete Account', variant: 'destructive', size: 'lg' },
              ],
            },
          ],
        })

        // WHEN: page loads with the destructive button
        await page.goto('/actions')

        // THEN: the button is painted in the destructive red — as its ink, since
        // base-nova draws a destructive button as a tint of the role
        // (APP-DESIGN-SYSTEM-COMPONENT-BUTTON-007)
        const btn = page.getByRole('button', { name: 'Delete Account' })
        await expect(btn).toBeVisible()
        const ink = await btn.evaluate((el) => window.getComputedStyle(el).color)
        expect(ink).toContain('239') // RGB for #ef4444 red
      }
    )

    test(
      'APP-THEME-BTN-ENH-003: variant: outline applies border with transparent background',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with an outline variant button
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'actions',
              path: '/actions',
              meta: { title: 'Actions' },
              components: [{ type: 'button', content: 'Details', variant: 'outline' }],
            },
          ],
        })

        // WHEN: page loads with the outline button
        await page.goto('/actions')

        // THEN: the button has a visible border
        const btn = page.getByRole('button', { name: 'Details' })
        await expect(btn).toBeVisible()
        const borderWidth = await btn.evaluate((el) => window.getComputedStyle(el).borderWidth)
        expect(parseFloat(borderWidth)).toBeGreaterThan(0)
      }
    )

    test(
      'APP-THEME-BTN-ENH-004: variant: secondary applies secondary background and foreground colors',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a secondary variant button
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'actions',
              path: '/actions',
              meta: { title: 'Actions' },
              components: [{ type: 'button', content: 'Archive', variant: 'secondary' }],
            },
          ],
        })

        // WHEN: page loads with the secondary button
        await page.goto('/actions')

        // THEN: the button is visible with secondary styling
        const btn = page.getByRole('button', { name: 'Archive' })
        await expect(btn).toBeVisible()
      }
    )

    test(
      'APP-THEME-BTN-ENH-005: variant: ghost renders transparent with hover background',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a ghost variant button
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'actions',
              path: '/actions',
              meta: { title: 'Actions' },
              components: [{ type: 'button', content: 'Cancel', variant: 'ghost', size: 'sm' }],
            },
          ],
        })

        // WHEN: page loads with the ghost button
        await page.goto('/actions')

        // THEN: the button is transparent (no visible background)
        const btn = page.getByRole('button', { name: 'Cancel' })
        await expect(btn).toBeVisible()
        const bgColor = await btn.evaluate((el) => window.getComputedStyle(el).backgroundColor)
        expect(bgColor).toMatch(/transparent|rgba\(0, 0, 0, 0\)/)
      }
    )

    test(
      'APP-THEME-BTN-ENH-006: variant: link renders as styled text link with underline on hover',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a link variant button
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'actions',
              path: '/actions',
              meta: { title: 'Actions' },
              components: [{ type: 'button', content: 'Learn More', variant: 'link' }],
            },
          ],
        })

        // WHEN: page loads with the link variant button
        await page.goto('/actions')

        // THEN: the button renders as a styled text link with primary color
        const btn = page.getByRole('button', { name: 'Learn More' })
        await expect(btn).toBeVisible()
        const textColor = await btn.evaluate((el) => window.getComputedStyle(el).color)
        expect(textColor).toContain('59') // RGB for primary blue
      }
    )

    test(
      'APP-THEME-BTN-ENH-007: size: sm renders a compact button; size: lg renders a larger button',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: buttons with different sizes
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'actions',
              path: '/actions',
              meta: { title: 'Actions' },
              components: [
                { type: 'button', content: 'Small', variant: 'default', size: 'sm' },
                { type: 'button', content: 'Large', variant: 'default', size: 'lg' },
              ],
            },
          ],
        })

        // WHEN: page loads with small and large buttons
        await page.goto('/actions')

        // THEN: the large button is taller than the small button
        const smallBox = await page.getByRole('button', { name: 'Small' }).boundingBox()
        const largeBox = await page.getByRole('button', { name: 'Large' }).boundingBox()
        expect(smallBox).not.toBeNull()
        expect(largeBox).not.toBeNull()
        expect(largeBox!.height).toBeGreaterThan(smallBox!.height)
      }
    )

    test(
      'APP-THEME-BTN-ENH-008: size: icon renders a square button sized for icon-only content',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a button with icon size
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'actions',
              path: '/actions',
              meta: { title: 'Actions' },
              components: [
                {
                  type: 'button',
                  content: '+',
                  variant: 'outline',
                  // `size` is the declared `sm | default | lg` vocabulary; a square icon button is
                  // the `.btn-icon` class, which is not cosmetic: it renders 36x36 where the same
                  // button without it is 42x36.
                  props: { 'aria-label': 'Add item', className: 'btn-icon' },
                },
              ],
            },
          ],
        })

        // WHEN: page loads with the icon-sized button
        await page.goto('/actions')

        // THEN: the button is rendered as a roughly square shape
        const btn = page.getByRole('button', { name: 'Add item' })
        const box = await btn.boundingBox()
        expect(box).not.toBeNull()
        // Icon buttons are roughly square
        expect(Math.abs(box!.width - box!.height)).toBeLessThan(8)
      }
    )

    test(
      'APP-THEME-BTN-ENH-009: loading: true shows a spinner inside the button and disables interaction',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a button in loading state
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'actions',
              path: '/actions',
              meta: { title: 'Actions' },
              components: [
                { type: 'button', content: 'Submitting...', variant: 'default', loading: true },
              ],
            },
          ],
        })

        // WHEN: page loads with the loading button
        await page.goto('/actions')

        // THEN: the button is disabled
        const btn = page.getByRole('button', { name: /submitting/i })
        await expect(btn).toBeVisible()
        await expect(btn).toBeDisabled()

        // AND: a spinner/loading indicator is present
        const spinner = btn.locator('[data-loading], svg[class*="animate"], [class*="spinner"]')
        await expect(spinner).toBeVisible()
      }
    )

    test(
      'APP-THEME-BTN-ENH-010: size: md on a button, a toggle, a toggle group, a progress bar or an avatar is refused at boot, naming size: default',
      { tag: ['@spec', '@domain:theming'] },
      async ({ startServerWithSchema }) => {
        // GIVEN: the five components that take the size ladder, each written
        // with a middle rung spelled `md`, which is not a value of the ladder. The value is
        // assembled from pieces so a search and replace over this file never rewrites the input
        // under test.
        const retiredSize = ['m', 'd'].join('')
        const sized = [
          { type: 'button', content: 'Save changes' },
          { type: 'toggle', props: { 'aria-label': 'Bold' } },
          { type: 'toggle-group', options: [{ value: 'week', label: 'Week' }] },
          { type: 'progress', progressValue: 40 },
          { type: 'avatar', label: 'Ada Lovelace' },
        ] as const

        for (const component of sized) {
          // WHEN: an app holding that one component boots
          const boot = startServerWithSchema({
            name: 'test-app',
            pages: [
              {
                name: 'actions',
                path: '/actions',
                meta: { title: 'Actions' },
                components: [{ ...component, size: retiredSize }],
              },
            ],
          } as unknown as AppEncoded)

          // THEN: the boot fails, and the message names the rung that replaces
          // it — the middle size is `default`, the name shadcn/ui gives it
          await expect(boot, component.type).rejects.toThrow(
            /`size: md` is now `size: default`, the name shadcn\/ui gives the middle rung\./
          )
        }
      }
    )
  }

  {
    const themeColors = {
      muted: '#f1f5f9',
      'muted-foreground': '#64748b',
      secondary: '#6b7280',
      'secondary-foreground': '#ffffff',
      destructive: '#ef4444',
      'destructive-foreground': '#ffffff',
      border: '#e2e8f0',
    }

    // ── @spec tests ──────────────────────────────────────────────────────────

    test(
      'APP-THEME-BADGE-ENH-001: badgeVariant: default applies primary background with primary-foreground text',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a default badge
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'status',
              path: '/status',
              meta: { title: 'Status' },
              components: [{ type: 'badge', content: 'Active', badgeVariant: 'default' }],
            },
          ],
        })

        // WHEN: page loads
        await page.goto('/status')

        // THEN: the badge paints the primary pair, ground and ink
        const badge = page.getByText('Active')
        await expect(badge).toBeVisible()
        await expectTokenBound(badge, 'background-color', ['--color-primary', '--primary'])
        await expectTokenBound(badge, 'color', [
          '--color-primary-foreground',
          '--primary-foreground',
        ])
      }
    )

    test(
      'APP-THEME-BADGE-ENH-002: badgeVariant: secondary applies secondary background and foreground',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a secondary badge
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'status',
              path: '/status',
              meta: { title: 'Status' },
              components: [{ type: 'badge', content: 'Archived', badgeVariant: 'secondary' }],
            },
          ],
        })

        // WHEN: page loads with the secondary badge
        await page.goto('/status')

        // THEN: the badge is visible with secondary styling
        const badge = page.getByText('Archived')
        await expect(badge).toBeVisible()
      }
    )

    test(
      'APP-THEME-BADGE-ENH-003: badgeVariant: destructive applies a translucent destructive tint under destructive ink',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a destructive badge
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'status',
              path: '/status',
              meta: { title: 'Status' },
              components: [{ type: 'badge', content: 'Failed', badgeVariant: 'destructive' }],
            },
          ],
        })

        // WHEN: page loads with the destructive badge
        await page.goto('/status')

        // THEN: the ink is the destructive role itself
        const badge = page.getByText('Failed')
        await expect(badge).toBeVisible()
        await expectTokenBound(badge, 'color', ['--color-destructive', '--destructive'])

        // AND: the ground is the destructive role mixed to a tint — a badge is
        // a LABEL, so it states its tone quietly rather than wearing the solid
        // fill a destructive control would
        const { ground, solid, tint } = await readDestructiveGround(badge)
        // Positive controls: the solid resolves and the tint is genuinely
        // distinct from it, so the equalities below can fail
        expect(solid).not.toBe('')
        expect(tint).not.toBe(solid)
        // THEN: assertion — the painted ground is the tint, not the solid
        expect(ground).toBe(tint)
        expect(ground).not.toBe(solid)
      }
    )

    test(
      'APP-THEME-BADGE-ENH-004: badgeVariant: outline applies border with transparent background',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with an outline badge
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'status',
              path: '/status',
              meta: { title: 'Status' },
              components: [{ type: 'badge', content: 'v2.1.0', badgeVariant: 'outline' }],
            },
          ],
        })

        // WHEN: page loads with the outline badge
        await page.goto('/status')

        // THEN: the badge has a visible border with transparent background
        const badge = page.getByText('v2.1.0')
        await expect(badge).toBeVisible()
        const borderWidth = await badge.evaluate((el) => window.getComputedStyle(el).borderWidth)
        expect(parseFloat(borderWidth)).toBeGreaterThan(0)
      }
    )
  }

  {
    const themeColors = {
      card: '#ffffff',
      'card-foreground': '#0f172a',
      destructive: '#ef4444',
      'destructive-foreground': '#ffffff',
      warning: '#f59e0b',
      info: '#3b82f6',
      success: '#10b981',
      border: '#e2e8f0',
    }

    // ── @spec tests ──────────────────────────────────────────────────────────

    test(
      'APP-THEME-ALERT-ENH-001: alertVariant: default applies standard card background and foreground',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a default alert
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'notifications',
              path: '/notifications',
              meta: { title: 'Notifications' },
              components: [
                {
                  type: 'alert',
                  alertVariant: 'default',
                  content: 'Your profile has been updated.',
                },
              ],
            },
          ],
        })

        // WHEN: page loads
        await page.goto('/notifications')

        // THEN: the alert is visible with standard styling
        const alert = page.getByRole('alert')
        await expect(alert).toBeVisible()
        await expect(alert).toContainText('Your profile has been updated.')
      }
    )

    test(
      'APP-THEME-ALERT-ENH-002: alertVariant: destructive applies destructive color tokens (bg, text, border)',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a destructive alert
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'notifications',
              path: '/notifications',
              meta: { title: 'Notifications' },
              components: [
                {
                  type: 'alert',
                  alertVariant: 'destructive',
                  content: 'Failed to save changes. Please try again.',
                },
              ],
            },
          ],
        })

        // WHEN: navigating to the page with the destructive alert
        await page.goto('/notifications')

        // THEN: the destructive alert is visible with danger-themed content
        const alert = page.getByRole('alert')
        await expect(alert).toBeVisible()
        await expect(alert).toContainText('Failed to save changes')
      }
    )

    test(
      'APP-THEME-ALERT-ENH-003: alertVariant: warning applies warning color tokens',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a warning alert
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'notifications',
              path: '/notifications',
              meta: { title: 'Notifications' },
              components: [
                {
                  type: 'alert',
                  alertVariant: 'warning',
                  content: 'Your subscription expires in 3 days.',
                },
              ],
            },
          ],
        })
        // WHEN: navigating to the page with the warning alert
        await page.goto('/notifications')

        // THEN: the warning alert is visible with the subscription expiry message
        const alert = page.getByRole('alert')
        await expect(alert).toBeVisible()
        await expect(alert).toContainText('Your subscription expires in 3 days.')
      }
    )

    test(
      'APP-THEME-ALERT-ENH-004: alertVariant: info applies info color tokens',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with an info alert
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'notifications',
              path: '/notifications',
              meta: { title: 'Notifications' },
              components: [
                {
                  type: 'alert',
                  alertVariant: 'info',
                  content: 'A new version is available for download.',
                },
              ],
            },
          ],
        })
        // WHEN: navigating to the page with the info alert
        await page.goto('/notifications')

        // THEN: the info alert is visible with the version update message
        const alert = page.getByRole('alert')
        await expect(alert).toBeVisible()
        await expect(alert).toContainText('A new version is available for download.')
      }
    )

    test(
      'APP-THEME-ALERT-ENH-005: alertVariant: success applies success color tokens',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a success alert
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: themeColors },
          pages: [
            {
              name: 'notifications',
              path: '/notifications',
              meta: { title: 'Notifications' },
              components: [
                {
                  type: 'alert',
                  alertVariant: 'success',
                  content: 'Payment processed successfully.',
                },
              ],
            },
          ],
        })
        // WHEN: navigating to the page with the success alert
        await page.goto('/notifications')

        // THEN: the success alert is visible with the payment confirmation
        const alert = page.getByRole('alert')
        await expect(alert).toBeVisible()
        await expect(alert).toContainText('Payment processed successfully.')
      }
    )
  }

  // ── @regression test ─────────────────────────────────────────────────────
  // ONE OPTIMIZED test verifying per-instance overrides and button/badge/alert
  // schema enhancements work together. Generated from 23 @spec tests.

  test(
    'APP-THEME-SCHEMA-ENH-REGRESSION: component overrides and schema enhancements work end-to-end',
    { tag: ['@regression', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(60_000)

      await test.step('Setup: start server with comprehensive theme + multi-page config', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            colors: {
              card: '#ffffff',
              'card-foreground': '#0f172a',
              primary: '#3b82f6',
              'primary-foreground': '#ffffff',
              secondary: '#6b7280',
              'secondary-foreground': '#ffffff',
              destructive: '#ef4444',
              'destructive-foreground': '#ffffff',
              muted: '#f1f5f9',
              'muted-foreground': '#64748b',
              input: '#e2e8f0',
              background: '#ffffff',
              foreground: '#0f172a',
              warning: '#f59e0b',
              info: '#3b82f6',
              success: '#10b981',
              border: '#e2e8f0',
            },
          },
          pages: [
            {
              name: 'overrides',
              path: '/',
              meta: { title: 'Overrides' },
              components: [
                {
                  type: 'container',
                  props: { className: 'card bg-red-500', 'data-testid': 'override-class' },
                  children: ['Override card'],
                },
                {
                  type: 'container',
                  props: {
                    className: 'card',
                    style: 'background-color: rgb(34, 197, 94)',
                    'data-testid': 'override-style',
                  },
                  children: ['Inline style'],
                },
                {
                  type: 'container',
                  props: { className: 'card bg-[#8b5cf6]', 'data-testid': 'override-arbitrary' },
                  children: ['Arbitrary value'],
                },
                {
                  type: 'container',
                  props: {
                    className: 'card bg-red-500 bg-[#22c55e]',
                    style: 'background-color: rgb(59, 130, 246)',
                    'data-testid': 'override-specificity',
                  },
                  children: ['All overrides'],
                },
                {
                  type: 'container',
                  props: { className: 'card md:bg-red-500', 'data-testid': 'override-responsive' },
                  children: ['Responsive'],
                },
              ],
            },
            {
              name: 'actions',
              path: '/actions',
              meta: { title: 'Actions' },
              components: [
                { type: 'button', content: 'Save Changes', variant: 'default', size: 'default' },
                { type: 'button', content: 'Delete Account', variant: 'destructive', size: 'lg' },
                { type: 'button', content: 'Details', variant: 'outline' },
                { type: 'button', content: 'Archive', variant: 'secondary' },
                { type: 'button', content: 'Cancel', variant: 'ghost', size: 'sm' },
                { type: 'button', content: 'Learn More', variant: 'link' },
                { type: 'button', content: 'Small', variant: 'default', size: 'sm' },
                { type: 'button', content: 'Large', variant: 'default', size: 'lg' },
                {
                  type: 'button',
                  content: '+',
                  variant: 'outline',
                  // `size` is the declared `sm | default | lg` vocabulary; a square icon button is
                  // the `.btn-icon` class, which is not cosmetic: it renders 36x36 where the same
                  // button without it is 42x36.
                  props: { 'aria-label': 'Add item', className: 'btn-icon' },
                },
                { type: 'button', content: 'Submitting...', variant: 'default', loading: true },
              ],
            },
            {
              name: 'status',
              path: '/status',
              meta: { title: 'Status' },
              components: [
                { type: 'badge', content: 'Active', badgeVariant: 'default' },
                { type: 'badge', content: 'Archived', badgeVariant: 'secondary' },
                { type: 'badge', content: 'Failed', badgeVariant: 'destructive' },
                { type: 'badge', content: 'v2.1.0', badgeVariant: 'outline' },
              ],
            },
            {
              name: 'notifications',
              path: '/notifications',
              meta: { title: 'Notifications' },
              components: [
                {
                  type: 'alert',
                  alertVariant: 'default',
                  content: 'Your profile has been updated.',
                },
                {
                  type: 'alert',
                  alertVariant: 'destructive',
                  content: 'Failed to save changes. Please try again.',
                },
                {
                  type: 'alert',
                  alertVariant: 'warning',
                  content: 'Your subscription expires in 3 days.',
                },
                {
                  type: 'alert',
                  alertVariant: 'info',
                  content: 'A new version is available for download.',
                },
                {
                  type: 'alert',
                  alertVariant: 'success',
                  content: 'Payment processed successfully.',
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-THEME-OVERRIDE-001: className utility overrides theme card token', async () => {
        await page.goto('/')
        const card = page.getByTestId('override-class')
        await expect(card).toBeVisible()
        const bgColor = await card.evaluate((el) => window.getComputedStyle(el).backgroundColor)
        expect(bgColor).toContain('239')
      })

      await test.step('APP-THEME-OVERRIDE-002: inline style overrides theme card token', async () => {
        const card = page.getByTestId('override-style')
        await expect(card).toBeVisible()
        const bgColor = await card.evaluate((el) => window.getComputedStyle(el).backgroundColor)
        expect(bgColor).toBe('rgb(34, 197, 94)')
      })

      await test.step('APP-THEME-OVERRIDE-003: arbitrary Tailwind value overrides theme token', async () => {
        const card = page.getByTestId('override-arbitrary')
        await expect(card).toBeVisible()
        const bgColor = await card.evaluate((el) => window.getComputedStyle(el).backgroundColor)
        expect(bgColor).toContain('139')
      })

      await test.step('APP-THEME-OVERRIDE-004: inline style wins specificity chain', async () => {
        const card = page.getByTestId('override-specificity')
        await expect(card).toBeVisible()
        const bgColor = await card.evaluate((el) => window.getComputedStyle(el).backgroundColor)
        expect(bgColor).toBe('rgb(59, 130, 246)')
      })

      await test.step('APP-THEME-OVERRIDE-005: responsive override applies at md breakpoint', async () => {
        await page.setViewportSize({ width: 1024, height: 768 })
        await page.goto('/')
        const card = page.getByTestId('override-responsive')
        await expect(card).toBeVisible()
        const bgColor = await card.evaluate((el) => window.getComputedStyle(el).backgroundColor)
        expect(bgColor).toContain('239')
        await page.setViewportSize({ width: 1280, height: 720 })
      })

      await test.step('APP-THEME-BTN-ENH-001: default variant uses primary background', async () => {
        await page.goto('/actions')
        const btn = page.getByRole('button', { name: 'Save Changes' })
        await expect(btn).toBeVisible()
        const bgColor = await btn.evaluate((el) => window.getComputedStyle(el).backgroundColor)
        expect(bgColor).toContain('59')
      })

      await test.step('APP-THEME-BTN-ENH-002: destructive variant writes its label in the destructive colour', async () => {
        const btn = page.getByRole('button', { name: 'Delete Account' })
        await expect(btn).toBeVisible()
        const ink = await btn.evaluate((el) => window.getComputedStyle(el).color)
        expect(ink).toContain('239')
      })

      await test.step('APP-THEME-BTN-ENH-003: outline variant has visible border', async () => {
        const btn = page.getByRole('button', { name: 'Details' })
        await expect(btn).toBeVisible()
        const borderWidth = await btn.evaluate((el) => window.getComputedStyle(el).borderWidth)
        expect(parseFloat(borderWidth)).toBeGreaterThan(0)
      })

      await test.step('APP-THEME-BTN-ENH-004: secondary variant renders', async () => {
        await expect(page.getByRole('button', { name: 'Archive' })).toBeVisible()
      })

      await test.step('APP-THEME-BTN-ENH-005: ghost variant is transparent', async () => {
        const btn = page.getByRole('button', { name: 'Cancel' })
        await expect(btn).toBeVisible()
        const bgColor = await btn.evaluate((el) => window.getComputedStyle(el).backgroundColor)
        expect(bgColor).toMatch(/transparent|rgba\(0, 0, 0, 0\)/)
      })

      await test.step('APP-THEME-BTN-ENH-006: link variant uses primary text color', async () => {
        const btn = page.getByRole('button', { name: 'Learn More' })
        await expect(btn).toBeVisible()
        const textColor = await btn.evaluate((el) => window.getComputedStyle(el).color)
        expect(textColor).toContain('59')
      })

      await test.step('APP-THEME-BTN-ENH-007: lg button is taller than sm button', async () => {
        const smallBox = await page.getByRole('button', { name: 'Small' }).boundingBox()
        const largeBox = await page.getByRole('button', { name: 'Large' }).boundingBox()
        expect(smallBox).not.toBeNull()
        expect(largeBox).not.toBeNull()
        expect(largeBox!.height).toBeGreaterThan(smallBox!.height)
      })

      await test.step('APP-THEME-BTN-ENH-008: icon button is roughly square', async () => {
        const btn = page.getByRole('button', { name: 'Add item' })
        const box = await btn.boundingBox()
        expect(box).not.toBeNull()
        expect(Math.abs(box!.width - box!.height)).toBeLessThan(8)
      })

      await test.step('APP-THEME-BTN-ENH-009: loading button is disabled with spinner', async () => {
        const btn = page.getByRole('button', { name: /submitting/i })
        await expect(btn).toBeVisible()
        await expect(btn).toBeDisabled()
        const spinner = btn.locator('[data-loading], svg[class*="animate"], [class*="spinner"]')
        await expect(spinner).toBeVisible()
      })

      await test.step('APP-THEME-BADGE-ENH-001: default badge paints the primary pair', async () => {
        await page.goto('/status')
        const badge = page.getByText('Active')
        await expect(badge).toBeVisible()
        await expectTokenBound(badge, 'background-color', ['--color-primary', '--primary'])
        await expectTokenBound(badge, 'color', [
          '--color-primary-foreground',
          '--primary-foreground',
        ])
      })

      await test.step('APP-THEME-BADGE-ENH-002: secondary badge renders', async () => {
        await expect(page.getByText('Archived')).toBeVisible()
      })

      await test.step('APP-THEME-BADGE-ENH-003: destructive badge is a tint under destructive ink', async () => {
        const badge = page.getByText('Failed')
        await expect(badge).toBeVisible()
        await expectTokenBound(badge, 'color', ['--color-destructive', '--destructive'])
        const { ground, solid, tint } = await readDestructiveGround(badge)
        expect(solid).not.toBe('')
        expect(tint).not.toBe(solid)
        expect(ground).toBe(tint)
        expect(ground).not.toBe(solid)
      })

      await test.step('APP-THEME-BADGE-ENH-004: outline badge has visible border', async () => {
        const badge = page.getByText('v2.1.0')
        await expect(badge).toBeVisible()
        const borderWidth = await badge.evaluate((el) => window.getComputedStyle(el).borderWidth)
        expect(parseFloat(borderWidth)).toBeGreaterThan(0)
      })

      await test.step('APP-THEME-ALERT-ENH-001: default alert renders with content', async () => {
        await page.goto('/notifications')
        const alert = page.getByRole('alert').first()
        await expect(alert).toBeVisible()
        await expect(page.getByText('Your profile has been updated.')).toBeVisible()
      })

      await test.step('APP-THEME-ALERT-ENH-002: destructive alert renders with content', async () => {
        await expect(page.getByText('Failed to save changes. Please try again.')).toBeVisible()
      })

      await test.step('APP-THEME-ALERT-ENH-003: warning alert renders with content', async () => {
        await expect(page.getByText('Your subscription expires in 3 days.')).toBeVisible()
      })

      await test.step('APP-THEME-ALERT-ENH-004: info alert renders with content', async () => {
        await expect(page.getByText('A new version is available for download.')).toBeVisible()
      })

      await test.step('APP-THEME-ALERT-ENH-005: success alert renders with content', async () => {
        await expect(page.getByText('Payment processed successfully.')).toBeVisible()
      })

      // ── Story: APP-THEME-SCHEMA-ENH-REGRESSION-2 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-THEME-SCHEMA-ENH-REGRESSION-2: a typo in one class list leaves the rest of the page styled', async () => {
          await startServerWithSchema(strayQuoteApp, { freshDatabase: true })
        })

        await test.step('APP-THEME-OVERRIDE-006: the container keeps its width', async () => {
          await page.goto('/')
          const width = await page
            .locator('#landing')
            .evaluate((el) => window.getComputedStyle(el).maxWidth)
          expect(width).toBe('713px')
        })
      }

      await test.step('APP-THEME-BTN-ENH-010: size: md is refused at boot, naming size: default', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            pages: [
              {
                name: 'actions',
                path: '/actions',
                meta: { title: 'Actions' },
                components: [{ type: 'button', content: 'Save', size: ['m', 'd'].join('') }],
              },
            ],
          } as unknown as AppEncoded)
        ).rejects.toThrow(/`size: md` is now `size: default`/)
      })
    }
  )

  /**
   * APP-THEME-OVERRIDE-006 — a `className` whose unquoted YAML value ends in a stray `'`
   * validates. The typo costs its own token at most; every other class on the page still paints,
   * the parent container's included, and `sovrium validate` stays green, because a stray character
   * in a class list is a typo the browser tolerates too.
   */
  const strayQuoteApp = {
    name: 'task-api',
    pages: [
      {
        name: 'home',
        path: '/',
        meta: { title: 'Task API' },
        components: [
          {
            type: 'container' as const,
            props: { id: 'landing', className: 'mx-auto max-w-[713px] p-[29px]' },
            children: [
              {
                type: 'text' as const,
                element: 'h1' as const,
                props: { id: 'title', className: "text-[37px] font-semibold'" },
                content: 'Task API',
              },
              {
                type: 'text' as const,
                element: 'p' as const,
                props: { id: 'lead', className: 'mt-[23px] text-[#7c3aed]' },
                content: 'Ten tasks, five projects, one key.',
              },
            ],
          },
        ],
      },
    ],
  }

  test(
    'APP-THEME-OVERRIDE-006: a class list with a stray quote still paints every other class on the page',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a landing whose heading's class list ends in a stray quote
      await startServerWithSchema(strayQuoteApp)

      // WHEN: a visitor opens it
      await page.goto('/')

      /** One computed style of one element. */
      const styleOf = (id: string, property: string) =>
        page
          .locator(`#${id}`)
          .evaluate((el, name) => window.getComputedStyle(el).getPropertyValue(name), property)

      // THEN: the container around it keeps its width and padding
      expect(await styleOf('landing', 'max-width')).toBe('713px')
      expect(await styleOf('landing', 'padding-top')).toBe('29px')

      // AND: the paragraph after it keeps its spacing and colour
      expect(await styleOf('lead', 'margin-top')).toBe('23px')
      expect(await styleOf('lead', 'color')).toBe('rgb(124, 58, 237)')

      // AND: the heading keeps the class before the quote
      expect(await styleOf('title', 'font-size')).toBe('37px')
    }
  )
})
