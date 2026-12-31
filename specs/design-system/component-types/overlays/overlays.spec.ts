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
 * E2E Tests for Design-System Theming Guarantees — Overlays (Dialog)
 *
 * Source: src/presentation/islands/overlays/dialog-island.tsx
 *         src/presentation/design/dialog-default-classes.ts
 *         src/presentation/islands/overlays/popover-default-classes.ts
 *         src/presentation/design/sheet-default-classes.ts
 *         src/presentation/islands/overlays/menu-default-classes.ts
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * These lock:
 *
 *  - ISLAND-RETHEME  (Q2a)  global recolor flows to confirm buttons, including
 *                           the destructive → error-solid author alias.
 *  - ISLAND-OVERRIDE (Q2b)  a per-instance `className` wins via `cn()` on the
 *                           Dialog.Popup wrapper.
 *
 * The dialog island opens by default (`open={true}`) and renders its popup in a
 * Portal. Confirm/cancel are `Dialog.Close` buttons targeted by accessible name.
 * Confirm button (default)      = `bg-primary text-primary-foreground`
 * Confirm button (destructive)  = `bg-destructive text-error-solid-fg`
 *
 * The dialog island opens by default and hydrates standalone: `dialog` /
 * `alert-dialog` are members of `ISLAND_COMPONENT_TYPES`, so a dialog-only page
 * emits the hydration bundle on its own (proven by APP-PAGES-DIALOG-005). No
 * bundle-trigger workaround is needed.
 */

/** Builds a dialog-only app schema (the dialog hydrates the bundle itself). */
function dialogAppSchema(
  dialogs: ReadonlyArray<Record<string, unknown>>,
  design?: Record<string, unknown>
) {
  return {
    name: 'island-theming-dialog',
    ...(design ? { design } : {}),
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [...dialogs],
      },
    ],
  } as const
}

// ============================================================================ HOST-CONTEXT helpers
// for the portal-primitive islands.
//
// `popover`, `sheet`, `dropdown-menu` and `tooltip` are hosted alongside a `select`. The bootstrap
// script (`mountIslands`) hydrates EVERY `[data-island]` marker of the page. The select host
// renders below the primitive and is never asserted. (Dialog / alert-dialog use `dialogAppSchema`
// above.) ============================================================================

/** A minimal `select` host that triggers island-bundle injection on the page. */
const SELECT_HOST = {
  type: 'select',
  props: { id: 'ov-host-select', 'data-testid': 'ov-host-select', label: 'Host' },
  options: [
    { label: 'Alpha', value: 'alpha' },
    { label: 'Beta', value: 'beta' },
  ],
  defaultValue: 'alpha',
} as const

/**
 * Builds a single-primitive page that hosts `primitive` alongside the select
 * bundle trigger; `design` is spread in when provided.
 */
function primitiveWithHostSchema(
  primitive: Record<string, unknown>,
  design?: Record<string, unknown>
) {
  return {
    name: 'island-theming-overlay',
    ...(design ? { design } : {}),
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [primitive, { ...SELECT_HOST }],
      },
    ],
  } as const
}

/** The primary action binds the primary role. */
const PRIMARY_TOKENS = ['--color-primary', '--primary'] as const
/** The destructive action binds the destructive role. */
const DESTRUCTIVE_TOKENS = ['--color-destructive', '--destructive'] as const
/** A floating surface binds the popover role. */
const POPOVER_TOKENS = ['--color-popover', '--popover'] as const
/** Surface borders bind the border role. */
const BORDER_TOKENS = ['--color-border', '--border'] as const
/** The tooltip is an ink chip: it binds the foreground role as its ground. */
const FOREGROUND_TOKENS = ['--color-foreground', '--foreground'] as const

/**
 * The border an element draws along one axis, in pixels: its box minus its
 * client box. `block` reads the vertical box (a top or bottom border), `inline`
 * the horizontal one (a left or right border).
 */
async function drawnBorderWidth(locator: Locator, axis: 'block' | 'inline'): Promise<number> {
  return locator.evaluate((el, readAxis) => {
    const box = el as HTMLElement
    return readAxis === 'inline'
      ? box.offsetWidth - box.clientWidth
      : box.offsetHeight - box.clientHeight
  }, axis)
}

/**
 * Asserts the element actually draws a border. Every element paints its border
 * colour in the border role whether or not it has a border, so a colour read
 * alone cannot tell a bordered surface from a borderless one: the box can.
 */
async function expectDrawnBorder(
  locator: Locator,
  axis: 'block' | 'inline' = 'block'
): Promise<void> {
  expect(await drawnBorderWidth(locator, axis), 'the element draws a border').toBeGreaterThan(0)
}

/**
 * Asserts the element draws NO border on either axis — the inverse of
 * `expectDrawnBorder`. A surface that rings its edge (a box-shadow) instead of
 * bordering it reads zero on both boxes.
 */
async function expectNoDrawnBorder(locator: Locator): Promise<void> {
  expect(await drawnBorderWidth(locator, 'block'), 'the element draws no top/bottom border').toBe(0)
  expect(await drawnBorderWidth(locator, 'inline'), 'the element draws no left/right border').toBe(
    0
  )
}

/** Wait for a hosted primitive island (by `data-island` type) to set its ready flag. */
async function waitForPrimitiveHydrated(page: Page, islandType: string): Promise<void> {
  await page
    .locator(`[data-island="${islandType}"][data-island-ready]`)
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
}

test.describe('US-THEMING-ISLANDS-OVERLAYS: Overlays (Dialog) Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT 2 — ISLAND-RETHEME (Q2a): global recolor reaches confirm buttons,
  // including the destructive → error-solid alias.
  // ==========================================================================

  // NOTE: Base UI renders only ONE modal Dialog popup at a time — two
  // simultaneously-open `Dialog.Root modal open` instances would leave the
  // earlier one's portal content out of the DOM. So the default and destructive
  // dialogs are exercised in separate server setups (one open modal each), via
  // sequential `startServerWithSchema` calls.
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-003: design.colors.primary + destructive recolor the dialog confirm buttons',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      const themedColors = { colors: { primary: '#16a34a', destructive: '#dc2626' } }

      // GIVEN: a distinctive primary — and a DEFAULT-variant dialog.
      await test.step('default dialog confirm button uses design.colors.primary', async () => {
        await startServerWithSchema(
          dialogAppSchema(
            [
              {
                type: 'alert-dialog',
                props: {
                  'data-testid': 'default-dialog',
                  title: 'Save changes?',
                  description: 'Your edits will be applied immediately.',
                  confirmLabel: 'Save',
                },
              },
            ],
            themedColors
          )
        )

        // WHEN: the page renders and the dialog island hydrates.
        await page.goto('/')
        await page
          .locator('[data-island="alert-dialog"][data-island-ready]')
          .first()
          .waitFor({ state: 'attached', timeout: 15_000 })

        // THEN: the primary role carries the configured green, and the confirm
        // button paints it.
        const saveBtn = page.getByRole('button', { name: 'Save' })
        await expect(saveBtn).toBeVisible()
        await expectTokenValue(saveBtn, PRIMARY_TOKENS, '#16a34a')
        await expectTokenBound(saveBtn, 'background-color', PRIMARY_TOKENS)
      })

      // GIVEN: a destructive alias (exercises the destructive → error-solid
      // bridge) — and a DESTRUCTIVE-variant dialog.
      await test.step('destructive dialog confirm button uses the destructive → error-solid alias', async () => {
        await startServerWithSchema(
          dialogAppSchema(
            [
              {
                type: 'alert-dialog',
                props: {
                  'data-testid': 'destructive-dialog',
                  title: 'Delete account?',
                  description: 'This action cannot be undone.',
                  variant: 'destructive',
                  confirmLabel: 'Delete',
                },
              },
            ],
            themedColors
          )
        )

        // WHEN: the page renders and the dialog island hydrates.
        await page.goto('/')
        await page
          .locator('[data-island="alert-dialog"][data-island-ready]')
          .first()
          .waitFor({ state: 'attached', timeout: 15_000 })

        // THEN: the destructive role carries the configured red, and the
        // confirm button paints it — as its INK, since base-nova draws a
        // destructive button as a tint of the role rather than a solid block
        // (APP-DESIGN-SYSTEM-COMPONENT-BUTTON-007).
        const deleteBtn = page.getByRole('button', { name: 'Delete' })
        await expect(deleteBtn).toBeVisible()
        await expectTokenValue(deleteBtn, DESTRUCTIVE_TOKENS, '#dc2626')
        await expectTokenBound(deleteBtn, 'color', DESTRUCTIVE_TOKENS)
      })
    }
  )

  // ==========================================================================
  // CONTRACT 3 — ISLAND-OVERRIDE (Q2b): per-instance className wins via cn().
  //
  // The dialog island routes `className` through `cn()` on the Dialog.Popup
  // wrapper, whose base classes are `fixed inset-0 z-50 flex items-center
  // justify-center p-4`. We override the padding utility (`p-4` → `p-12`):
  // tailwind-merge drops the loser, so on the LIVE (portal) popup the base
  // `p-4` is ABSENT and `p-12` PRESENT in the class list. The class-list dedup
  // is the precise, CSS-independent proof that the instance className won.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-002: per-instance className wins via cn() on the dialog popup wrapper',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a dialog whose instance className conflicts with a base utility.
      await startServerWithSchema(
        dialogAppSchema([
          {
            type: 'alert-dialog',
            props: {
              'data-testid': 'override-dialog',
              title: 'Override demo',
              description: 'The instance className must win.',
              confirmLabel: 'OK',
              className: 'p-12',
            },
          },
        ])
      )

      // WHEN: the page renders and the dialog island hydrates.
      await page.goto('/')
      await page
        .locator('[data-island="alert-dialog"][data-island-ready]')
        .first()
        .waitFor({ state: 'attached', timeout: 15_000 })

      // The Dialog.Popup wrapper carries the data-testid and renders in a Portal
      // (i.e. NOT inside any `[data-island]` marker). The hidden SSR placeholder
      // shares the testid, so select the LIVE portal popup by its visibility.
      const popup = page
        .locator('[data-testid="override-dialog"]')
        .filter({ has: page.getByRole('button', { name: 'OK' }) })
      await expect(popup).toBeVisible()

      // THEN: cn() resolved the padding conflict group — the instance `p-12`
      // survives and the base `p-4` is gone from the rendered class list.
      const className = await popup.evaluate((el) => el.className)
      expect(className).toContain('p-12')
      expect(className).not.toMatch(/(^|\s)p-4(\s|$)/)
    }
  )

  // ==========================================================================
  // CONTRACT 4 — popover (hosted): the floating `popover-content` carries
  // `bg-popover` and rings its edge (`ring-1`) rather than bordering it, so a
  // `design.colors.popover` recolor proves the canonical surface role flows to
  // the live portal popup, and the box proves no border is drawn. The popover
  // opens on a click of its hydrated trigger; the popup renders in a Portal
  // (outside the `[data-island]` marker), so we select the LIVE popup.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-004: design.colors.popover recolors the popover popup surface, which draws a ring and no border',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted popover with a distinctive author `popover` colour.
      await startServerWithSchema(
        primitiveWithHostSchema(
          {
            type: 'popover',
            props: {
              id: 'ov-popover',
              'data-testid': 'ov-popover',
              title: 'Quick settings',
              description: 'Adjust your preferences here.',
            },
          },
          { colors: { popover: '#fef3c7' } }
        )
      )

      // WHEN: the page renders, the popover island hydrates, and the user opens it.
      await page.goto('/')
      await waitForPrimitiveHydrated(page, 'popover')
      await page.locator('[data-island="popover"]').getByRole('button').first().click()

      // The popover content renders in a Portal and contains the title text, so
      // select the LIVE popup by its slot and the title it carries.
      const popup = page
        .locator('[data-slot="popover-content"]')
        .filter({ hasText: 'Quick settings' })
      await expect(popup).toBeVisible()

      // THEN: the popover role carries the configured amber, and the popup
      // background paints it — the author surface intent reached the panel.
      await expectTokenValue(popup, POPOVER_TOKENS, '#fef3c7')
      await expectTokenBound(popup, 'background-color', POPOVER_TOKENS)

      // AND: the panel rings its edge and draws no border.
      await expectNoDrawnBorder(popup)
    }
  )

  // ==========================================================================
  // CONTRACT 5 — sheet (hosted): the slide-in `sheet-content` opens by default
  // (`open={true}`) and, sliding in from the right, borders its inner (left)
  // edge with `border-border`, so a `design.colors.border` recolor proves the
  // canonical surface role reaches the sheet chrome. Its header draws no
  // divider. The popup renders in a Portal — select it by its slot and side.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-005: design.colors.border recolors the inner edge of the sheet, and its header draws no divider',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted sheet sliding in from the right, with a title (so the
      // header renders) and a distinctive author `border` token.
      await startServerWithSchema(
        primitiveWithHostSchema(
          {
            type: 'sheet',
            props: {
              id: 'ov-drawer',
              'data-testid': 'ov-drawer',
              title: 'Filters',
              description: 'Refine the results.',
              drawerSide: 'right',
            },
          },
          { colors: { border: '#dc2626' } }
        )
      )

      // WHEN: the page renders and the sheet island hydrates (it opens by default).
      await page.goto('/')
      await waitForPrimitiveHydrated(page, 'sheet')

      // The sheet content renders in a Portal and names the side it slides in
      // from.
      const sheet = page.locator('[data-slot="sheet-content"][data-side="right"]')
      await expect(sheet).toBeVisible()

      // THEN: the border role carries the configured red, and the sheet
      // paints it on its inner (left) edge — the author surface intent reached the
      // sheet chrome.
      await expectTokenValue(sheet, BORDER_TOKENS, '#dc2626')
      await expectTokenBound(sheet, 'border-left-color', BORDER_TOKENS)
      await expectDrawnBorder(sheet, 'inline')

      // AND: the header holding the title draws no divider beneath it.
      const header = sheet.locator('[data-slot="sheet-header"]')
      await expect(header).toContainText('Filters')
      await expectNoDrawnBorder(header)
    }
  )

  // ==========================================================================
  // CONTRACT 6 — dropdown-menu (hosted): the `dropdown-menu-content` rings its
  // edge and draws no border; the border role reaches the menu through its
  // separator rows, a hairline whose BACKGROUND is `bg-border`. So a
  // `design.colors.border` recolor proves the canonical role reaches the live
  // portal menu via the separator. The menu opens on a click of its trigger.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-006: design.colors.border recolors the dropdown-menu separator, and the popup draws no border',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted dropdown-menu with items and a distinctive author `border`
      // token.
      await startServerWithSchema(
        primitiveWithHostSchema(
          {
            type: 'dropdown-menu',
            props: {
              id: 'ov-menu',
              'data-testid': 'ov-menu',
              menuItems: [
                { label: 'Edit' },
                { label: 'Duplicate' },
                { separator: true },
                { label: 'Delete', variant: 'destructive' },
              ],
            },
          },
          { colors: { border: '#dc2626' } }
        )
      )

      // WHEN: the page renders, the menu island hydrates, and the user opens it.
      await page.goto('/')
      await waitForPrimitiveHydrated(page, 'dropdown-menu')
      await page.locator('[data-island="dropdown-menu"]').getByRole('button').first().click()

      // The menu content renders in a Portal with `role="menu"`.
      const popup = page.getByRole('menu').first()
      await expect(popup).toBeVisible()
      const separator = popup.locator('[data-slot="dropdown-menu-separator"]')
      await expect(separator).toHaveCount(1)

      // THEN: the border role carries the configured red, and the separator row
      // paints it as its background — the author surface intent reached the menu.
      await expectTokenValue(separator, BORDER_TOKENS, '#dc2626')
      await expectTokenBound(separator, 'background-color', BORDER_TOKENS)

      // AND: the menu panel rings its edge and draws no border.
      await expectNoDrawnBorder(popup)
    }
  )

  // ==========================================================================
  // CONTRACT 7 — tooltip (hosted): the Tooltip.Popup uses the inverse-surface
  // tokens `bg-foreground text-background` (not a canonical role token that resolves to a single
  // author hex), so this asserts a styled, non-transparent tooltip surface —
  // NO exact-rgb recolor assertion. The tooltip opens on hover/focus of its
  // hydrated trigger.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-001: zero-config tooltip renders a styled floating popup',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted tooltip, pure zero-config (no theme).
      await startServerWithSchema(
        primitiveWithHostSchema({
          type: 'tooltip',
          props: {
            id: 'ov-tooltip',
            'data-testid': 'ov-tooltip',
            tooltipContent: 'More information about this field',
            tooltipDelay: 0,
          },
        })
      )

      // WHEN: the page renders, the tooltip island hydrates, and the user hovers
      // the trigger (`<span>?</span>`).
      await page.goto('/')
      await waitForPrimitiveHydrated(page, 'tooltip')
      await page.locator('[data-island="tooltip"]').getByText('?').first().hover()

      // The Tooltip.Popup renders in a Portal and contains the content text.
      const popup = page.getByText('More information about this field')
      await expect(popup).toBeVisible()

      // THEN: the popup surface paints the foreground role (the styled
      // inverse-surface ink chip), never nothing.
      await expectTokenBound(popup, 'background-color', FOREGROUND_TOKENS)
    }
  )

  // ==========================================================================
  // CONTRACT 8 — plain `dialog` OPEN STATE. The overlays specs above exercise the `alert-dialog`
  // variant (which renders `role="alertdialog"`); this one opens the plain `dialog` popup —
  // `role="dialog"`, no confirm/cancel pair, dismissed by a single corner close button. A dialog
  // island is treated as an alert-dialog when `confirmLabel` is set OR
  // `variant === 'destructive'`; omitting BOTH yields the plain dialog. It
  // opens by default (`open={true}`) and renders its `dialog-content` in a
  // Portal with the `bg-popover` surface ringed rather than bordered, so a
  // `design.colors.popover` recolor proves the canonical surface role reaches
  // the plain-dialog popup.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-011: design.colors.popover recolors the open plain-dialog popup surface',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a plain dialog (no confirmLabel, no variant → `role="dialog"`)
      // with a distinctive author `popover` colour.
      await startServerWithSchema(
        dialogAppSchema(
          [
            {
              type: 'dialog',
              props: {
                'data-testid': 'plain-dialog',
                title: 'Quick preview',
                description:
                  'A plain dialog opens by default and is dismissed with the close button.',
              },
            },
          ],
          { colors: { popover: '#fef3c7' } }
        )
      )

      // WHEN: the page renders and the dialog island hydrates (it opens by
      // default). `dialog` is a member of ISLAND_COMPONENT_TYPES, so the page
      // emits the hydration bundle on its own.
      await page.goto('/')
      await page
        .locator('[data-island="dialog"][data-island-ready]')
        .first()
        .waitFor({ state: 'attached', timeout: 15_000 })

      // The plain dialog content renders in a Portal and carries `role="dialog"`
      // (NOT `alertdialog`). The hidden SSR placeholder shares the testid, so
      // select the LIVE portal popup by its dialog role + visibility.
      const popup = page.getByRole('dialog').filter({ hasText: 'Quick preview' })
      await expect(popup).toBeVisible()
      await expect(popup).toHaveAttribute('data-slot', 'dialog-content')

      // THEN: the popover role carries the configured amber, and the open
      // dialog surface paints it — the plain dialog opens fully styled, never a
      // transparent shell, and the author surface intent reached it.
      await expectTokenValue(popup, POPOVER_TOKENS, '#fef3c7')
      await expectTokenBound(popup, 'background-color', POPOVER_TOKENS)
    }
  )

  // ==========================================================================
  // CONTRACT 9 — alert-dialog footer divider. A dialog with a confirm label is
  // an alert dialog whose actions sit in an `alert-dialog-footer` band; that
  // band draws a top divider (`border-t`) in the border role, so a
  // `design.colors.border` recolor proves the canonical role reaches it (the popup itself rings its
  // edge instead of bordering it).
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-012: design.colors.border recolors the top divider of the alert-dialog footer that holds its actions',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an alert dialog asking to archive a project, with a distinctive
      // author `border` token.
      await startServerWithSchema(
        dialogAppSchema(
          [
            {
              type: 'alert-dialog',
              props: {
                'data-testid': 'archive-dialog',
                title: 'Archive this project?',
                description: 'Archived projects stay readable but accept no new tasks.',
                confirmLabel: 'Archive',
              },
            },
          ],
          { colors: { border: '#dc2626' } }
        )
      )

      // WHEN: the page renders and the dialog island hydrates (it opens by default).
      await page.goto('/')
      await page
        .locator('[data-island="alert-dialog"][data-island-ready]')
        .first()
        .waitFor({ state: 'attached', timeout: 15_000 })

      // The footer is the band holding the dialog's actions.
      const dialog = page.getByRole('alertdialog', { name: 'Archive this project?' })
      await expect(dialog).toBeVisible()
      const footer = dialog.locator('[data-slot="alert-dialog-footer"]')
      await expect(footer.getByRole('button', { name: 'Archive' })).toBeVisible()

      // THEN: the border role carries the configured red, and the footer's top
      // divider paints it, drawn.
      await expectTokenValue(footer, BORDER_TOKENS, '#dc2626')
      await expectTokenBound(footer, 'border-top-color', BORDER_TOKENS)
      await expectDrawnBorder(footer)
    }
  )
})

// ============================================================================
// @regression — combined dialog (overlays) theming workflow.
// Consolidates every @spec contract in this file as a test.step() section.
// ============================================================================

test.describe('US-THEMING-ISLANDS-OVERLAYS: Overlays Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-REGRESSION: author tokens recolor dialog/popover/sheet/menu surfaces and dividers, and per-instance className wins',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-003: design.colors.primary + destructive recolor the dialog confirm buttons', async () => {
        const themedColors = { colors: { primary: '#16a34a', destructive: '#dc2626' } }
        await startServerWithSchema(
          dialogAppSchema(
            [
              {
                type: 'alert-dialog',
                props: {
                  'data-testid': 'default-dialog',
                  title: 'Save changes?',
                  description: 'Your edits will be applied immediately.',
                  confirmLabel: 'Save',
                },
              },
            ],
            themedColors
          )
        )
        await page.goto('/')
        await page
          .locator('[data-island="alert-dialog"][data-island-ready]')
          .first()
          .waitFor({ state: 'attached', timeout: 15_000 })
        const saveBtn = page.getByRole('button', { name: 'Save' })
        await expect(saveBtn).toBeVisible()
        await expectTokenValue(saveBtn, PRIMARY_TOKENS, '#16a34a')
        await expectTokenBound(saveBtn, 'background-color', PRIMARY_TOKENS)

        // Destructive variant exercises the destructive → error-solid alias. A
        // second server setup renders the destructive dialog (one open modal per
        // setup — Base UI only renders one alert-dialog's portal at a time).
        await startServerWithSchema(
          dialogAppSchema(
            [
              {
                type: 'alert-dialog',
                props: {
                  'data-testid': 'destructive-dialog',
                  title: 'Delete account?',
                  description: 'This action cannot be undone.',
                  variant: 'destructive',
                  confirmLabel: 'Delete',
                },
              },
            ],
            themedColors
          )
        )
        await page.goto('/')
        await page
          .locator('[data-island="alert-dialog"][data-island-ready]')
          .first()
          .waitFor({ state: 'attached', timeout: 15_000 })
        const deleteBtn = page.getByRole('button', { name: 'Delete' })
        await expect(deleteBtn).toBeVisible()
        await expectTokenValue(deleteBtn, DESTRUCTIVE_TOKENS, '#dc2626')
        await expectTokenBound(deleteBtn, 'color', DESTRUCTIVE_TOKENS)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-002: per-instance className wins via cn() on the dialog popup wrapper', async () => {
        await startServerWithSchema(
          dialogAppSchema([
            {
              type: 'alert-dialog',
              props: {
                'data-testid': 'override-dialog',
                title: 'Override demo',
                description: 'The instance className must win.',
                confirmLabel: 'OK',
                className: 'p-12',
              },
            },
          ])
        )
        await page.goto('/')
        await page
          .locator('[data-island="alert-dialog"][data-island-ready]')
          .first()
          .waitFor({ state: 'attached', timeout: 15_000 })
        const popup = page
          .locator('[data-testid="override-dialog"]')
          .filter({ has: page.getByRole('button', { name: 'OK' }) })
        await expect(popup).toBeVisible()
        const className = await popup.evaluate((el) => el.className)
        expect(className).toContain('p-12')
        expect(className).not.toMatch(/(^|\s)p-4(\s|$)/)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-004: design.colors.popover recolors the popover popup surface, which draws a ring and no border', async () => {
        await startServerWithSchema(
          primitiveWithHostSchema(
            {
              type: 'popover',
              props: {
                id: 'ov-popover',
                'data-testid': 'ov-popover',
                title: 'Quick settings',
                description: 'Adjust your preferences here.',
              },
            },
            { colors: { popover: '#fef3c7' } }
          )
        )
        await page.goto('/')
        await waitForPrimitiveHydrated(page, 'popover')
        await page.locator('[data-island="popover"]').getByRole('button').first().click()
        const popup = page
          .locator('[data-slot="popover-content"]')
          .filter({ hasText: 'Quick settings' })
        await expect(popup).toBeVisible()
        await expectTokenValue(popup, POPOVER_TOKENS, '#fef3c7')
        await expectTokenBound(popup, 'background-color', POPOVER_TOKENS)
        await expectNoDrawnBorder(popup)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-005: design.colors.border recolors the inner edge of the sheet, and its header draws no divider', async () => {
        await startServerWithSchema(
          primitiveWithHostSchema(
            {
              type: 'sheet',
              props: {
                id: 'ov-drawer',
                'data-testid': 'ov-drawer',
                title: 'Filters',
                description: 'Refine the results.',
                drawerSide: 'right',
              },
            },
            { colors: { border: '#dc2626' } }
          )
        )
        await page.goto('/')
        await waitForPrimitiveHydrated(page, 'sheet')
        const sheet = page.locator('[data-slot="sheet-content"][data-side="right"]')
        await expect(sheet).toBeVisible()
        await expectTokenValue(sheet, BORDER_TOKENS, '#dc2626')
        await expectTokenBound(sheet, 'border-left-color', BORDER_TOKENS)
        await expectDrawnBorder(sheet, 'inline')
        const header = sheet.locator('[data-slot="sheet-header"]')
        await expect(header).toContainText('Filters')
        await expectNoDrawnBorder(header)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-006: design.colors.border recolors the dropdown-menu separator, and the popup draws no border', async () => {
        await startServerWithSchema(
          primitiveWithHostSchema(
            {
              type: 'dropdown-menu',
              props: {
                id: 'ov-menu',
                'data-testid': 'ov-menu',
                menuItems: [
                  { label: 'Edit' },
                  { label: 'Duplicate' },
                  { separator: true },
                  { label: 'Delete', variant: 'destructive' },
                ],
              },
            },
            { colors: { border: '#dc2626' } }
          )
        )
        await page.goto('/')
        await waitForPrimitiveHydrated(page, 'dropdown-menu')
        await page.locator('[data-island="dropdown-menu"]').getByRole('button').first().click()
        const popup = page.getByRole('menu').first()
        await expect(popup).toBeVisible()
        const separator = popup.locator('[data-slot="dropdown-menu-separator"]')
        await expect(separator).toHaveCount(1)
        await expectTokenValue(separator, BORDER_TOKENS, '#dc2626')
        await expectTokenBound(separator, 'background-color', BORDER_TOKENS)
        await expectNoDrawnBorder(popup)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-001: zero-config tooltip renders a styled floating popup', async () => {
        await startServerWithSchema(
          primitiveWithHostSchema({
            type: 'tooltip',
            props: {
              id: 'ov-tooltip',
              'data-testid': 'ov-tooltip',
              tooltipContent: 'More information about this field',
              tooltipDelay: 0,
            },
          })
        )
        await page.goto('/')
        await waitForPrimitiveHydrated(page, 'tooltip')
        await page.locator('[data-island="tooltip"]').getByText('?').first().hover()
        const popup = page.getByText('More information about this field')
        await expect(popup).toBeVisible()
        await expectTokenBound(popup, 'background-color', FOREGROUND_TOKENS)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-011: design.colors.popover recolors the open plain-dialog popup surface', async () => {
        await startServerWithSchema(
          dialogAppSchema(
            [
              {
                type: 'dialog',
                props: {
                  'data-testid': 'plain-dialog',
                  title: 'Quick preview',
                  description:
                    'A plain dialog opens by default and is dismissed with the close button.',
                },
              },
            ],
            { colors: { popover: '#fef3c7' } }
          )
        )
        await page.goto('/')
        await page
          .locator('[data-island="dialog"][data-island-ready]')
          .first()
          .waitFor({ state: 'attached', timeout: 15_000 })
        const popup = page.getByRole('dialog').filter({ hasText: 'Quick preview' })
        await expect(popup).toBeVisible()
        await expect(popup).toHaveAttribute('data-slot', 'dialog-content')
        await expectTokenValue(popup, POPOVER_TOKENS, '#fef3c7')
        await expectTokenBound(popup, 'background-color', POPOVER_TOKENS)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-012: design.colors.border recolors the top divider of the alert-dialog footer that holds its actions', async () => {
        await startServerWithSchema(
          dialogAppSchema(
            [
              {
                type: 'alert-dialog',
                props: {
                  'data-testid': 'archive-dialog',
                  title: 'Archive this project?',
                  description: 'Archived projects stay readable but accept no new tasks.',
                  confirmLabel: 'Archive',
                },
              },
            ],
            { colors: { border: '#dc2626' } }
          )
        )
        await page.goto('/')
        await page
          .locator('[data-island="alert-dialog"][data-island-ready]')
          .first()
          .waitFor({ state: 'attached', timeout: 15_000 })
        const dialog = page.getByRole('alertdialog', { name: 'Archive this project?' })
        await expect(dialog).toBeVisible()
        const footer = dialog.locator('[data-slot="alert-dialog-footer"]')
        await expect(footer.getByRole('button', { name: 'Archive' })).toBeVisible()
        await expectTokenValue(footer, BORDER_TOKENS, '#dc2626')
        await expectTokenBound(footer, 'border-top-color', BORDER_TOKENS)
        await expectDrawnBorder(footer)
      })
    }
  )
})
