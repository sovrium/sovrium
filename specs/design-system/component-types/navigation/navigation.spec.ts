/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { expectTokenBound, expectTokenValue } from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design-System Theming Guarantees — Navigation / Search islands
 *
 * Source: src/presentation/islands/search-list-island.tsx
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * These lock the cross-cutting styling guarantees for the prebuilt search-list island, a
 * navigation control that hydrates STANDALONE.
 *
 *  - ISLAND-DEFAULTS         zero-config renders a styled, non-transparent
 *                            search input (token surface + visible border).
 *  - ISLAND-RETHEME   (Q2a)  an author `design.colors.border` recolors the
 *                            input's resting border (`border-border` bridges to
 *                            `--color-border`), proving role tokens flow through.
 *
 * STANDALONE-HYDRATION NOTE — a `list` component with `dataSource.mode === 'search'` is detected
 * by the page renderer on its own, so a page holding nothing else still emits the island bundle
 * (APP-PAGES-DATA-019). This category spec therefore targets the search-list input, whose classes
 * are `border-border bg-card text-foreground focus:border-ring`.
 *
 * The hydrated search input = `[data-search-input]` (only present after the
 * island mounts; the SSR placeholder input deliberately omits it).
 */

/** The search input's surface binds the card role. */
const CARD_TOKENS = ['--color-card', '--card'] as const
/** A floating menu surface binds the popover role. */
const POPOVER_TOKENS = ['--color-popover', '--popover'] as const
/** Control and chrome borders bind the border role. */
const BORDER_TOKENS = ['--color-border', '--border'] as const

/**
 * Asserts the element actually draws a border. Every element paints its border
 * colour in the border role whether or not it has a border, so a colour read
 * alone cannot tell a bordered surface from a borderless one: the box can.
 */
async function expectDrawnBorder(locator: Locator): Promise<void> {
  const borderBox = await locator.evaluate(
    (el) => (el as HTMLElement).offsetHeight - (el as HTMLElement).clientHeight
  )
  expect(borderBox, 'the element draws a border').toBeGreaterThan(0)
}

/**
 * Asserts the element draws no border on any of its four edges, read off the
 * box for the same reason as `expectDrawnBorder`: a border-colour read alone
 * cannot tell a bordered surface from a borderless one.
 */
async function expectNoDrawnBorder(locator: Locator): Promise<void> {
  const borderEdges = await locator.evaluate((el) => {
    const box = el as HTMLElement
    return (
      box.clientTop +
      box.clientLeft +
      (box.offsetHeight - box.clientHeight - box.clientTop) +
      (box.offsetWidth - box.clientWidth - box.clientLeft)
    )
  })
  expect(borderEdges, 'the element draws no border').toBe(0)
}
/**
 * Open the navigation-menu panel holding `childLabel` and return the element
 * that paints its ground.
 *
 * The navigation menu is a disclosure of links (Base UI `NavigationMenu`): its
 * open panel is `[data-slot="navigation-menu-content"]`, holding plain links,
 * and shadcn/ui paints the panel's ground on the popup that frames that
 * content. The ground is therefore read as the nearest element, from the
 * content outward, that paints a non-transparent background — whichever part
 * the implementation puts it on — and is tagged so it can be asserted on.
 */
async function openNavPanelSurface(
  page: Page,
  triggerLabel: string,
  childLabel: string
): Promise<Locator> {
  const trigger = page.getByRole('button', { name: triggerLabel })
  await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  const content = page
    .locator('[data-slot="navigation-menu-content"]')
    .filter({ has: page.getByRole('link', { name: new RegExp(childLabel) }) })
  await expect(content).toBeVisible()
  // The panel is a list of links, never a menu.
  await expect(page.getByRole('menu')).toHaveCount(0)
  const found = await content.evaluate((el) => {
    const transparent = new Set(['transparent', 'rgba(0, 0, 0, 0)'])
    let node: HTMLElement | null = el as HTMLElement
    while (node && node !== document.body) {
      if (!transparent.has(getComputedStyle(node).backgroundColor)) {
        node.setAttribute('data-e2e-nav-panel-surface', '')
        return true
      }
      node = node.parentElement
    }
    return false
  })
  expect(found, 'the open navigation panel paints a ground').toBe(true)
  return page.locator('[data-e2e-nav-panel-surface]')
}

/** Legible ink binds the foreground role. */
const FOREGROUND_TOKENS = ['--color-foreground', '--foreground'] as const

// ============================================================================
// HOST-CONTEXT helpers for the navigation islands.
//
// `menubar`, `navigation-menu`, and `scroll-area` are hosted alongside a `select`. The bootstrap
// script (`mountIslands`) hydrates EVERY `[data-island]` marker of the page. The select host
// renders below the primitive and is never asserted.
// ============================================================================

/** A minimal `select` host that triggers island-bundle injection on the page. */
const SELECT_HOST = {
  type: 'select',
  props: { id: 'nav-host-select', 'data-testid': 'nav-host-select', label: 'Host' },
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
function navPrimitiveWithHostSchema(
  primitive: Record<string, unknown>,
  design?: Record<string, unknown>
) {
  return {
    name: 'island-theming-navigation',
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

/** Wait for a hosted navigation island (by `data-island` type) to set its ready flag. */
async function waitForNavHydrated(page: Page, islandType: string): Promise<void> {
  await page
    .locator(`[data-island="${islandType}"][data-island-ready]`)
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
}

/** Builds a search-list app schema; `design` is spread in when provided. */
function searchListAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-search-list',
    ...(design ? { design } : {}),
    tables: [
      {
        name: 'posts',
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'content', type: 'long-text' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'search-posts',
        path: '/',
        meta: { lang: 'en-US', title: 'Search', description: 'Search posts' },
        components: [
          {
            type: 'list',
            props: { id: 'search-list' },
            dataSource: {
              table: 'posts',
              mode: 'search',
              searchFields: ['title', 'content'],
            },
            children: [{ type: 'text', props: { id: 'post-title' }, content: '$record.title' }],
          },
        ],
      },
    ],
  } as const
}

const SEED_POSTS = [
  "INSERT INTO posts (title, content) VALUES ('TypeScript Guide', 'Learn TypeScript basics')",
  "INSERT INTO posts (title, content) VALUES ('React Tutorial', 'Build React apps')",
]

test.describe('US-THEMING-ISLANDS-NAVIGATION: Navigation / Search island Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT 1 — ISLAND-DEFAULTS: zero-config renders a styled input.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-001: zero-config search input renders a non-transparent, styled surface + border',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app with NO design tokens set at all — pure zero-config.
      await startServerWithSchema(searchListAppSchema())
      await executeQuery(SEED_POSTS)

      // WHEN: the page renders and the search-list island hydrates (the hydrated
      // input is the one carrying `[data-search-input]`).
      await page.goto('/')
      const input = page.locator('#search-list [data-search-input]')
      await expect(input).toBeVisible()

      // THEN: the always-present default token layer styles the input — its
      // surface paints the card role, never a transparent hole.
      await expectTokenBound(input, 'background-color', CARD_TOKENS)

      // AND: its border paints the border role.
      await expectTokenBound(input, 'border-top-color', BORDER_TOKENS)
      await expectDrawnBorder(input)

      // AND: its text paints the foreground role, legible on that surface.
      await expectTokenBound(input, 'color', FOREGROUND_TOKENS)
    }
  )

  // ==========================================================================
  // CONTRACT 2 — ISLAND-RETHEME (Q2a): an author border token recolors the
  // input border via `border-border` → `--color-border`.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-004: design.colors.border recolors the search input resting border',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a distinctive author border token (additive mode — no baseline).
      await startServerWithSchema(searchListAppSchema({ colors: { border: '#dc2626' } }))
      await executeQuery(SEED_POSTS)

      // WHEN: the page renders and the search-list island hydrates.
      await page.goto('/')
      const input = page.locator('#search-list [data-search-input]')
      await expect(input).toBeVisible()

      // THEN: the border role carries the configured red, and the input's
      // resting border paints it — the author's surface intent flows through to
      // the prebuilt island.
      await expectTokenValue(input, BORDER_TOKENS, '#dc2626')
      await expectTokenBound(input, 'border-top-color', BORDER_TOKENS)
      await expectDrawnBorder(input)

      // AND: the surface still paints the card role (a single author token
      // never unstyles the rest of the input).
      await expectTokenBound(input, 'background-color', CARD_TOKENS)
    }
  )

  // ==========================================================================
  // CONTRACT 3 — menubar (hosted): the menubar root carries `border-border
  // bg-card` and is visible AT REST (no interaction needed), so a
  // `design.colors.border` recolor proves the canonical surface role reaches the
  // bar chrome.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-002: design.colors.border recolors the menubar chrome',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted menubar with two menu groups and a distinctive author
      // `border` token.
      await startServerWithSchema(
        navPrimitiveWithHostSchema(
          {
            type: 'menubar',
            props: {
              id: 'nav-menubar',
              'data-testid': 'nav-menubar',
              menus: [
                { label: 'File', items: [{ label: 'New' }, { label: 'Open' }] },
                { label: 'Edit', items: [{ label: 'Undo' }, { label: 'Redo' }] },
              ],
            },
          },
          { colors: { border: '#dc2626' } }
        )
      )

      // WHEN: the page renders and the menubar island hydrates (the hydrated
      // menu triggers are `<button aria-haspopup="menu">`; the SSR skeleton has
      // gray bars). Waiting for the trigger button confirms full hydration.
      await page.goto('/')
      await waitForNavHydrated(page, 'menubar')
      const fileTrigger = page.locator('[role="menubar"] [data-slot="menubar-trigger"]', {
        hasText: 'File',
      })
      await fileTrigger.waitFor({ state: 'visible', timeout: 15_000 })

      const bar = page.locator('[data-island="menubar"] [role="menubar"]').first()
      await expect(bar).toBeVisible()

      // THEN: the border role carries the configured red, and the menubar
      // chrome border paints it — author surface intent flows through.
      await expectTokenValue(bar, BORDER_TOKENS, '#dc2626')
      await expectTokenBound(bar, 'border-top-color', BORDER_TOKENS)
      await expectDrawnBorder(bar)

      // AND: each menu trigger's text paints the foreground role — legible.
      await expectTokenBound(fileTrigger, 'color', FOREGROUND_TOKENS)
    }
  )

  // ==========================================================================
  // CONTRACT 3b — menubar OPEN MENU: CONTRACT 3 above asserts the
  // resting bar chrome but never opens a menu. Clicking a `Menu.Trigger`
  // (`<button aria-haspopup="menu">`) opens the `Menu.Popup` — a portal
  // `[role="menu"]` carrying `bg-[sv-bg-overlay]` — which exists ONLY once the
  // menu is open (so it is the precise opened-overlay gate).
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-005: opening a menubar menu paints a non-transparent themed menu popup',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a zero-config hosted menubar (the open menu popup surface is
      // styled by the always-present v1 default token layer — no theme needed).
      await startServerWithSchema(
        navPrimitiveWithHostSchema({
          type: 'menubar',
          props: {
            id: 'nav-menubar-open',
            'data-testid': 'nav-menubar-open',
            menus: [
              { label: 'File', items: [{ label: 'New File' }, { label: 'Open File' }] },
              { label: 'Edit', items: [{ label: 'Undo' }, { label: 'Redo' }] },
            ],
          },
        })
      )

      // WHEN: the page renders, the menubar island hydrates, and the user opens
      // the `File` menu. Gate hydration on the hydrated trigger button (the SSR
      // skeleton has only gray bars, no `<button>`), then click it.
      await page.goto('/')
      await waitForNavHydrated(page, 'menubar')
      const fileTrigger = page.locator('[role="menubar"] [data-slot="menubar-trigger"]', {
        hasText: 'File',
      })
      await fileTrigger.waitFor({ state: 'visible', timeout: 15_000 })
      await fileTrigger.click()

      // The Menu.Popup renders in a Portal as `[role="menu"]` — present only
      // once the menu is open. Wait for it (NOT the resting `[role="menubar"]`).
      const menuPopup = page.getByRole('menu').first()
      await expect(menuPopup).toBeVisible()

      // THEN: the open menu popup surface paints the popover role — the open
      // menu is fully styled, never a transparent shell.
      await expectTokenBound(menuPopup, 'background-color', POPOVER_TOKENS)

      // AND: the menu items are present and legible inside the open popup.
      await expect(page.getByRole('menuitem', { name: 'New File' })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Open File' })).toBeVisible()
    }
  )

  // ==========================================================================
  // CONTRACT 4 — navigation-menu (hosted): the nav root renders its links at
  // rest. The mega-menu panel is shadcn's navigation-menu popup — the popover
  // ground, a shadow and a faint ring, NO border — framing the open
  // `navigation-menu-content`, a list of links. A `design.colors.popover`
  // recolor proves the canonical surface role reaches the open panel. The
  // panel opens on a click of the nav trigger (`aria-expanded="true"`).
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-003: design.colors.popover recolors the borderless navigation-menu dropdown panel',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted navigation-menu with a dropdown item and a distinctive
      // author `popover` token.
      await startServerWithSchema(
        navPrimitiveWithHostSchema(
          {
            type: 'navigation-menu',
            props: {
              id: 'nav-menu',
              'data-testid': 'nav-menu',
              navItems: [
                {
                  label: 'Products',
                  children: [
                    { label: 'Analytics', href: '/analytics', description: 'Track your metrics' },
                    { label: 'Automation', href: '/automation', description: 'Automate workflows' },
                  ],
                },
                { label: 'Pricing', href: '/pricing' },
              ],
            },
          },
          { colors: { popover: '#fef3c7' } }
        )
      )

      // WHEN: the page renders, the nav-menu island hydrates, and the user opens
      // the dropdown trigger.
      await page.goto('/')
      await waitForNavHydrated(page, 'navigation-menu')

      // The panel renders in a Portal: `navigation-menu-content` holding the
      // child links, framed by the popup that paints its ground.
      const panel = await openNavPanelSurface(page, 'Products', 'Analytics')

      // THEN: the popover role carries the configured amber, and the panel's
      // ground paints it — author surface intent reached the open mega-menu.
      await expectTokenValue(panel, POPOVER_TOKENS, '#fef3c7')
      await expectTokenBound(panel, 'background-color', POPOVER_TOKENS)

      // AND: it draws no border; its edge is the popup's ring and shadow.
      await expectNoDrawnBorder(panel)
    }
  )

  // SCROLL-AREA is themed in its own file, `scroll-area.spec.ts`.
  // ==========================================================================
})

// ============================================================================
// @regression — combined navigation / search-list theming workflow.
// Consolidates every @spec contract in this file as a test.step() section.
// ============================================================================

test.describe('US-THEMING-ISLANDS-NAVIGATION: Navigation Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-REGRESSION: zero-config and author-token search input, menubar, and navigation-menu surfaces stay styled',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-001: zero-config search input renders a styled surface + border', async () => {
        await startServerWithSchema(searchListAppSchema())
        await executeQuery(SEED_POSTS)
        await page.goto('/')
        const input = page.locator('#search-list [data-search-input]')
        await expect(input).toBeVisible()
        await expectTokenBound(input, 'background-color', CARD_TOKENS)
        await expectTokenBound(input, 'border-top-color', BORDER_TOKENS)
        await expectDrawnBorder(input)
        await expectTokenBound(input, 'color', FOREGROUND_TOKENS)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-004: design.colors.border recolors the search input resting border', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(searchListAppSchema({ colors: { border: '#dc2626' } }))
        await executeQuery(SEED_POSTS)
        await page.goto('/')
        const input = page.locator('#search-list [data-search-input]')
        await expect(input).toBeVisible()
        await expectTokenValue(input, BORDER_TOKENS, '#dc2626')
        await expectTokenBound(input, 'border-top-color', BORDER_TOKENS)
        await expectDrawnBorder(input)
        await expectTokenBound(input, 'background-color', CARD_TOKENS)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-002: design.colors.border recolors the menubar chrome', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(
          navPrimitiveWithHostSchema(
            {
              type: 'menubar',
              props: {
                id: 'nav-menubar',
                'data-testid': 'nav-menubar',
                menus: [
                  { label: 'File', items: [{ label: 'New' }, { label: 'Open' }] },
                  { label: 'Edit', items: [{ label: 'Undo' }, { label: 'Redo' }] },
                ],
              },
            },
            { colors: { border: '#dc2626' } }
          )
        )
        await page.goto('/')
        await waitForNavHydrated(page, 'menubar')
        const fileTrigger = page.locator('[role="menubar"] [data-slot="menubar-trigger"]', {
          hasText: 'File',
        })
        await fileTrigger.waitFor({ state: 'visible', timeout: 15_000 })
        const bar = page.locator('[data-island="menubar"] [role="menubar"]').first()
        await expect(bar).toBeVisible()
        await expectTokenValue(bar, BORDER_TOKENS, '#dc2626')
        await expectTokenBound(bar, 'border-top-color', BORDER_TOKENS)
        await expectDrawnBorder(bar)
        await expectTokenBound(fileTrigger, 'color', FOREGROUND_TOKENS)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-005: opening a menubar menu paints a non-transparent themed menu popup', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(
          navPrimitiveWithHostSchema({
            type: 'menubar',
            props: {
              id: 'nav-menubar-open',
              'data-testid': 'nav-menubar-open',
              menus: [
                { label: 'File', items: [{ label: 'New File' }, { label: 'Open File' }] },
                { label: 'Edit', items: [{ label: 'Undo' }, { label: 'Redo' }] },
              ],
            },
          })
        )
        await page.goto('/')
        await waitForNavHydrated(page, 'menubar')
        const fileTrigger = page.locator('[role="menubar"] [data-slot="menubar-trigger"]', {
          hasText: 'File',
        })
        await fileTrigger.waitFor({ state: 'visible', timeout: 15_000 })
        await fileTrigger.click()
        const menuPopup = page.getByRole('menu').first()
        await expect(menuPopup).toBeVisible()
        await expectTokenBound(menuPopup, 'background-color', POPOVER_TOKENS)
        await expect(page.getByRole('menuitem', { name: 'New File' })).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-003: design.colors.popover recolors the borderless navigation-menu dropdown panel', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(
          navPrimitiveWithHostSchema(
            {
              type: 'navigation-menu',
              props: {
                id: 'nav-menu',
                'data-testid': 'nav-menu',
                navItems: [
                  {
                    label: 'Products',
                    children: [
                      { label: 'Analytics', href: '/analytics', description: 'Track your metrics' },
                      {
                        label: 'Automation',
                        href: '/automation',
                        description: 'Automate workflows',
                      },
                    ],
                  },
                  { label: 'Pricing', href: '/pricing' },
                ],
              },
            },
            { colors: { popover: '#fef3c7' } }
          )
        )
        await page.goto('/')
        await waitForNavHydrated(page, 'navigation-menu')
        const panel = await openNavPanelSurface(page, 'Products', 'Analytics')
        await expectTokenValue(panel, POPOVER_TOKENS, '#fef3c7')
        await expectTokenBound(panel, 'background-color', POPOVER_TOKENS)
        await expectNoDrawnBorder(panel)
      })
    }
  )
})
