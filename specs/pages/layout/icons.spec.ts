/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenValue } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Icon Component (Lucide)
 *
 * Source: src/domain/models/app/component/component.ts (icon component type)
 * User Story: US-PAGES-LAYOUT-ICONS
 */

/**
 * APP-ICON-019 — a delivery-status row 140 pixels wide: a truck icon beside a
 * label too long for the row, the case where a shrinkable icon is squeezed.
 */
const DELIVERY_ROW_APP = {
  name: 'test-app',
  pages: [
    {
      name: 'home',
      path: '/',
      components: [
        {
          type: 'flex',
          props: { 'data-testid': 'delivery-row', className: 'w-[140px]' },
          children: [
            { type: 'icon', props: { name: 'truck', size: 20 } },
            {
              type: 'text',
              element: 'span',
              content: 'Out for delivery with the regional courier since this morning',
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The icon is named `icon` on `data-slot`, keeps its test id, and stays as
 * wide as it is tall although the label beside it runs out of room: a squeezed
 * glyph is narrower than its height.
 */
async function expectIconAnatomy(page: Page): Promise<void> {
  const truck = page.getByTestId('delivery-row').locator('[data-testid="icon-truck"]')
  await expect(truck).toHaveAttribute('data-slot', 'icon')
  const box = await truck.boundingBox()
  expect(box).not.toBeNull()
  expect(box?.width).toBeGreaterThan(0)
  expect(box?.width).toBe(box?.height)
}

test.describe('US-PAGES-LAYOUT-ICONS: Icon Component (Lucide)', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test.describe('Render Icon by Name', () => {
    test(
      'APP-ICON-001: should render icon as inline SVG with correct Lucide path data',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: component with icon type and a known Lucide icon name
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'status-icon',
              type: 'icon',
              props: { name: 'check-circle' },
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'status-icon' }],
            },
          ],
        })

        // WHEN: the page renders the icon component
        await page.goto('/')

        // THEN: an inline SVG element is rendered with Lucide path data
        const svg = page.locator('[data-testid="icon-check-circle"]')
        await expect(svg).toBeVisible()
        await expect(svg).toHaveAttribute('xmlns', 'http://www.w3.org/2000/svg')
        const pathElements = svg.locator('path, circle, line, polyline, rect')
        await expect(pathElements.first()).toBeAttached()
      }
    )

    test(
      'APP-ICON-002: should map icon name to the correct Lucide icon',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: components with different Lucide icon names
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'icon-star', type: 'icon', props: { name: 'star' } },
            { name: 'icon-heart', type: 'icon', props: { name: 'heart' } },
            { name: 'icon-home', type: 'icon', props: { name: 'home' } },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                { component: 'icon-star' },
                { component: 'icon-heart' },
                { component: 'icon-home' },
              ],
            },
          ],
        })

        // WHEN: multiple icon components render with different names
        await page.goto('/')

        // THEN: each icon renders with its own distinct SVG path data
        const starSvg = page.locator('[data-testid="icon-star"]')
        const heartSvg = page.locator('[data-testid="icon-heart"]')
        const homeSvg = page.locator('[data-testid="icon-home"]')
        await expect(starSvg).toBeVisible()
        await expect(heartSvg).toBeVisible()
        await expect(homeSvg).toBeVisible()
        // Different icons should have different path data
        const starHtml = await starSvg.innerHTML()
        const heartHtml = await heartSvg.innerHTML()
        expect(starHtml).not.toBe(heartHtml)
      }
    )

    test(
      'APP-ICON-003: should have data-testid="icon-{name}" for test selection',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: icon component with a specific name
        await startServerWithSchema({
          name: 'test-app',
          components: [{ name: 'nav-icon', type: 'icon', props: { name: 'arrow-right' } }],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'nav-icon' }],
            },
          ],
        })

        // WHEN: the icon renders
        await page.goto('/')

        // THEN: the SVG element has data-testid matching the icon name
        await expect(page.locator('[data-testid="icon-arrow-right"]')).toBeVisible()
      }
    )
  })

  test.describe('Icon Sizing', () => {
    test(
      'APP-ICON-004: should respect size prop for width and height',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: icon components with different size props
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'large-icon', type: 'icon', props: { name: 'star', size: 32 } },
            { name: 'small-icon', type: 'icon', props: { name: 'star', size: 16 } },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'large-icon' }, { component: 'small-icon' }],
            },
          ],
        })

        // WHEN: icons render with explicit size props
        await page.goto('/')

        // THEN: SVG width and height match the size prop
        const largeSvg = page.locator('[data-testid="icon-star"]').first()
        await expect(largeSvg).toHaveAttribute('width', '32')
        await expect(largeSvg).toHaveAttribute('height', '32')
        const smallSvg = page.locator('[data-testid="icon-star"]').last()
        await expect(smallSvg).toHaveAttribute('width', '16')
        await expect(smallSvg).toHaveAttribute('height', '16')
      }
    )

    test(
      'APP-ICON-005: should default to 24px when size prop is omitted',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: icon component without explicit size prop
        await startServerWithSchema({
          name: 'test-app',
          components: [{ name: 'default-icon', type: 'icon', props: { name: 'settings' } }],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'default-icon' }],
            },
          ],
        })

        // WHEN: the icon renders without a size prop
        await page.goto('/')

        // THEN: SVG defaults to 24px width and height
        const svg = page.locator('[data-testid="icon-settings"]')
        await expect(svg).toHaveAttribute('width', '24')
        await expect(svg).toHaveAttribute('height', '24')
      }
    )
  })

  test.describe('Icon Coloring', () => {
    test(
      'APP-ICON-006: should set SVG stroke color from color prop',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: icon with explicit color prop
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'red-heart', type: 'icon', props: { name: 'heart', color: '#e11d48' } },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'red-heart' }],
            },
          ],
        })

        // WHEN: the icon renders with a color prop
        await page.goto('/')

        // THEN: the SVG stroke attribute is set to the specified color
        const svg = page.locator('[data-testid="icon-heart"]')
        await expect(svg).toBeVisible()
        await expect(svg).toHaveAttribute('stroke', '#e11d48')
      }
    )

    test(
      'APP-ICON-007: should inherit currentColor when no color prop is specified',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: icon inside a parent with a specific text color and no color prop on icon
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'colored-wrapper',
              type: 'container',
              props: { style: { color: 'rgb(59, 130, 246)' } },
              children: [{ type: 'icon', props: { name: 'info' } }],
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'colored-wrapper' }],
            },
          ],
        })

        // WHEN: the icon renders without an explicit color prop
        await page.goto('/')

        // THEN: the SVG uses currentColor for its stroke (inheriting from parent)
        const svg = page.locator('[data-testid="icon-info"]')
        await expect(svg).toBeVisible()
        await expect(svg).toHaveAttribute('stroke', 'currentColor')
      }
    )

    test(
      'APP-ICON-008: should apply Tailwind color classes via className prop',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: icon with Tailwind color class in className prop
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'themed-icon',
              type: 'icon',
              props: { name: 'settings', className: 'text-primary' },
            },
          ],
          design: { colors: { primary: '#3b82f6' } },
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'themed-icon' }],
            },
          ],
        })

        // WHEN: the icon renders with a Tailwind color class
        await page.goto('/')

        // THEN: the authored `text-primary` reaches the SVG: the primary role
        // carries the configured blue and the icon's ink paints that role
        const svg = page.locator('[data-testid="icon-settings"]')
        await expect(svg).toBeVisible()
        await expectTokenValue(svg, ['--color-primary', '--primary'], '#3b82f6')
        await expectTokenBound(svg, 'color', ['--color-primary', '--primary'])
      }
    )
  })

  test.describe('Icon Stroke Width', () => {
    test(
      'APP-ICON-009: should control SVG stroke-width from strokeWidth prop',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: icon components with different strokeWidth props
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'thin-arrow', type: 'icon', props: { name: 'arrow-right', strokeWidth: 1 } },
            { name: 'bold-arrow', type: 'icon', props: { name: 'arrow-right', strokeWidth: 3 } },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'thin-arrow' }, { component: 'bold-arrow' }],
            },
          ],
        })

        // WHEN: icons render with different strokeWidth props
        await page.goto('/')

        // THEN: each SVG has the corresponding stroke-width attribute
        const thinSvg = page.locator('[data-testid="icon-arrow-right"]').first()
        await expect(thinSvg).toHaveAttribute('stroke-width', '1')
        const boldSvg = page.locator('[data-testid="icon-arrow-right"]').last()
        await expect(boldSvg).toHaveAttribute('stroke-width', '3')
      }
    )

    test(
      'APP-ICON-010: should default stroke width to 2, the lucide default, when omitted',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: icon component without explicit strokeWidth prop
        await startServerWithSchema({
          name: 'test-app',
          components: [{ name: 'default-stroke', type: 'icon', props: { name: 'circle' } }],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'default-stroke' }],
            },
          ],
        })

        // WHEN: the icon renders without a strokeWidth prop
        await page.goto('/')

        // THEN: SVG stroke-width defaults to 2 — lucide's own default, the
        // weight shadcn/ui's components draw every icon at, so an icon placed on
        // a page matches the icons inside the buttons, menus and inputs around
        // it. It is a rendering default, so APP-ICON-009 above still shows an author's
        // `strokeWidth` winning.
        const svg = page.locator('[data-testid="icon-circle"]')
        await expect(svg).toHaveAttribute('stroke-width', '2')
      }
    )
  })

  test.describe('Icon Accessibility', () => {
    test(
      'APP-ICON-011: should set aria-hidden="true" when no ariaLabel is provided',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: decorative icon without ariaLabel (default behavior)
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'decorative-chevron', type: 'icon', props: { name: 'chevron-right' } },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'decorative-chevron' }],
            },
          ],
        })

        // WHEN: the icon renders without an ariaLabel prop
        await page.goto('/')

        // THEN: the SVG has aria-hidden="true" to hide it from screen readers
        const svg = page.locator('[data-testid="icon-chevron-right"]')
        await expect(svg).toBeVisible()
        await expect(svg).toHaveAttribute('aria-hidden', 'true')
      }
    )

    test(
      'APP-ICON-012: should set role="img" and aria-label when ariaLabel is provided',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: informative icon with ariaLabel prop
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'status-ok',
              type: 'icon',
              props: { name: 'check-circle', ariaLabel: 'Status OK' },
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'status-ok' }],
            },
          ],
        })

        // WHEN: the icon renders with an ariaLabel prop
        await page.goto('/')

        // THEN: the SVG has role="img" and the matching aria-label
        const svg = page.locator('[data-testid="icon-check-circle"]')
        await expect(svg).toBeVisible()
        await expect(svg).toHaveAttribute('role', 'img')
        await expect(svg).toHaveAttribute('aria-label', 'Status OK')
      }
    )
  })

  test.describe('Icon in Component Composition', () => {
    test(
      'APP-ICON-013: should render icon correctly as child of button component',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: button component with icon and text children
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'icon-button',
              type: 'button',
              props: { className: 'flex items-center gap-2' },
              children: [
                { type: 'icon', props: { name: 'download', size: 16 } },
                { type: 'text', element: 'span', content: 'Download' },
              ],
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'icon-button' }],
            },
          ],
        })

        // WHEN: the button renders with icon + text children
        await page.goto('/')

        // THEN: icon renders inside the button alongside the text
        const button = page.locator('button')
        await expect(button).toBeVisible()
        await expect(button.locator('[data-testid="icon-download"]')).toBeVisible()
        await expect(button.locator('span')).toHaveText('Download')
      }
    )

    test(
      'APP-ICON-014: should render icon correctly as child of link component',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: link component with icon and text children
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'icon-link',
              type: 'link',
              props: { href: '/next', className: 'flex items-center gap-1' },
              children: [
                { type: 'text', element: 'span', content: 'Next Page' },
                { type: 'icon', props: { name: 'arrow-right', size: 14 } },
              ],
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'icon-link' }],
            },
          ],
        })

        // WHEN: the link renders with text + icon children
        await page.goto('/')

        // THEN: icon renders inside the link alongside the text
        const link = page.locator('a[href="/next"]')
        await expect(link).toBeVisible()
        await expect(link.locator('[data-testid="icon-arrow-right"]')).toBeVisible()
        await expect(link.locator('span')).toHaveText('Next Page')
      }
    )
  })

  test.describe('Icon with Component Templates ($ref/$vars)', () => {
    test(
      'APP-ICON-015: should resolve icon name from $variable in component template',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: component template with $icon variable in icon name
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'feature-item',
              type: 'container',
              props: { className: 'flex items-center gap-3' },
              children: [
                { type: 'icon', props: { name: '$icon', size: 20 } },
                { type: 'text', element: 'span', content: '$label' },
              ],
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                { component: 'feature-item', vars: { icon: 'zap', label: 'Lightning Fast' } },
                { component: 'feature-item', vars: { icon: 'shield', label: 'Secure by Default' } },
              ],
            },
          ],
        })

        // WHEN: the template is instantiated with different $icon values
        await page.goto('/')

        // THEN: each instance renders the correct icon based on the variable
        await expect(page.locator('[data-testid="icon-zap"]')).toBeVisible()
        await expect(page.locator('[data-testid="icon-shield"]')).toBeVisible()
        const firstFeature = page.locator('[data-testid="component-feature-item-0"]')
        await expect(firstFeature.locator('span')).toHaveText('Lightning Fast')
        await expect(firstFeature.locator('[data-testid="icon-zap"]')).toBeVisible()
        const secondFeature = page.locator('[data-testid="component-feature-item-1"]')
        await expect(secondFeature.locator('span')).toHaveText('Secure by Default')
        await expect(secondFeature.locator('[data-testid="icon-shield"]')).toBeVisible()
      }
    )

    test(
      'APP-ICON-016: should resolve icon color from $variable in component template',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: component template with $iconColor variable in icon color
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'colored-feature',
              type: 'container',
              children: [
                { type: 'icon', props: { name: '$icon', color: '$iconColor' } },
                { type: 'text', element: 'span', content: '$label' },
              ],
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  component: 'colored-feature',
                  vars: { icon: 'zap', iconColor: '#f59e0b', label: 'Fast' },
                },
                {
                  component: 'colored-feature',
                  vars: { icon: 'shield', iconColor: '#10b981', label: 'Safe' },
                },
              ],
            },
          ],
        })

        // WHEN: the template is instantiated with different $iconColor values
        await page.goto('/')

        // THEN: each icon has the correct color from the variable
        const zapIcon = page.locator('[data-testid="icon-zap"]')
        await expect(zapIcon).toBeVisible()
        await expect(zapIcon).toHaveAttribute('stroke', '#f59e0b')
        const shieldIcon = page.locator('[data-testid="icon-shield"]')
        await expect(shieldIcon).toBeVisible()
        await expect(shieldIcon).toHaveAttribute('stroke', '#10b981')
      }
    )
  })

  test.describe('Icon on the shadcn/ui anatomy', () => {
    test(
      'APP-ICON-019: should name itself icon on data-slot and never shrink in a row that runs short of room',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a narrow delivery-status row holding a truck icon and a long label
        await startServerWithSchema(DELIVERY_ROW_APP)

        // WHEN: the page renders
        await page.goto('/')

        // THEN: the icon is named as shadcn/ui names a part and keeps its size,
        // the label wrapping instead of squeezing the glyph
        await expectIconAnatomy(page)
      }
    )
  })

  test.describe('Graceful Fallback for Unknown Icons', () => {
    test(
      'APP-ICON-017: should not crash the page when an unknown icon name is used',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: icon component with a nonexistent Lucide icon name
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'mystery-icon', type: 'icon', props: { name: 'nonexistent-icon-name' } },
            { name: 'valid-icon', type: 'icon', props: { name: 'check' } },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'mystery-icon' }, { component: 'valid-icon' }],
            },
          ],
        })

        // WHEN: the page renders with an unknown icon name
        await page.goto('/')

        // THEN: the page does not crash and the valid icon still renders
        await expect(page.locator('[data-testid="icon-check"]')).toBeVisible()
      }
    )

    test(
      'APP-ICON-018: should render a fallback indicator for unknown icon names',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: icon component with a nonexistent Lucide icon name
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'unknown-icon', type: 'icon', props: { name: 'this-icon-does-not-exist' } },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'unknown-icon' }],
            },
          ],
        })

        // WHEN: the page renders with an unknown icon name
        await page.goto('/')

        // THEN: a fallback SVG or empty placeholder element is rendered instead of crashing
        const fallback = page.locator('[data-testid="icon-this-icon-does-not-exist"]')
        await expect(fallback).toBeAttached()
        // The fallback should be an SVG (empty or with a placeholder indicator)
        const tagName = await fallback.evaluate((el) => el.tagName.toLowerCase())
        expect(tagName).toBe('svg')
      }
    )
  })

  // ── @regression test ─────────────────────────────────────────────────────
  // ONE OPTIMIZED test covering all 18 @spec behaviors across icon sizing,
  // coloring, stroke width, accessibility, composition, templates, and fallback.
  // Multi-server strategy: each step restarts the server with its own schema
  // because the scenarios require conflicting component/page configurations.

  test(
    'APP-PAGES-LAYOUT-ICONS-REGRESSION: developer uses icons across rendering, sizing, color, stroke, accessibility, composition, templates, and fallback contexts',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      test.setTimeout(180_000)

      // Each step works against a fresh public schema. The consolidated regression
      // reuses one test database across all steps, so we drop user tables/views
      // between steps to avoid cross-step schema collisions. Auth/system schemas
      // are guarded with EXISTS checks so the reset works regardless of whether
      // they've been initialised.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      await test.step('APP-ICON-001 + APP-ICON-002 + APP-ICON-003: render icon by name with Lucide path data and testid', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'status-icon', type: 'icon', props: { name: 'check-circle' } },
            { name: 'icon-star', type: 'icon', props: { name: 'star' } },
            { name: 'icon-heart', type: 'icon', props: { name: 'heart' } },
            { name: 'nav-icon', type: 'icon', props: { name: 'arrow-right' } },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                { component: 'status-icon' },
                { component: 'icon-star' },
                { component: 'icon-heart' },
                { component: 'nav-icon' },
              ],
            },
          ],
        })

        await page.goto('/')

        // APP-ICON-001: inline SVG with Lucide path data
        const svg = page.locator('[data-testid="icon-check-circle"]')
        await expect(svg).toBeVisible()
        await expect(svg).toHaveAttribute('xmlns', 'http://www.w3.org/2000/svg')
        const pathElements = svg.locator('path, circle, line, polyline, rect')
        await expect(pathElements.first()).toBeAttached()

        // APP-ICON-002: distinct icons have distinct path data
        const starSvg = page.locator('[data-testid="icon-star"]')
        const heartSvg = page.locator('[data-testid="icon-heart"]')
        await expect(starSvg).toBeVisible()
        await expect(heartSvg).toBeVisible()
        const starHtml = await starSvg.innerHTML()
        const heartHtml = await heartSvg.innerHTML()
        expect(starHtml).not.toBe(heartHtml)

        // APP-ICON-003: data-testid="icon-{name}" selector
        await expect(page.locator('[data-testid="icon-arrow-right"]')).toBeVisible()
      })

      await test.step('APP-ICON-004 + APP-ICON-005: icon sizing via size prop and default size', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'large-icon', type: 'icon', props: { name: 'sun', size: 32 } },
            { name: 'small-icon', type: 'icon', props: { name: 'moon', size: 16 } },
            { name: 'default-icon', type: 'icon', props: { name: 'settings' } },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                { component: 'large-icon' },
                { component: 'small-icon' },
                { component: 'default-icon' },
              ],
            },
          ],
        })

        await page.goto('/')

        // APP-ICON-004: size prop drives width/height
        const largeSvg = page.locator('[data-testid="icon-sun"]')
        await expect(largeSvg).toHaveAttribute('width', '32')
        await expect(largeSvg).toHaveAttribute('height', '32')
        const smallSvg = page.locator('[data-testid="icon-moon"]')
        await expect(smallSvg).toHaveAttribute('width', '16')
        await expect(smallSvg).toHaveAttribute('height', '16')

        // APP-ICON-005: default size is 24
        const defaultSvg = page.locator('[data-testid="icon-settings"]')
        await expect(defaultSvg).toHaveAttribute('width', '24')
        await expect(defaultSvg).toHaveAttribute('height', '24')
      })

      await test.step('APP-ICON-006 + APP-ICON-007 + APP-ICON-008: icon coloring via prop, currentColor inheritance, and Tailwind className', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: { primary: '#3b82f6' } },
          components: [
            { name: 'red-heart', type: 'icon', props: { name: 'heart', color: '#e11d48' } },
            {
              name: 'colored-wrapper',
              type: 'container',
              props: { style: { color: 'rgb(59, 130, 246)' } },
              children: [{ type: 'icon', props: { name: 'info' } }],
            },
            {
              name: 'themed-icon',
              type: 'icon',
              props: { name: 'settings', className: 'text-primary' },
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                { component: 'red-heart' },
                { component: 'colored-wrapper' },
                { component: 'themed-icon' },
              ],
            },
          ],
        })

        await page.goto('/')

        // APP-ICON-006: color prop sets stroke
        const heart = page.locator('[data-testid="icon-heart"]')
        await expect(heart).toBeVisible()
        await expect(heart).toHaveAttribute('stroke', '#e11d48')

        // APP-ICON-007: currentColor inherited from parent
        const info = page.locator('[data-testid="icon-info"]')
        await expect(info).toBeVisible()
        await expect(info).toHaveAttribute('stroke', 'currentColor')

        // APP-ICON-008: Tailwind class applied to SVG
        const themed = page.locator('[data-testid="icon-settings"]')
        await expect(themed).toBeVisible()
        await expectTokenBound(themed, 'color', ['--color-primary', '--primary'])
      })

      await test.step('APP-ICON-009 + APP-ICON-010: icon stroke width via strokeWidth prop and default width', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'thin-arrow', type: 'icon', props: { name: 'minus', strokeWidth: 1 } },
            { name: 'bold-arrow', type: 'icon', props: { name: 'plus', strokeWidth: 3 } },
            { name: 'default-stroke', type: 'icon', props: { name: 'circle' } },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                { component: 'thin-arrow' },
                { component: 'bold-arrow' },
                { component: 'default-stroke' },
              ],
            },
          ],
        })

        await page.goto('/')

        // APP-ICON-009: strokeWidth prop drives stroke-width attribute
        const thin = page.locator('[data-testid="icon-minus"]')
        await expect(thin).toHaveAttribute('stroke-width', '1')
        const bold = page.locator('[data-testid="icon-plus"]')
        await expect(bold).toHaveAttribute('stroke-width', '3')

        // APP-ICON-010: default stroke-width is lucide's own 2
        const defaultStroke = page.locator('[data-testid="icon-circle"]')
        await expect(defaultStroke).toHaveAttribute('stroke-width', '2')
      })

      await test.step('APP-ICON-011 + APP-ICON-012: accessibility — aria-hidden for decorative, role+aria-label for informative', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'decorative-chevron', type: 'icon', props: { name: 'chevron-right' } },
            {
              name: 'status-ok',
              type: 'icon',
              props: { name: 'badge-check', ariaLabel: 'Status OK' },
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'decorative-chevron' }, { component: 'status-ok' }],
            },
          ],
        })

        await page.goto('/')

        // APP-ICON-011: decorative icon → aria-hidden="true"
        const decorative = page.locator('[data-testid="icon-chevron-right"]')
        await expect(decorative).toHaveAttribute('aria-hidden', 'true')

        // APP-ICON-012: informative icon → role="img" + aria-label
        const informative = page.locator('[data-testid="icon-badge-check"]')
        await expect(informative).toBeVisible()
        await expect(informative).toHaveAttribute('role', 'img')
        await expect(informative).toHaveAttribute('aria-label', 'Status OK')
      })

      await test.step('APP-ICON-013 + APP-ICON-014: composition — icon inside button and link', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'icon-button',
              type: 'button',
              props: { className: 'flex items-center gap-2' },
              children: [
                { type: 'icon', props: { name: 'download', size: 16 } },
                { type: 'text', element: 'span', content: 'Download' },
              ],
            },
            {
              name: 'icon-link',
              type: 'link',
              props: { href: '/next', className: 'flex items-center gap-1' },
              children: [
                { type: 'text', element: 'span', content: 'Next Page' },
                { type: 'icon', props: { name: 'arrow-right', size: 14 } },
              ],
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ component: 'icon-button' }, { component: 'icon-link' }],
            },
          ],
        })

        await page.goto('/')

        // APP-ICON-013: icon inside button
        const button = page.locator('button')
        await expect(button).toBeVisible()
        await expect(button.locator('[data-testid="icon-download"]')).toBeVisible()
        await expect(button.locator('span')).toHaveText('Download')

        // APP-ICON-014: icon inside link
        const link = page.locator('a[href="/next"]')
        await expect(link).toBeVisible()
        await expect(link.locator('[data-testid="icon-arrow-right"]')).toBeVisible()
        await expect(link.locator('span')).toHaveText('Next Page')
      })

      await test.step('APP-ICON-015 + APP-ICON-016: component template variables — $icon name and $iconColor', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'feature-item',
              type: 'container',
              props: { className: 'flex items-center gap-3' },
              children: [
                { type: 'icon', props: { name: '$icon', color: '$iconColor', size: 20 } },
                { type: 'text', element: 'span', content: '$label' },
              ],
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  component: 'feature-item',
                  vars: { icon: 'zap', iconColor: '#f59e0b', label: 'Lightning Fast' },
                },
                {
                  component: 'feature-item',
                  vars: { icon: 'shield', iconColor: '#10b981', label: 'Secure by Default' },
                },
              ],
            },
          ],
        })

        await page.goto('/')

        // APP-ICON-015: $icon variable resolves to icon name
        await expect(page.locator('[data-testid="icon-zap"]')).toBeVisible()
        await expect(page.locator('[data-testid="icon-shield"]')).toBeVisible()

        // APP-ICON-016: $iconColor variable resolves to stroke color
        const zap = page.locator('[data-testid="icon-zap"]')
        await expect(zap).toHaveAttribute('stroke', '#f59e0b')
        const shield = page.locator('[data-testid="icon-shield"]')
        await expect(shield).toHaveAttribute('stroke', '#10b981')
      })

      await test.step('APP-ICON-017 + APP-ICON-018: graceful fallback — unknown icon does not crash and renders fallback SVG', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'mystery-icon', type: 'icon', props: { name: 'nonexistent-icon-name' } },
            { name: 'valid-icon', type: 'icon', props: { name: 'check' } },
            { name: 'unknown-icon', type: 'icon', props: { name: 'this-icon-does-not-exist' } },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                { component: 'mystery-icon' },
                { component: 'valid-icon' },
                { component: 'unknown-icon' },
              ],
            },
          ],
        })

        await page.goto('/')

        // APP-ICON-017: page does not crash; valid icon still renders alongside unknown
        await expect(page.locator('[data-testid="icon-check"]')).toBeVisible()

        // APP-ICON-018: fallback is an SVG element (empty or placeholder)
        const fallback = page.locator('[data-testid="icon-this-icon-does-not-exist"]')
        await expect(fallback).toBeAttached()
        const tagName = await fallback.evaluate((el) => el.tagName.toLowerCase())
        expect(tagName).toBe('svg')
      })

      await test.step('APP-ICON-019: the icon is named icon and never shrinks in a cramped row', async () => {
        await resetPublicSchema()
        await startServerWithSchema(DELIVERY_ROW_APP)
        await page.goto('/')
        await expectIconAnatomy(page)
      })
    }
  )
})
