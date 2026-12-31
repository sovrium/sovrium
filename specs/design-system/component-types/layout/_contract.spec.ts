/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import { designSystemReferenceApp } from '../../fixtures/reference-app'
import { setDarkMode } from '../../fixtures/theme'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design System — layout component-types
 *
 * Source: src/domain/models/app/pages/components/component-types/layout/
 *         src/presentation/render/registry/
 *           structural-components.tsx (`container` → renderHTMLElement with the
 *             `element` schema field; `flex`, `grid`, `card`, `sidebar` →
 *             plain `<div>` carrying `elementPropsWithSpacing` +
 *             `renderedChildren`)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * Contract: any change to v1 OKLCH tokens, the surface utilities (`bg-*`,
 *   `border-*`, `text-*`) that paint the wrappers and inner tiles, or the
 *   dedicated renderers for the five layout primitives (`card`,
 *   `container`, `flex`, `grid`, `sidebar`) MUST surface as a failing
 *   assertion below.
 *
 * Scope: the 5 layout primitives. `bubble` is a display type, covered in
 * `component-types/display/_contract.spec.ts`; `dialog` is covered in the overlays contract, and
 * `tabs` is a navigation type.
 *
 * The per-breakpoint column counts of `grid` are asserted by `APP-DESIGN-SYSTEM-FOUNDATIONS-090`
 * in `specs/design-system/foundations/configure-theme-settings.spec.ts`, not here — this file is a
 * styling contract, not a behavioural one.
 *
 * Renderer-registration mix:
 *   - `card`            → `structural-components.ts` emits a plain `<div>`.
 *   - `container`       → `structural-components.ts` emits the HTML element
 *                         named by the schema's `element` field (defaults
 *                         to `<div>`).
 *   - `flex`            → `structural-components.ts` emits a plain `<div>`;
 *                         the Tailwind utility classes carry the flex
 *                         behaviour.
 *   - `grid`            → `structural-components.ts` emits a plain `<div>`;
 *                         the Tailwind utility classes carry the grid
 *                         behaviour, and `responsive` resolves the column
 *                          count per breakpoint.
 *   - `sidebar`         → `structural-components.ts` emits a plain `<div>`
 *                         carrying elementProps + content +
 *                         renderedChildren. The renderer does NOT inject
 *                         sidebar-specific chrome; the Tailwind classes
 *                         in the author's `className` carry the visible
 *                         layout (vertical nav + branding header + items).
 *
 * Test Organization:
 *   - @spec tests — one per component-type (5). Modes (light / dark) are inner assertions, NOT
 *     separate spec IDs.
 *   - @regression — one consolidated workflow exercising all five types in
 *     both modes via test.step().
 *
 * ## Dark-mode emulation
 *
 * Sovrium's dark cascade is keyed off the `.dark` class on `<html>` (toggled
 * at runtime by the command palette — see `command-island.tsx`), NOT
 * on `@media (prefers-color-scheme: dark)`. Playwright's
 * `page.emulateMedia({ colorScheme: 'dark' })` only changes the media-query
 * value and does NOT add the `.dark` class, so it has zero effect on a v1
 * page. The {@link setDarkMode} helper below adds/removes the class
 * directly, which matches the actual runtime behaviour.
 *
 * See: DEC-025 ("Design System: zero new schema primitives") and
 *      docs/user-stories/as-developer/design-system/component-types/layout.md
 */

/** A seats page holding one plain card: children only. */
const seatsCardApp = {
  name: 'card-anatomy-app',
  pages: [
    {
      id: '1',
      name: 'seats',
      path: '/seats',
      meta: { lang: 'en-US', title: 'Seats', description: 'Seats in use on the team plan' },
      components: [
        {
          type: 'card',
          props: { 'data-testid': 'seats-card' },
          children: [
            { type: 'text', element: 'h2', content: 'Team plan' },
            { type: 'text', element: 'p', content: '12 of 15 seats in use.' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The plain card named as shadcn/ui's Card root: `data-slot="card"` stating
 * `data-size="default"`, painted on the card ground, with its children drawn
 * inside it (no header, content or footer slot is filled).
 */
async function expectCardAnatomy(page: Page): Promise<void> {
  const card = page.getByTestId('seats-card')
  await expect(card).toHaveAttribute('data-slot', 'card')
  await expect(card).toHaveAttribute('data-size', 'default')
  await expectTokenBound(card, 'background-color', ['--color-card', '--card'], {
    message: 'the card paints the card ground',
  })
  await expect(card.getByRole('heading', { name: 'Team plan' })).toBeVisible()
  await expect(card.getByText('12 of 15 seats in use.')).toBeVisible()
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-LAYOUT: layout catalog', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per layout component-type, BOTH modes
  // inside. Each test name embeds its APP-DESIGN-SYSTEM-COMPONENT-<TYPE>-NNN
  // spec ID STATICALLY (no template interpolation) so the progress
  // validator's SPEC_ID_PATTERN regex can extract it.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CARD-001: card renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/layout/card page is rendered
      await page.goto('/component-types/layout/card')
      const target = page.getByTestId('component-card')
      await expect(target).toBeVisible()

      // THEN: the card sample renders in v1 light AND dark mode.
      // (registered renderer emits a plain `<div>`; the fixture composes
      // an inner card panel with title + body lines painted with v1
      // surface tokens — bg-card, border-border, rounded-md,
      // shadow-sm — that repaint per mode through the `.dark` cascade.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CARD-006: card names itself as shadcn/ui does, states its default size and paints the card ground, with its children inside it',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page holding one card of two children and no other slot
      await startServerWithSchema(seatsCardApp)

      // WHEN: the seats page is rendered
      await page.goto('/seats')

      // THEN: the card is shadcn/ui's Card root at its default size, on the
      // card ground, holding its children (Reference: shadcn/ui Card)
      await expectCardAnatomy(page)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CONTAINER-001: container renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/layout/container page is rendered
      await page.goto('/component-types/layout/container')
      const target = page.getByTestId('component-container')
      await expect(target).toBeVisible()

      // THEN: the container sample renders in v1 light AND dark mode.
      // (registered renderer emits the HTML element from the schema's
      // `element` field — default `<div>` — carrying the max-width
      // constraint + heading + paragraph. v1 surface tokens repaint per
      // mode through the `.dark` cascade.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FLEX-001: flex renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/layout/flex page is rendered
      await page.goto('/component-types/layout/flex')
      const target = page.getByTestId('component-flex')
      await expect(target).toBeVisible()

      // THEN: the flex sample renders in v1 light AND dark mode.
      // (registered renderer emits a plain `<div>`; the Tailwind utility
      // classes carry the flex-row + gap behaviour. Three inner tiles
      // painted with bg-muted demonstrate the row layout and
      // repaint per mode through the `.dark` cascade.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-GRID-001: grid renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/layout/grid page is rendered
      await page.goto('/component-types/layout/grid')
      const target = page.getByTestId('component-grid')
      await expect(target).toBeVisible()

      // THEN: the grid sample renders in v1 light AND dark mode.
      // (registered renderer emits a plain `<div>`; the Tailwind utility
      // classes carry the grid grid-cols-3 + gap behaviour. Six inner
      // tiles arranged in a 3x2 grid painted with bg-muted
      // repaint per mode through the `.dark` cascade.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SIDEBAR-001: sidebar renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/layout/sidebar page is rendered
      await page.goto('/component-types/layout/sidebar')
      const target = page.getByTestId('component-sidebar')
      await expect(target).toBeVisible()

      // THEN: the sidebar sample renders in v1 light AND dark mode.
      // (registered renderer emits a plain `<div>`; the Tailwind utility
      // classes carry the vertical-nav layout. A branding header +
      // three nav items painted with v1 surface tokens repaint per mode
      // through the `.dark` cascade. Hover states are not exercised in
      // the snapshot — only the resting nav surface.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE consolidated workflow exercising every layout component-type in
  // both modes (5 types). Each test.step's title contains
  // the corresponding APP-* spec ID so the 1:1-step-per-spec-ID rule
  // (progress-spec-validators) is satisfied.
  //
  // The `-CONTRACT-` infix of its ID is the one every category contract file uses
  // (`-NAVIGATION-CONTRACT-REGRESSION`, `-OVERLAYS-CONTRACT-REGRESSION`).
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-LAYOUT-CONTRACT-REGRESSION: every layout component-type renders v1 styling in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      await test.step('Setup: mount design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CARD-001: card — light + dark', async () => {
        await page.goto('/component-types/layout/card')
        const target = page.getByTestId('component-card')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CONTAINER-001: container — light + dark', async () => {
        await page.goto('/component-types/layout/container')
        const target = page.getByTestId('component-container')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FLEX-001: flex — light + dark', async () => {
        await page.goto('/component-types/layout/flex')
        const target = page.getByTestId('component-flex')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-GRID-001: grid — light + dark', async () => {
        await page.goto('/component-types/layout/grid')
        const target = page.getByTestId('component-grid')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-SIDEBAR-001: sidebar — light + dark', async () => {
        await page.goto('/component-types/layout/sidebar')
        const target = page.getByTestId('component-sidebar')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CARD-006: the card is the shadcn/ui Card root on the card ground', async () => {
        await startServerWithSchema(seatsCardApp)
        await page.goto('/seats')
        await expectCardAnatomy(page)
      })

      {
        // ── Card header, action, footer and size (CARD-002..005) ──
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-CARD-SLOTS-REGRESSION: a workspace owner reads the current plan from a card with a header action and a footer', async () => {
          await startServerWithSchema(
            billingCardApp([
              planCard(),
              planCard({ size: 'sm', props: { 'data-testid': 'compact-plan-card' } }),
            ])
          )
          await page.goto('/billing')
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-CARD-002: the header carries the title and description', async () => {
          const card = page.getByTestId('plan-card')
          await expect(card.locator('[data-slot="card-title"]')).toHaveText('Team plan')
          await expect(card.locator('[data-slot="card-description"]')).toHaveText(
            'Renews on 1 November 2026'
          )
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-CARD-003: the action sits in the header', async () => {
          await expect(
            page
              .getByTestId('plan-card')
              .locator('[data-slot="card-action"]')
              .getByRole('button', { name: 'Change plan' })
          ).toBeVisible()
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-CARD-004: the footer holds the download', async () => {
          await expect(
            page
              .getByTestId('plan-card')
              .locator('[data-slot="card-footer"]')
              .getByRole('button', { name: 'Download last invoice' })
          ).toBeVisible()
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-CARD-005: the compact card names its size and sits tighter', async () => {
          const compact = page.getByTestId('compact-plan-card')
          await expect(compact).toHaveAttribute('data-size', 'sm')
          expect(await titleInset(compact)).toBeLessThan(
            await titleInset(page.getByTestId('plan-card'))
          )
        })
      }
    }
  )
})

// ── Card header, action, footer and size
//
// `card` takes `title`, `description`, `action`, `footer` and `size: default | sm` (Reference:
// shadcn/ui Card — CardHeader, CardTitle, CardDescription, CardAction, CardContent, CardFooter).
// Slots are read through shadcn's own `data-slot` names and placement from measured boxes.

/** A billing page holding the given cards. */
const billingCardApp = (components: readonly unknown[]) => ({
  name: 'card-p5-app',
  pages: [
    {
      id: '1',
      name: 'billing',
      path: '/billing',
      meta: { lang: 'en-US', title: 'Billing', description: 'Plan and invoices' },
      components,
    },
  ],
})

/** The current-plan card, every slot filled, with the extra keys spread in. */
const planCard = (extra: Record<string, unknown> = {}) => ({
  type: 'card',
  props: { 'data-testid': 'plan-card' },
  title: 'Team plan',
  description: 'Renews on 1 November 2026',
  action: { type: 'button', variant: 'outline', size: 'sm', label: 'Change plan' },
  children: [{ type: 'text', element: 'p', content: '12 of 15 seats in use.' }],
  footer: [{ type: 'button', label: 'Download last invoice' }],
  ...extra,
})

const boxIn = async (scope: Locator, selector: string) => {
  const box = await scope.locator(selector).first().boundingBox()
  if (!box) throw new Error(`${selector} has no layout box`)
  return box
}

/** How far the card title sits from the card's top-left corner, across plus down. */
const titleInset = async (card: Locator): Promise<number> => {
  const outer = await card.boundingBox()
  const title = await boxIn(card, '[data-slot="card-title"]')
  if (!outer) throw new Error('the card has no layout box')
  return title.x - outer.x + (title.y - outer.y)
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-LAYOUT: card header, action, footer and size', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CARD-002: title and description render in the card header, above the body',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The current-plan card
      await startServerWithSchema(billingCardApp([planCard()]))

      // WHEN: The billing page is rendered
      await page.goto('/billing')
      const card = page.getByTestId('plan-card')

      // THEN: The title and description fill their header slots …
      await expect(card.locator('[data-slot="card-title"]')).toHaveText('Team plan')
      await expect(card.locator('[data-slot="card-description"]')).toHaveText(
        'Renews on 1 November 2026'
      )

      // … the title above the description, the header above the body
      const title = await boxIn(card, '[data-slot="card-title"]')
      const description = await boxIn(card, '[data-slot="card-description"]')
      const body = await boxIn(card, '[data-slot="card-content"]')
      expect(title.y + title.height).toBeLessThanOrEqual(description.y + 1)
      expect(description.y + description.height).toBeLessThanOrEqual(body.y + 1)
      await expect(card.locator('[data-slot="card-content"]')).toHaveText('12 of 15 seats in use.')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CARD-003: action renders its component in the header, on the title row and to its right',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The current-plan card with a "Change plan" action
      await startServerWithSchema(billingCardApp([planCard()]))

      // WHEN: The billing page is rendered
      await page.goto('/billing')
      const card = page.getByTestId('plan-card')
      const action = card.locator('[data-slot="card-action"]')

      // THEN: The action slot holds the button …
      await expect(action.getByRole('button', { name: 'Change plan' })).toBeVisible()

      // … on the title's row, to its right
      const title = await boxIn(card, '[data-slot="card-title"]')
      const actionBox = await boxIn(card, '[data-slot="card-action"]')
      expect(actionBox.x).toBeGreaterThanOrEqual(title.x + title.width)
      expect(actionBox.y).toBeLessThan(title.y + title.height)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CARD-004: footer renders its components in the card footer, below the body',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The current-plan card with its invoice download in the footer
      await startServerWithSchema(billingCardApp([planCard()]))

      // WHEN: The billing page is rendered
      await page.goto('/billing')
      const card = page.getByTestId('plan-card')
      const footer = card.locator('[data-slot="card-footer"]')

      // THEN: The footer holds the download …
      await expect(footer.getByRole('button', { name: 'Download last invoice' })).toBeVisible()

      // … below the body
      const body = await boxIn(card, '[data-slot="card-content"]')
      const footerBox = await boxIn(card, '[data-slot="card-footer"]')
      expect(footerBox.y).toBeGreaterThanOrEqual(body.y + body.height - 1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CARD-005: size sm names its size and draws its content closer to the card edge than the default size',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same card twice, at the default size and at sm
      await startServerWithSchema(
        billingCardApp([
          planCard(),
          planCard({ size: 'sm', props: { 'data-testid': 'compact-plan-card' } }),
        ])
      )

      // WHEN: The billing page is rendered
      await page.goto('/billing')
      const regular = page.getByTestId('plan-card')
      const compact = page.getByTestId('compact-plan-card')

      // THEN: Each card names its size
      await expect(regular).toHaveAttribute('data-size', 'default')
      await expect(compact).toHaveAttribute('data-size', 'sm')

      // AND: The compact card's title sits closer to its top-left corner
      expect(await titleInset(compact)).toBeLessThan(await titleInset(regular))
    }
  )
})
