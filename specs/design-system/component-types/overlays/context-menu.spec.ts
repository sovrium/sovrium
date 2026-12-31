/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenValue } from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design-System Theming Guarantees — Overlays (Context Menu)
 *
 * Source: src/presentation/islands/overlays/context-menu-island.tsx (Base UI
 *           `ContextMenu`; its panel is the dropdown's shared menu panel)
 *         src/presentation/islands/overlays/menu-default-classes.ts
 *           (`computeMenuPopupClasses`, `computeMenuSeparatorClasses`)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * They lock the cross-cutting styling guarantees for the prebuilt
 * `context-menu` island, and the way a reader opens it.
 *
 *  - ISLAND-DEFAULTS         zero-config renders a styled, non-transparent
 *                            floating menu popup (`bg-popover`) whose separator
 *                            paints the border role.
 *  - ISLAND-RETHEME   (Q2a)  a `design.colors.border` override recolors the
 *                            menu separator (`bg-border`).
 *  - OPENING                 the configured `children` are the region the menu
 *                            is attached to: a left click on them opens
 *                            nothing, a right click opens the menu at the
 *                            pointer, Escape closes it.
 *
 * `context-menu` is a member of `ISLAND_COMPONENT_TYPES`, so a
 * context-menu-only page emits the hydration bundle on its own (mounts
 * standalone — no host needed). The island wraps Base UI `ContextMenu`: its
 * trigger is a REGION, not a button — `[data-slot="context-menu-trigger"]`
 * inside `[data-island="context-menu"]`, rendering the author's `children` —
 * and the menu opens on a right click (or a long press) over it, anchored at
 * the pointer. The popup renders in a Portal (outside the `[data-island]`
 * marker) as shadcn/ui's Context Menu content
 * (`data-slot="context-menu-content"`, `role="menu"`): `bg-popover`, ringed
 * rather than bordered. The border role reaches the menu through its separator
 * row (`data-slot="context-menu-separator"`), a hairline whose BACKGROUND is
 * `bg-border`.
 *
 * NOTE: `menuItems` is a SCHEMA top-level field (sibling of `props`), not nested
 * inside `props` — same convention as the dropdown-menu / form-control islands
 * (see the `context-menu` renderer in island-overlay-components.tsx).
 */

/** The floating surface binds the popover role. */
const POPOVER_TOKENS = ['--color-popover', '--popover'] as const
/** A separator row binds the border role as its background. */
const BORDER_TOKENS = ['--color-border', '--border'] as const

/** The one separator row of the open menu `popup`. */
async function menuSeparator(popup: Locator): Promise<Locator> {
  const separator = popup.locator('[data-slot="context-menu-separator"]')
  await expect(separator).toHaveCount(1)
  return separator
}

/** Builds a context-menu-only app schema (the menu hydrates the bundle itself). */
function contextMenuAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-context-menu',
    ...(design ? { design } : {}),
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'context-menu',
            props: { id: 'cm-menu', 'data-testid': 'cm-menu' },
            children: [
              {
                type: 'card',
                children: [
                  { type: 'text', content: 'quarterly-report.pdf — right-click this file' },
                ],
              },
            ],
            menuItems: [
              { label: 'Cut' },
              { label: 'Copy' },
              { separator: true },
              { label: 'Delete', variant: 'destructive' },
            ],
          },
        ],
      },
    ],
  } as const
}

/** The region the menu is attached to: the trigger rendering the author's children. */
function contextMenuRegion(page: Page): Locator {
  return page.locator('[data-island="context-menu"] [data-slot="context-menu-trigger"]').first()
}

/**
 * Wait for the standalone context-menu island to hydrate, open the menu with a
 * right click on the region it is attached to, and return the LIVE portal
 * popup locator.
 *
 * The menu mounts behind a `React.lazy` + Suspense boundary, so
 * `[data-island-ready]` is set only after the chunk resolves; a right click
 * before that lands on server markup with no listener. The popup renders in a
 * Portal carrying `role="menu"`.
 */
async function openContextMenu(page: Page) {
  await page
    .locator('[data-island="context-menu"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  const region = contextMenuRegion(page)
  await region.waitFor({ state: 'visible', timeout: 15_000 })
  await region.click({ button: 'right' })
  const popup = page.getByRole('menu').first()
  await expect(popup).toBeVisible()
  return popup
}

/** Let two animation frames pass, so a menu a click WOULD open has had the time to. */
async function settleFrames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      })
  )
}

/**
 * Right-click the region at an offset from its top-left corner and return the
 * page coordinates of the click, so the caller can compare the popup position.
 */
async function rightClickRegionAt(page: Page, offsetX: number, offsetY: number) {
  const region = contextMenuRegion(page)
  const box = await region.boundingBox()
  expect(box, 'the context-menu region has a layout box').not.toBeNull()
  await region.click({ button: 'right', position: { x: offsetX, y: offsetY } })
  return { x: (box?.x ?? 0) + offsetX, y: (box?.y ?? 0) + offsetY }
}

/** The open menu's top-left corner sits within 40 px of the click point. */
async function expectMenuAtPointer(popup: Locator, point: { x: number; y: number }) {
  const menuBox = await popup.boundingBox()
  expect(menuBox, 'the open menu has a layout box').not.toBeNull()
  expect(Math.abs((menuBox?.x ?? Infinity) - point.x)).toBeLessThanOrEqual(40)
  expect(Math.abs((menuBox?.y ?? Infinity) - point.y)).toBeLessThanOrEqual(40)
}

test.describe('US-THEMING-ISLANDS-OVERLAYS-CONTEXT-MENU: Context Menu Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT 1 — ISLAND-DEFAULTS: zero-config renders a styled menu popup.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-009: zero-config context-menu renders a styled, non-transparent menu popup',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a context-menu with NO design tokens set — pure zero-config.
      await startServerWithSchema(contextMenuAppSchema())

      // WHEN: the page renders, the island hydrates, and the user opens the menu.
      await page.goto('/')
      const popup = await openContextMenu(page)

      // THEN: the menu popup surface paints the popover role, so the
      // zero-config floating menu is never transparent.
      await expectTokenBound(popup, 'background-color', POPOVER_TOKENS)

      // AND: the separator row between its groups paints the border role.
      const separator = await menuSeparator(popup)
      await expectTokenBound(separator, 'background-color', BORDER_TOKENS)
    }
  )

  // ==========================================================================
  // CONTRACT 2 — ISLAND-RETHEME (Q2a): design.colors.border recolors the
  // separator.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-010: design.colors.border recolors the context-menu separator',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a context-menu with a distinctive author `border` token.
      await startServerWithSchema(contextMenuAppSchema({ colors: { border: '#dc2626' } }))

      // WHEN: the page renders, the island hydrates, and the user opens the menu.
      await page.goto('/')
      const popup = await openContextMenu(page)

      // THEN: the border role carries the configured red, and the separator
      // row paints that role — the author intent reached the floating menu.
      const separator = await menuSeparator(popup)
      await expectTokenValue(separator, BORDER_TOKENS, '#dc2626')
      await expectTokenBound(separator, 'background-color', BORDER_TOKENS)
    }
  )

  // ==========================================================================
  // CONTRACT 3 — OPENING: right-click over the children, at the pointer.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-013: a context menu opens on right click over its children, at the pointer',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a context-menu whose children are a file card.
      await startServerWithSchema(contextMenuAppSchema())

      // WHEN: the page renders.
      await page.goto('/')

      // THEN: the children render inside the island's trigger region before
      // any interaction, and no menu is open.
      const region = contextMenuRegion(page)
      await expect(region.getByText('quarterly-report.pdf — right-click this file')).toBeVisible()
      await expect(page.getByRole('menu')).toHaveCount(0)

      // WHEN: the island hydrates and the reader LEFT-clicks the children.
      await page
        .locator('[data-island="context-menu"][data-island-ready]')
        .first()
        .waitFor({ state: 'attached', timeout: 15_000 })
      await region.click()
      await settleFrames(page)

      // THEN: nothing opens — a left click is not how a context menu opens.
      await expect(page.getByRole('menu')).toHaveCount(0)

      // WHEN: the reader RIGHT-clicks inside the children.
      const point = await rightClickRegionAt(page, 60, 12)

      // THEN: the menu opens with its items, its top-left corner at the pointer.
      const popup = page.getByRole('menu').first()
      await expect(popup).toBeVisible()
      await expect(popup.getByRole('menuitem', { name: 'Copy' })).toBeVisible()
      await expectMenuAtPointer(popup, point)

      // WHEN: the reader presses Escape.
      await page.keyboard.press('Escape')

      // THEN: the menu closes, and the children stay in place.
      await expect(page.getByRole('menu')).toHaveCount(0)
      await expect(region.getByText('quarterly-report.pdf — right-click this file')).toBeVisible()
    }
  )
})

// ============================================================================
// @regression — combined context-menu theming workflow.
// Consolidates every @spec contract in this file as a test.step() section.
// ============================================================================

test.describe('US-THEMING-ISLANDS-OVERLAYS-CONTEXT-MENU: Context Menu Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-CONTEXT-MENU-REGRESSION: context-menu surfaces stay styled and open at the pointer on right click',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-009: zero-config context-menu renders a styled, non-transparent menu popup', async () => {
        await startServerWithSchema(contextMenuAppSchema())
        await page.goto('/')
        const popup = await openContextMenu(page)
        await expectTokenBound(popup, 'background-color', POPOVER_TOKENS)
        const separator = await menuSeparator(popup)
        await expectTokenBound(separator, 'background-color', BORDER_TOKENS)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-010: design.colors.border recolors the context-menu separator', async () => {
        await startServerWithSchema(contextMenuAppSchema({ colors: { border: '#dc2626' } }))
        await page.goto('/')
        const popup = await openContextMenu(page)
        const separator = await menuSeparator(popup)
        await expectTokenValue(separator, BORDER_TOKENS, '#dc2626')
        await expectTokenBound(separator, 'background-color', BORDER_TOKENS)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-013: a context menu opens on right click over its children, at the pointer', async () => {
        await page.keyboard.press('Escape')
        await expect(page.getByRole('menu')).toHaveCount(0)
        const region = contextMenuRegion(page)
        await expect(region.getByText('quarterly-report.pdf — right-click this file')).toBeVisible()
        await region.click()
        await settleFrames(page)
        await expect(page.getByRole('menu')).toHaveCount(0)
        const point = await rightClickRegionAt(page, 60, 12)
        const popup = page.getByRole('menu').first()
        await expect(popup).toBeVisible()
        await expect(popup.getByRole('menuitem', { name: 'Copy' })).toBeVisible()
        await expectMenuAtPointer(popup, point)
        await page.keyboard.press('Escape')
        await expect(page.getByRole('menu')).toHaveCount(0)
      })
    }
  )
})
