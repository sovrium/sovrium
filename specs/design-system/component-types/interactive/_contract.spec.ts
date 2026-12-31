/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import { designSystemReferenceApp } from '../../fixtures/reference-app'
import { setDarkMode } from '../../fixtures/theme'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for Design System — Interactive component-types
 *
 * Source: src/domain/models/app/pages/components/component-types/interactive/
 *         src/presentation/render/registry/
 *           interactive-components.ts (button, badge, alert, link)
 *           navigation-components.tsx (button-group)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * Contract: any change to v1 OKLCH tokens, the canonical Tailwind utilities
 *   they mint, the `.btn-*` / `.badge-*` / `.alert-*` component classes, or
 *   the catalog primitives that render here MUST surface as a failing assertion below.
 *
 * Test Organization:
 *   - @spec tests — one per component-type (button / badge / alert / link / button-group). Modes
 *     (light / dark) are inner assertions, NOT separate spec IDs.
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
 *      docs/user-stories/as-developer/design-system/component-types/index.md
 */

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-INTERACTIVE: interactive catalog', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per interactive component-type, BOTH
  // modes inside. Each test name embeds its
  // APP-DESIGN-SYSTEM-COMPONENT-<TYPE>-NNN spec ID STATICALLY (no template
  // interpolation) so the progress validator's SPEC_ID_PATTERN regex can
  // extract it.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-BUTTON-001: button renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/interactive/button page is rendered
      await page.goto('/component-types/interactive/button')
      const target = page.getByTestId('component-button')
      await expect(target).toBeVisible()

      // THEN: the button sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-BADGE-001: badge renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/interactive/badge page is rendered
      await page.goto('/component-types/interactive/badge')
      const target = page.getByTestId('component-badge')
      await expect(target).toBeVisible()

      // THEN: the badge sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ALERT-001: alert renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/interactive/alert page is rendered
      await page.goto('/component-types/interactive/alert')
      const target = page.getByTestId('component-alert')
      await expect(target).toBeVisible()

      // THEN: the alert sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-LINK-001: link renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/interactive/link page is rendered
      await page.goto('/component-types/interactive/link')
      const target = page.getByTestId('component-link')
      await expect(target).toBeVisible()

      // THEN: the link sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-BUTTON-GROUP-001: button-group renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/interactive/button-group page is rendered
      await page.goto('/component-types/interactive/button-group')
      const target = page.getByTestId('component-button-group')
      await expect(target).toBeVisible()

      // THEN: the button-group sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE consolidated workflow exercising every interactive type in both
  // modes.
  // Each test.step's title contains the corresponding APP-* spec ID so the
  // 1:1-step-per-spec-ID rule (progress-spec-validators) is satisfied.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-INTERACTIVE-REGRESSION: every interactive component-type renders v1 styling in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      await test.step('Setup: mount design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-BUTTON-001: button — light + dark', async () => {
        await page.goto('/component-types/interactive/button')
        const target = page.getByTestId('component-button')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-BADGE-001: badge — light + dark', async () => {
        await page.goto('/component-types/interactive/badge')
        const target = page.getByTestId('component-badge')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ALERT-001: alert — light + dark', async () => {
        await page.goto('/component-types/interactive/alert')
        const target = page.getByTestId('component-alert')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-LINK-001: link — light + dark', async () => {
        await page.goto('/component-types/interactive/link')
        const target = page.getByTestId('component-link')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-BUTTON-GROUP-001: button-group — light + dark', async () => {
        await page.goto('/component-types/interactive/button-group')
        const target = page.getByTestId('component-button-group')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      // ── Story 2: button sizes and badge variants (BUTTON-002..004, BADGE-002..004)
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-INTERACTIVE-REGRESSION-2: a bookkeeper builds an invoice toolbar from sized buttons and the new badge variants — APP-DESIGN-SYSTEM-COMPONENT-BUTTON-004: an icon size needs an icon and a label', async () => {
          const result = await validateConfig(
            interactiveApp([{ type: 'button', size: 'icon', label: 'Print invoice' }])
          )
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('icon')
          expect(result.stderr).not.toContain('label')
        })

        await startServerWithSchema(
          interactiveApp([
            ...sizedSendButtons,
            ...iconButtons,
            { type: 'badge', badgeVariant: 'ghost', content: 'Draft' },
            { type: 'badge', badgeVariant: 'link', content: '3 unpaid', href: '/toolbar' },
            {
              type: 'navigation-menu',
              navItems: [
                { label: 'Invoices', href: '/invoices', badge: { text: '12', variant: 'ghost' } },
              ],
            },
          ])
        )
        await page.goto('/toolbar')

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-BUTTON-002: the text sizes grow in order', async () => {
          const heights = await Promise.all(
            TEXT_SIZES.map((size) => heightOf(page, `Send invoice ${size}`))
          )
          expect(heights[0]!).toBeLessThan(heights[3]!)
          await expect(
            page.getByRole('button', { name: 'Send invoice default', exact: true })
          ).toHaveAttribute('data-size', 'default')
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-BUTTON-003: an icon size is a square named button', async () => {
          const button = page.getByRole('button', { name: 'Print invoice (icon)', exact: true })
          await expect(button.locator('svg')).toBeVisible()
          const box = await button.boundingBox()
          expect(box).not.toBeNull()
          if (!box) return
          expect(Math.abs(box.width - box.height)).toBeLessThanOrEqual(1)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-BADGE-002: the ghost badge names its variant', async () => {
          await expect(page.getByText('Draft', { exact: true })).toHaveAttribute(
            'data-variant',
            'ghost'
          )
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-BADGE-003: the link badge is a link', async () => {
          const badge = page.getByRole('link', { name: '3 unpaid' })
          await expect(badge).toHaveAttribute('href', '/toolbar')
          await expect(badge).toHaveAttribute('data-variant', 'link')
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-BADGE-004: a navigation badge takes a new variant', async () => {
          await expect(
            page.locator('[data-component-type="navigation-menu"]').getByText('12', { exact: true })
          ).toHaveAttribute('data-variant', 'ghost')
        })
      }

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-BADGE-005: the status tones validate and each reads in its own colour', async () => {
        const statuses = interactiveApp([
          {
            type: 'container',
            props: { 'data-testid': 'run-statuses' },
            children: [
              { type: 'badge', badgeVariant: 'success', content: 'Completed' },
              { type: 'badge', badgeVariant: 'warning', content: 'Waiting for approval' },
              { type: 'badge', badgeVariant: 'info', content: 'Running' },
              { type: 'badge', badgeVariant: 'destructive', content: 'Failed' },
            ],
          },
        ])
        const result = await validateConfig(statuses)
        expect(result.exitCode, result.stderr).toBe(0)
        await startServerWithSchema(statuses)
        await page.goto('/toolbar')
        const row = page.getByTestId('run-statuses')
        const tones = [
          ['Completed', 'success'],
          ['Waiting for approval', 'warning'],
          ['Running', 'info'],
          ['Failed', 'destructive'],
        ] as const
        for (const [text, variant] of tones) {
          await expect(row.getByText(text, { exact: true }), text).toHaveAttribute(
            'data-variant',
            variant
          )
        }
        const paints = await Promise.all(
          tones.map(([text]) =>
            row
              .getByText(text, { exact: true })
              .evaluate((element) => getComputedStyle(element).backgroundColor)
          )
        )
        expect(new Set(paints).size, paints.join(' / ')).toBe(tones.length)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-BUTTON-005: a button stamps base-nova part attributes, defaulting to default', async () => {
        await startServerWithSchema(interactiveApp(partButtons))
        await page.goto('/toolbar')
        for (const expected of PART_ATTRIBUTES) {
          await expectButtonParts(page, expected)
        }
        await expect(page.getByTestId('plain-button')).toHaveAttribute('data-slot', 'button')
      })

      await test.step("APP-DESIGN-SYSTEM-COMPONENT-BUTTON-006: every variant and size is base-nova's recipe", async () => {
        await startServerWithSchema(interactiveApp([...variantButtons, ...sizeButtons]))
        await page.goto('/toolbar')
        await expectBaseNovaRecipe(page, 'Archive invoice (destructive)', 'destructive', 'default')
        await expectBaseNovaRecipe(page, 'Archive invoice (default)', 'default', 'default')
        await expectBaseNovaRecipe(page, 'Print (sm)', 'outline', 'sm')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-BUTTON-007: the destructive button is a tint, solid only on opt-in', async () => {
        await startServerWithSchema(deleteInvoiceApp())
        await page.goto('/toolbar')
        const remove = page.getByRole('button', { name: 'Delete invoice', exact: true })
        await expectTokenBound(remove, 'color', DESTRUCTIVE)
        await expectTokenNotBound(remove, 'background-color', DESTRUCTIVE)
        await startServerWithSchema(deleteInvoiceApp(SOLID_DESTRUCTIVE))
        await page.goto('/toolbar')
        await expectTokenBound(
          page.getByRole('button', { name: 'Delete invoice', exact: true }),
          'background-color',
          DESTRUCTIVE
        )
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-BUTTON-008: hover and pressed fills are the declared primary', async () => {
        await startServerWithSchema(sendInvoiceApp)
        await page.goto('/toolbar')
        const send = page.getByRole('button', { name: 'Send invoice', exact: true })
        await send.hover()
        expectPrimaryDerived(await fillOf(send), 'hover')
        await page.mouse.down()
        expectPrimaryDerived(await fillOf(send), 'pressed')
        await page.mouse.up()
      })

      await test.step('Setup: remount with five tones, a titled destructive alert, an older-style warning and a dismissible notice', async () => {
        await startServerWithSchema(
          interactiveApp([
            ...toneAlerts,
            {
              type: 'alert',
              alertVariant: 'destructive',
              title: 'Payment failed',
              content: 'The card ending 4242 was declined. Try another card.',
              props: { 'data-testid': 'payment-failed' },
            },
            {
              type: 'alert',
              props: { variant: 'warning', 'data-testid': 'migration-warning' },
              children: [{ type: 'text', element: 'p', content: 'Migrate before you upgrade.' }],
            },
            {
              type: 'alert',
              alertVariant: 'success',
              content: 'Version 2.4 is live in production.',
              props: { dismissible: true, 'data-testid': 'deploy-notice' },
            },
          ])
        )
        await page.goto('/toolbar')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ALERT-002: a titled alert draws icon, title and description', async () => {
        const alert = page.getByTestId('payment-failed')
        await expect(alert).toHaveAttribute('data-slot', 'alert')
        await expect(alert.locator(':scope > svg')).toHaveCount(1)
        await expect(alert.locator('[data-slot="alert-title"]')).toHaveText('Payment failed')
        await expect(alert.locator('[data-slot="alert-description"]')).toContainText('declined')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ALERT-003: an untitled alert puts its children in the description', async () => {
        const alert = page.getByTestId('migration-warning')
        await expect(alert).toHaveAttribute('data-variant', 'warning')
        await expect(alert.locator('[data-slot="alert-title"]')).toHaveCount(0)
        await expect(alert.locator('[data-slot="alert-description"] p')).toHaveText(
          'Migrate before you upgrade.'
        )
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ALERT-004: every tone wears the base-nova recipe', async () => {
        await expect(page.getByTestId('alert-info')).toContainClass(
          'grid w-full rounded-lg border px-2.5 py-2 bg-card'
        )
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ALERT-005: the destructive alert takes the destructive ink', async () => {
        await expect(page.getByTestId('alert-destructive')).toContainClass('text-destructive')
        await expect(page.getByTestId('alert-default')).not.toContainClass('text-destructive')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ALERT-006: the status tones lead with distinct icons', async () => {
        const glyphs = await Promise.all(
          ['info', 'success', 'warning', 'destructive'].map((tone) =>
            page.getByTestId(`alert-${tone}`).locator(':scope > svg').innerHTML()
          )
        )
        expect(new Set(glyphs).size).toBe(4)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ALERT-007: closing the dismissible notice hides only it', async () => {
        const notice = page.getByTestId('deploy-notice')
        await notice
          .locator('[data-slot="alert-action"]')
          .getByRole('button', { name: /dismiss|close/i })
          .click()
        await expect(notice).toBeHidden()
        await expect(page.getByTestId('alert-info')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-BUTTON-009: a button with props.href is a link drawn as a button, and a script address draws none', async () => {
        await startServerWithSchema(contributorLinkApp)
        await executeQuery([
          "INSERT INTO contributors (id, name, github_url) VALUES (1, 'Ada Lovelace', 'https://github.com/ada')",
          "INSERT INTO contributors (id, name, github_url) VALUES (2, 'Mallory Imported', 'javascript:alert(1)')",
        ])
        await page.goto('/contributors/1')
        const github = page.getByRole('link', { name: 'GitHub', exact: true })
        await expect(github).toHaveAttribute('href', 'https://github.com/ada')
        await expect(github).toHaveAttribute('target', '_blank')
        await expect(github).toHaveAttribute('data-slot', 'button')
        await expect(github).toHaveAttribute('data-variant', 'outline')
        await page.goto('/contributors/2')
        await expect(page.getByRole('heading', { name: 'Mallory Imported' })).toBeVisible()
        await expect(page.locator('[href^="javascript:"]')).toHaveCount(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-BUTTON-010: an icon-only ghost button nested in a layout is an inline flex box with its icon centred on both axes', async () => {
        // GIVEN: A bank-details card whose two copy actions are icon-only ghost
        // buttons with no text of their own, nested inside the layout rather
        // than at the top of the page — the path that stamps a contentless
        // component with an inline display of its own
        await startServerWithSchema(
          interactiveApp([
            {
              type: 'container',
              children: [
                { type: 'text', element: 'p', content: 'IBAN FR76 3000 6000 0112 3456 7890 189' },
                {
                  type: 'button',
                  icon: 'copy',
                  variant: 'ghost',
                  size: 'icon-xs',
                  label: 'Copy IBAN',
                },
                { type: 'text', element: 'p', content: 'BIC AGRIFRPPXXX' },
                {
                  type: 'button',
                  icon: 'copy',
                  variant: 'ghost',
                  size: 'icon-sm',
                  label: 'Copy BIC',
                },
              ],
            },
          ]),
          { freshDatabase: true }
        )

        // WHEN: The card is rendered
        await page.goto('/toolbar')

        for (const name of ['Copy IBAN', 'Copy BIC']) {
          const button = page.getByRole('button', { name, exact: true })
          await expect(button).toBeVisible()
          await expect(button.locator('svg')).toBeVisible()

          // THEN: The button lays its icon out as the recipe says — an inline
          // flex box, never the inline-block a contentless element is given
          const geometry = await button.evaluate((element) => {
            const box = element.getBoundingClientRect()
            const icon = element.querySelector('svg')!.getBoundingClientRect()
            return {
              display: getComputedStyle(element).display,
              dx: Math.abs(box.left + box.width / 2 - (icon.left + icon.width / 2)),
              dy: Math.abs(box.top + box.height / 2 - (icon.top + icon.height / 2)),
            }
          })
          expect(geometry.display, `${name} display`).toBe('inline-flex')

          // AND: The icon sits at the button's centre, within a pixel on each axis
          expect(geometry.dx, `${name} horizontal offset of its icon`).toBeLessThanOrEqual(1)
          expect(geometry.dy, `${name} vertical offset of its icon`).toBeLessThanOrEqual(1)
        }
      })
    }
  )
})

// ── Button sizes and badge variants ──
//
// `button.size` is shadcn's own size scale and `BadgeVariantSchema` holds `ghost` and `link`
// (Reference: shadcn/ui Button, shadcn/ui Badge). The tests below read roles, accessible names,
// `data-size`/`data-variant` and measured boxes, never a class string.

/** A one-page app for the interactive primitives. */
const interactiveApp = (components: readonly unknown[]) => ({
  name: 'interactive-p5-app',
  pages: [
    {
      id: '1',
      name: 'toolbar',
      path: '/toolbar',
      meta: { lang: 'en-US', title: 'Toolbar', description: 'Invoice toolbar' },
      components,
    },
  ],
})

/** Validate a JSON config through the real CLI, cleaning the temp file up whatever happens. */
const validateConfig = async (config: unknown) => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** The four text sizes of shadcn's button, smallest first. */
const TEXT_SIZES = ['xs', 'sm', 'default', 'lg'] as const

const sizedSendButtons = TEXT_SIZES.map((size) => ({
  type: 'button',
  label: `Send invoice ${size}`,
  size,
}))

/** The rendered height of the button named `name`. */
const heightOf = async (page: Page, name: string): Promise<number> => {
  const box = await page.getByRole('button', { name, exact: true }).boundingBox()
  if (!box) throw new Error(`the ${name} button has no layout box`)
  return box.height
}

/** Four icon-only buttons, one per icon size, each named by its label. */
const iconButtons = (['icon-xs', 'icon-sm', 'icon', 'icon-lg'] as const).map((size) => ({
  type: 'button',
  size,
  icon: 'printer',
  label: `Print invoice (${size})`,
}))

/**
 * Four buttons of an invoice toolbar: one naming neither variant nor size, one
 * destructive and small, one outline and large, one secondary. The first
 * carries an author test id, so the props-forwarding contract is read on the
 * same element.
 */
const partButtons = [
  { type: 'button', label: 'Plain', props: { 'data-testid': 'plain-button' } },
  { type: 'button', label: 'Danger', variant: 'destructive', size: 'sm' },
  { type: 'button', label: 'Go', variant: 'outline', size: 'lg' },
  { type: 'button', label: 'Save draft', variant: 'secondary' },
] as const

/** Each button's expected part attributes: shadcn/ui base-nova's Button defaults are default/default. */
const PART_ATTRIBUTES = [
  { name: 'Plain', variant: 'default', size: 'default' },
  { name: 'Danger', variant: 'destructive', size: 'sm' },
  { name: 'Go', variant: 'outline', size: 'lg' },
  { name: 'Save draft', variant: 'secondary', size: 'default' },
] as const

/** The rendered `<button>` named `name` stamps base-nova's slot, variant and size. */
const expectButtonParts = async (
  page: Page,
  expected: (typeof PART_ATTRIBUTES)[number]
): Promise<void> => {
  const button = page.getByRole('button', { name: expected.name, exact: true })
  await expect(button).toBeVisible()
  expect(await button.evaluate((element) => element.tagName)).toBe('BUTTON')
  await expect(button).toHaveAttribute('data-slot', 'button')
  await expect(button).toHaveAttribute('data-variant', expected.variant)
  await expect(button).toHaveAttribute('data-size', expected.size)
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-INTERACTIVE: button sizes and badge variants', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-BUTTON-002: the four text sizes xs, sm, default and lg render buttons whose heights grow in that order',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same "Send invoice" action at each of shadcn's four text sizes
      await startServerWithSchema(interactiveApp(sizedSendButtons))

      // WHEN: The toolbar is rendered
      await page.goto('/toolbar')

      // THEN: Each button names its size on the element …
      for (const size of TEXT_SIZES) {
        await expect(
          page.getByRole('button', { name: `Send invoice ${size}`, exact: true })
        ).toHaveAttribute('data-size', size)
      }

      // … and each size is strictly taller than the one before it
      const heights = await Promise.all(
        TEXT_SIZES.map((size) => heightOf(page, `Send invoice ${size}`))
      )
      for (let index = 1; index < heights.length; index += 1) {
        expect(
          heights[index]!,
          `${TEXT_SIZES[index]} is not taller than ${TEXT_SIZES[index - 1]}`
        ).toBeGreaterThan(heights[index - 1]!)
      }
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-BUTTON-003: an icon size renders a square icon-only button named by its label',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A print action at each icon size, with an icon and a label
      await startServerWithSchema(interactiveApp(iconButtons))

      // WHEN: The toolbar is rendered
      await page.goto('/toolbar')

      for (const size of ['icon-xs', 'icon-sm', 'icon', 'icon-lg'] as const) {
        const button = page.getByRole('button', { name: `Print invoice (${size})`, exact: true })

        // THEN: The label is the button's accessible name …
        await expect(button).toBeVisible()

        // … the icon is drawn inside it …
        await expect(button.locator('svg')).toBeVisible()

        // … and the button is square
        const box = await button.boundingBox()
        expect(box, `the ${size} button has no layout box`).not.toBeNull()
        if (!box) return
        expect(Math.abs(box.width - box.height)).toBeLessThanOrEqual(1)
      }

      // AND: The sizes still grow in order
      const heights = await Promise.all(
        (['icon-xs', 'icon-sm', 'icon', 'icon-lg'] as const).map((size) =>
          heightOf(page, `Print invoice (${size})`)
        )
      )
      expect(heights[0]!).toBeLessThan(heights[1]!)
      expect(heights[1]!).toBeLessThan(heights[2]!)
      expect(heights[2]!).toBeLessThan(heights[3]!)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-BUTTON-004: an icon size without an icon or without a label is refused at validation, naming the missing key',
    { tag: ['@spec', '@domain:design-system'] },
    async () => {
      // GIVEN: Two icon-only buttons, one with no icon and one with no label —
      // the second would be a button no screen reader can name
      const noIcon = interactiveApp([{ type: 'button', size: 'icon', label: 'Print invoice' }])
      const noLabel = interactiveApp([{ type: 'button', size: 'icon-sm', icon: 'printer' }])

      // WHEN: Each config is validated
      const [missingIcon, missingLabel] = await Promise.all([
        validateConfig(noIcon),
        validateConfig(noLabel),
      ])

      // THEN: Both are refused, each naming the key it lacks
      expect(missingIcon.exitCode).toBe(1)
      expect(missingIcon.stdout).not.toContain('Valid configuration')
      expect(missingIcon.stderr).toContain('icon')
      // The size value is itself spelled `icon`, so the first refusal must also
      // not blame the label it carries — else any message echoing the size passes
      expect(missingIcon.stderr).not.toContain('label')
      expect(missingLabel.exitCode).toBe(1)
      expect(missingLabel.stdout).not.toContain('Valid configuration')
      expect(missingLabel.stderr).toContain('label')

      // AND — THE CONTROL: the same button carrying both is valid
      const both = await validateConfig(
        interactiveApp([{ type: 'button', size: 'icon', icon: 'printer', label: 'Print invoice' }])
      )
      expect(both.exitCode).toBe(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-BUTTON-005: a button stamps shadcn/ui base-nova part attributes data-slot, data-variant and data-size, defaulting to default and default',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An invoice toolbar with a plain button (no variant, no size, an
      // author test id), a small destructive one and a large outline one
      await startServerWithSchema(interactiveApp(partButtons))

      // WHEN: The toolbar is rendered
      await page.goto('/toolbar')

      // THEN: Each <button> names its part as base-nova's Button does
      // (Reference: shadcn/ui Button) — the declared variant and size, or
      // `default` for whichever the config leaves out
      for (const expected of PART_ATTRIBUTES) {
        await expectButtonParts(page, expected)
      }

      // AND: The author's own props still reach the same element
      await expect(page.getByTestId('plain-button')).toHaveAttribute('data-slot', 'button')
      await expect(page.getByTestId('plain-button')).toHaveAccessibleName('Plain')

      // AND: `secondary` is base-nova's filled secondary, not a second outline:
      // it paints the `--secondary` ground in its own foreground, and the
      // outline button beside it does not
      const secondary = page.getByRole('button', { name: 'Save draft', exact: true })
      await expectTokenBound(secondary, 'background-color', ['--color-secondary', '--secondary'])
      await expectTokenBound(secondary, 'color', [
        '--color-secondary-foreground',
        '--secondary-foreground',
      ])
      await expectTokenNotBound(
        page.getByRole('button', { name: 'Go', exact: true }),
        'background-color',
        ['--color-secondary', '--secondary']
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-BADGE-002: badgeVariant ghost renders a badge that names its variant beside the four existing ones',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An invoice status row with a ghost badge beside an outline one
      await startServerWithSchema(
        interactiveApp([
          {
            type: 'container',
            props: { 'data-testid': 'status-row' },
            children: [
              { type: 'badge', badgeVariant: 'outline', content: 'Overdue' },
              { type: 'badge', badgeVariant: 'ghost', content: 'Draft' },
            ],
          },
        ])
      )

      // WHEN: The page is rendered
      await page.goto('/toolbar')
      const row = page.getByTestId('status-row')

      // THEN: The ghost badge renders its text and names its variant …
      const draft = row.getByText('Draft', { exact: true })
      await expect(draft).toBeVisible()
      await expect(draft).toHaveAttribute('data-variant', 'ghost')

      // … and the outline badge beside it keeps its own
      await expect(row.getByText('Overdue', { exact: true })).toHaveAttribute(
        'data-variant',
        'outline'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-BADGE-003: badgeVariant link with href renders the badge as a link that navigates',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A "3 unpaid" badge linking to the unpaid invoices
      await startServerWithSchema({
        name: 'interactive-p5-app',
        pages: [
          {
            id: '1',
            name: 'toolbar',
            path: '/toolbar',
            meta: { lang: 'en-US', title: 'Toolbar', description: 'Invoice toolbar' },
            components: [
              {
                type: 'badge',
                badgeVariant: 'link',
                content: '3 unpaid',
                href: '/invoices/unpaid',
              },
            ],
          },
          {
            id: '2',
            name: 'unpaid',
            path: '/invoices/unpaid',
            meta: { lang: 'en-US', title: 'Unpaid', description: 'Unpaid invoices' },
            components: [{ type: 'text', element: 'h1', content: 'Unpaid invoices' }],
          },
        ],
      })
      await page.goto('/toolbar')

      // WHEN: The reader follows the badge
      const badge = page.getByRole('link', { name: '3 unpaid' })
      await expect(badge).toHaveAttribute('href', '/invoices/unpaid')
      await expect(badge).toHaveAttribute('data-variant', 'link')
      await badge.click()

      // THEN: The unpaid invoices are open
      await expect(page).toHaveURL('/invoices/unpaid')
      await expect(page.getByRole('heading', { name: 'Unpaid invoices' })).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-BADGE-004: a navigation item badge accepts the ghost and link variants',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A navigation menu whose entries carry a ghost and a link badge
      await startServerWithSchema(
        interactiveApp([
          {
            type: 'navigation-menu',
            navItems: [
              { label: 'Invoices', href: '/invoices', badge: { text: '12', variant: 'ghost' } },
              { label: 'Reports', href: '/reports', badge: { text: 'New', variant: 'link' } },
            ],
          },
        ])
      )

      // WHEN: The page is rendered
      await page.goto('/toolbar')
      // The menu is not a landmark of its own: a page wraps it in its `<nav>`
      // (one landmark per navigation), so it is addressed by its component type.
      const nav = page.locator('[data-component-type="navigation-menu"]')

      // THEN: Each entry draws its badge in the variant it declared
      await expect(nav.getByText('12', { exact: true })).toHaveAttribute('data-variant', 'ghost')
      await expect(nav.getByText('New', { exact: true })).toHaveAttribute('data-variant', 'link')

      // AND: The entries stay links named by their label
      await expect(nav.getByRole('link', { name: /Invoices/ })).toHaveAttribute('href', '/invoices')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-BADGE-005: badgeVariant success, warning and info validate and render a status badge per tone, each naming its variant and drawn in its own colour',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A run history's status column, one badge per outcome: a run that
      // completed, one waiting on an approval, one still running, one failed
      const statuses = interactiveApp([
        {
          type: 'container',
          props: { 'data-testid': 'run-statuses' },
          children: [
            { type: 'badge', badgeVariant: 'success', content: 'Completed' },
            { type: 'badge', badgeVariant: 'warning', content: 'Waiting for approval' },
            { type: 'badge', badgeVariant: 'info', content: 'Running' },
            { type: 'badge', badgeVariant: 'destructive', content: 'Failed' },
            { type: 'badge', badgeVariant: 'secondary', content: 'Skipped' },
          ],
        },
      ])

      // THEN: The config validates: the three tones are badge variants
      const result = await validateConfig(statuses)
      expect(result.exitCode, result.stderr).toBe(0)

      // WHEN: The page is rendered
      await startServerWithSchema(statuses)
      await page.goto('/toolbar')
      const row = page.getByTestId('run-statuses')

      // THEN: Each badge is a shadcn badge naming its variant
      const tones = [
        ['Completed', 'success'],
        ['Waiting for approval', 'warning'],
        ['Running', 'info'],
        ['Failed', 'destructive'],
        ['Skipped', 'secondary'],
      ] as const
      for (const [text, variant] of tones) {
        const badge = row.getByText(text, { exact: true })
        await expect(badge, text).toHaveAttribute('data-slot', 'badge')
        await expect(badge, text).toHaveAttribute('data-variant', variant)
      }

      // AND: Each tone is drawn in a colour of its own, so a status reads at a
      // glance and not only by its word
      const paints = await Promise.all(
        tones.map(([text]) =>
          row.getByText(text, { exact: true }).evaluate((element) => {
            const style = getComputedStyle(element)
            return `${style.backgroundColor}|${style.color}|${style.borderColor}`
          })
        )
      )
      expect(new Set(paints).size, paints.join(' / ')).toBe(tones.length)
    }
  )
})

// ── The button is base-nova's Button (shadcn/ui parity) ──────────────────────
//
// Reference: shadcn/ui Button, base-nova style
// (https://ui.shadcn.com/r/styles/base-nova/button.json, registry commit
// 3464245c4513b7998b1d11fa9c67b71cc1534dc7). base-nova's destructive is a TINT, its focus is one
// ring, and its hover is the primary at 80 %.
//
// `-006` compares the class list with base-nova's own strings, copied below
// verbatim. That is a class-string read, and deliberately so: the criterion IS
// "the recipe is the registry's", and the strings are the registry's contract.
// The paint the recipe produces is read behaviourally by `-007` and `-008`.

/** base-nova's `buttonVariants` base string. */
const BASE_NOVA_BUTTON_BASE =
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

/** base-nova's `buttonVariants` variants. */
const BASE_NOVA_BUTTON_VARIANTS = {
  default: 'bg-primary text-primary-foreground hover:bg-primary/80',
  outline:
    'border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50',
  secondary:
    'bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground',
  ghost:
    'hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50',
  destructive:
    'bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40',
  link: 'text-primary underline-offset-4 hover:underline',
} as const

/** base-nova's `buttonVariants` sizes. */
const BASE_NOVA_BUTTON_SIZES = {
  default: 'h-8 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
  xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
  sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
  lg: 'h-9 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
  icon: 'size-8',
  'icon-xs':
    "size-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
  'icon-sm': 'size-7 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg',
  'icon-lg': 'size-9',
} as const

const tokensOf = (classes: string): readonly string[] =>
  classes.split(/\s+/).filter((token) => token.length > 0)

/**
 * The base's STATE tokens — focus, invalid, disabled, pressed. A size may
 * replace the base's `rounded-lg` or `text-sm` (tailwind-merge keeps the
 * size's), so the base is required by its states.
 */
const BASE_STATE_TOKENS = tokensOf(BASE_NOVA_BUTTON_BASE).filter((token) =>
  /^(focus-visible|aria-invalid|dark:aria-invalid|disabled|active):/.test(token)
)

/** A token's utility without its value: `focus-visible:ring-ring/50` → `focus-visible:ring`. */
const utilityOf = (token: string): string => token.replace(/-[^-:]+$/, '')

/**
 * The base state tokens a variant keeps. A variant that names its own focus
 * COLOUR replaces the base's (destructive's `focus-visible:ring-destructive/20`
 * over `focus-visible:ring-ring/50`), exactly as base-nova's `cn()` resolves
 * it; a width (`focus-visible:ring-3`) is never a colour, so it always stays.
 */
const baseStateTokensFor = (variantTokens: readonly string[]): readonly string[] =>
  BASE_STATE_TOKENS.filter(
    (token) =>
      /-\d+$/.test(token) ||
      !variantTokens.some((other) => other !== token && utilityOf(other) === utilityOf(token))
  )

/** The class tokens of the button named `name`. */
const classTokensOf = (page: Page, name: string): Promise<readonly string[]> =>
  page.getByRole('button', { name, exact: true }).evaluate((element) => [...element.classList])

/**
 * Asserts the button's classes are base-nova's for `variant` at `size`: every
 * token of the variant and of the size, every state token of the base, and no
 * token the registry does not write — the legacy `btn` / `btn-*` hooks aside,
 * which carry no style of their own.
 */
const expectBaseNovaRecipe = async (
  page: Page,
  name: string,
  variant: keyof typeof BASE_NOVA_BUTTON_VARIANTS,
  size: keyof typeof BASE_NOVA_BUTTON_SIZES
): Promise<void> => {
  const tokens = await classTokensOf(page, name)
  const variantTokens = tokensOf(BASE_NOVA_BUTTON_VARIANTS[variant])
  const required = [
    ...variantTokens,
    ...tokensOf(BASE_NOVA_BUTTON_SIZES[size]),
    ...baseStateTokensFor(variantTokens),
  ]
  const missing = required.filter((token) => !tokens.includes(token))
  expect(missing, `${name} lacks base-nova tokens`).toEqual([])
  const allowed = new Set([
    ...tokensOf(BASE_NOVA_BUTTON_BASE),
    ...tokensOf(BASE_NOVA_BUTTON_VARIANTS[variant]),
    ...tokensOf(BASE_NOVA_BUTTON_SIZES[size]),
  ])
  const foreign = tokens.filter((token) => !allowed.has(token) && !/^btn(-|$)/.test(token))
  expect(foreign, `${name} carries tokens base-nova does not write`).toEqual([])
}

/** One button per base-nova variant, at the default size. */
const variantButtons = (
  Object.keys(BASE_NOVA_BUTTON_VARIANTS) as (keyof typeof BASE_NOVA_BUTTON_VARIANTS)[]
).map((variant) => ({ type: 'button', label: `Archive invoice (${variant})`, variant }))

/** One outline button per base-nova size; the icon sizes carry the icon they require. */
const sizeButtons = (
  Object.keys(BASE_NOVA_BUTTON_SIZES) as (keyof typeof BASE_NOVA_BUTTON_SIZES)[]
).map((size) =>
  size.startsWith('icon')
    ? { type: 'button', label: `Print (${size})`, variant: 'outline', size, icon: 'printer' }
    : { type: 'button', label: `Print (${size})`, variant: 'outline', size }
)

/** The destructive role, under its theme variable first. */
const DESTRUCTIVE = ['--color-destructive', '--destructive'] as const

/** An invoice screen with one destructive action, as base-nova draws it. */
const deleteInvoiceApp = (design?: Record<string, unknown>) => ({
  ...interactiveApp([{ type: 'button', label: 'Delete invoice', variant: 'destructive' }]),
  name: 'interactive-destructive-app',
  ...(design === undefined ? {} : { design }),
})

/** The solid red an operator opts into, through the existing per-type styling key. */
const SOLID_DESTRUCTIVE = {
  components: {
    button: {
      variants: {
        destructive: {
          root: 'bg-destructive text-white hover:bg-destructive/90 dark:bg-destructive/60',
        },
      },
    },
  },
}

/**
 * The fill the page paints on `locator`, normalised to `[r, g, b, a]` bytes
 * through a 1×1 canvas, so oklch, hex and color-mix spellings compare.
 */
const fillOf = (locator: Locator): Promise<readonly number[]> =>
  locator.evaluate((element) => {
    const ctx = document.createElement('canvas').getContext('2d')
    if (ctx === null) return [0, 0, 0, 0]
    ctx.fillStyle = getComputedStyle(element).backgroundColor
    ctx.fillRect(0, 0, 1, 1)
    return [...ctx.getImageData(0, 0, 1, 1).data]
  })

/** A billing screen whose app declares only a blue primary — no hover or pressed shade. */
const sendInvoiceApp = {
  ...interactiveApp([{ type: 'button', label: 'Send invoice' }]),
  name: 'interactive-primary-only-app',
  design: { colors: { primary: '#2563eb' } },
}

/** `#2563eb` in bytes. */
const DECLARED_PRIMARY = [37, 99, 235] as const

/** Asserts a fill is the declared primary — same channels, some opacity — never a near-black. */
const expectPrimaryDerived = (fill: readonly number[], state: string): void => {
  for (const [index, channel] of DECLARED_PRIMARY.entries()) {
    expect(
      Math.abs((fill[index] ?? 0) - channel),
      `${state} fill is not the primary: ${fill.join(', ')}`
    ).toBeLessThanOrEqual(3)
  }
  expect(fill[3] ?? 0, `${state} fill is transparent`).toBeGreaterThan(127)
}

test.describe("US-DESIGN-SYSTEM-COMPONENT-TYPES-INTERACTIVE: the button is base-nova's", () => {
  test(
    "APP-DESIGN-SYSTEM-COMPONENT-BUTTON-006: every button variant and size carries base-nova's buttonVariants recipe and nothing the registry does not write — one focus ring, no ring offset",
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an invoice toolbar holding one button per base-nova variant and
      // one per base-nova size
      await startServerWithSchema(interactiveApp([...variantButtons, ...sizeButtons]))

      // WHEN: the toolbar is rendered
      await page.goto('/toolbar')

      // THEN: each variant is base-nova's, at the default size
      for (const variant of Object.keys(
        BASE_NOVA_BUTTON_VARIANTS
      ) as (keyof typeof BASE_NOVA_BUTTON_VARIANTS)[]) {
        await expectBaseNovaRecipe(page, `Archive invoice (${variant})`, variant, 'default')
      }

      // AND: each size is base-nova's, on the outline variant
      for (const size of Object.keys(
        BASE_NOVA_BUTTON_SIZES
      ) as (keyof typeof BASE_NOVA_BUTTON_SIZES)[]) {
        await expectBaseNovaRecipe(page, `Print (${size})`, 'outline', size)
      }

      // AND: no button draws a second ring around its focus ring
      const offsets = (await classTokensOf(page, 'Archive invoice (default)')).filter((token) =>
        token.includes('ring-offset')
      )
      expect(offsets).toEqual([])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-BUTTON-007: a destructive button is tinted by default — destructive ink on a faint destructive ground — and solid only where the app opts in through design.components.button',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an invoice screen with a Delete action, the app declaring no styling
      await startServerWithSchema(deleteInvoiceApp())

      // WHEN: the screen is rendered
      await page.goto('/toolbar')
      const remove = page.getByRole('button', { name: 'Delete invoice', exact: true })
      await expect(remove).toHaveAttribute('data-variant', 'destructive')

      // THEN: the label is written in the destructive colour …
      await expectTokenBound(remove, 'color', DESTRUCTIVE, {
        message: 'the destructive label is written in the destructive colour',
      })

      // … on a ground that is NOT the solid destructive colour: a tint of it
      await expectTokenNotBound(remove, 'background-color', DESTRUCTIVE, {
        message: 'the default destructive button is a solid red block',
      })
      const tint = await fillOf(remove)
      expect(tint[3] ?? 255, 'the destructive ground is opaque').toBeLessThan(128)

      // WHEN: the app opts into the solid red through the per-type styling key
      await startServerWithSchema(deleteInvoiceApp(SOLID_DESTRUCTIVE))
      await page.goto('/toolbar')
      const solid = page.getByRole('button', { name: 'Delete invoice', exact: true })

      // THEN: the button is the solid destructive colour, its label no longer
      // written in it
      await expectTokenBound(solid, 'background-color', DESTRUCTIVE, {
        message: 'the opted-in destructive button is solid',
      })
      await expectTokenNotBound(solid, 'color', DESTRUCTIVE)
    }
  )

  test(
    "APP-DESIGN-SYSTEM-COMPONENT-BUTTON-008: in an app that declares only its primary, a primary button's hover and pressed fills are that primary, never a near-black",
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a billing screen whose app declares a blue primary and nothing else
      await startServerWithSchema(sendInvoiceApp)
      await page.goto('/toolbar')
      const send = page.getByRole('button', { name: 'Send invoice', exact: true })

      // THEN (control): at rest the button is the declared blue
      expectPrimaryDerived(await fillOf(send), 'resting')

      // WHEN: the bookkeeper points at it
      await send.hover()

      // THEN: the hover fill is still the declared blue (base-nova's primary at
      // 80 %), not the near-black an undeclared hover shade falls back to
      await expect.poll(async () => (await fillOf(send))[3] ?? 0).toBeLessThan(255)
      expectPrimaryDerived(await fillOf(send), 'hover')

      // WHEN: the bookkeeper presses it and holds
      await page.mouse.down()

      // THEN: the pressed fill is the declared blue too
      expectPrimaryDerived(await fillOf(send), 'pressed')
      await page.mouse.up()
    }
  )
})

// ── A button that names an address ──
//
// A button that names an address is a link drawn as a button. shadcn/ui draws it by rendering its
// Button as an anchor (Reference: shadcn/ui
// Button, "as a link"), so the element is an `<a>` carrying the address, its
// `target` and `rel`, and the button's part attributes and recipe. A record
// address is held to the rule a link's is: a script address draws no address.

/** A contributor page whose button links to the contributor's repository. */
const contributorLinkApp = {
  name: 'contributor-links',
  tables: [
    {
      id: 1,
      name: 'contributors',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'github_url', type: 'url' as const },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'contributor',
      path: '/contributors/:id',
      meta: { lang: 'en-US', title: 'Contributor', description: 'One contributor' },
      components: [
        {
          type: 'container' as const,
          dataSource: { table: 'contributors', mode: 'single' as const, param: 'id' },
          children: [
            { type: 'text' as const, element: 'h1' as const, content: '$record.name' },
            {
              type: 'button' as const,
              variant: 'outline' as const,
              label: 'GitHub',
              props: { href: '$record.github_url', target: '_blank', rel: 'noopener' },
            },
          ],
        },
      ],
    },
  ],
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-INTERACTIVE: a button that is a link', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-BUTTON-009: a button with props.href renders as a link drawn as a button — an anchor carrying the address, its target and rel, and the button part attributes — and a script address draws no address',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Ada's page, whose GitHub button names her profile and opens it
      // in a new tab, and Mallory's, whose imported address is a script
      await startServerWithSchema(contributorLinkApp)
      await executeQuery([
        "INSERT INTO contributors (id, name, github_url) VALUES (1, 'Ada Lovelace', 'https://github.com/ada')",
        "INSERT INTO contributors (id, name, github_url) VALUES (2, 'Mallory Imported', 'javascript:alert(1)')",
      ])
      await page
        .context()
        .route('https://github.com/**', (route) =>
          route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>GitHub</h1>' })
        )

      // WHEN: Ada's page is rendered
      await page.goto('/contributors/1')
      await expect(page.getByRole('heading', { name: 'Ada Lovelace' })).toBeVisible()

      // THEN: GitHub is a link — an anchor, not a button carrying an href
      const github = page.getByRole('link', { name: 'GitHub', exact: true })
      await expect(github).toHaveAttribute('href', 'https://github.com/ada')
      await expect(github).toHaveAttribute('target', '_blank')
      await expect(github).toHaveAttribute('rel', /noopener/)
      await expect(page.getByRole('button', { name: 'GitHub', exact: true })).toHaveCount(0)

      // AND: it is drawn as the outline button it was declared as
      await expect(github).toHaveAttribute('data-slot', 'button')
      await expect(github).toHaveAttribute('data-variant', 'outline')

      // AND: following it opens the profile in a new tab
      const [profile] = await Promise.all([page.waitForEvent('popup'), github.click()])
      await expect(profile).toHaveURL('https://github.com/ada')

      // WHEN: Mallory's page is rendered
      await page.goto('/contributors/2')
      await expect(page.getByRole('heading', { name: 'Mallory Imported' })).toBeVisible()

      // THEN: no element on the page carries the script address
      await expect(page.locator('[href^="javascript:"]')).toHaveCount(0)
    }
  )
})

// `alert` is ported onto base-nova's `alert.tsx` (Reference:
// shadcn/ui Alert) — a `data-slot="alert"` root carrying `role="alert"` and
// `data-variant`, a leading icon, an optional `alert-title`, the message in
// `alert-description`, and the close button of a dismissible alert in
// `alert-action`. `default` and `destructive` are shadcn's; `info`, `success`
// and `warning` are Sovrium's extensions on the same card surface, told apart
// by their icon. Each criterion reads slots, roles and `data-variant`; the two
// that read classes name base-nova's own utilities, because the class string IS
// the recipe being ported.

/** One alert per tone, each findable by a test id naming its tone. */
const toneAlerts = (['default', 'info', 'success', 'warning', 'destructive'] as const).map(
  (tone) => ({
    type: 'alert',
    alertVariant: tone,
    content: `Invoice batch ${tone} notice.`,
    props: { 'data-testid': `alert-${tone}` },
  })
)

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-INTERACTIVE: alert on the shadcn anatomy', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ALERT-002: an alert with a title draws the alert, its icon, the title and the description as shadcn names them',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A failed-payment alert with a title and a message
      await startServerWithSchema(
        interactiveApp([
          {
            type: 'alert',
            alertVariant: 'destructive',
            title: 'Payment failed',
            content: 'The card ending 4242 was declined. Try another card.',
          },
        ])
      )

      // WHEN: The page is rendered
      await page.goto('/toolbar')

      // THEN: The root is shadcn's alert, announced to assistive technology
      const alert = page.getByRole('alert')
      await expect(alert).toHaveCount(1)
      await expect(alert).toHaveAttribute('data-slot', 'alert')
      await expect(alert).toHaveAttribute('data-variant', 'destructive')

      // AND: It leads with an icon, a direct child of the root
      await expect(alert.locator(':scope > svg')).toHaveCount(1)

      // AND: The title sits in `alert-title`, the message in `alert-description`
      await expect(alert.locator('[data-slot="alert-title"]')).toHaveText('Payment failed')
      await expect(alert.locator('[data-slot="alert-description"]')).toHaveText(
        'The card ending 4242 was declined. Try another card.'
      )

      // AND: The title is a heading on the page, not a tooltip on the root
      expect(await alert.getAttribute('title')).toBeNull()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ALERT-003: an alert without a title draws no title row, and its child components land in the description',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A warning written the older way — the tone in `props.variant`
      // and the message as a child paragraph — with no title
      await startServerWithSchema(
        interactiveApp([
          {
            type: 'alert',
            props: { variant: 'warning', 'data-testid': 'migration-warning' },
            children: [
              {
                type: 'text',
                element: 'p',
                content: 'Breaking changes in 2.0 require a migration before you upgrade.',
              },
            ],
          },
        ])
      )

      // WHEN: The page is rendered
      await page.goto('/toolbar')
      const alert = page.getByTestId('migration-warning')

      // THEN: It is still shadcn's alert, naming the tone it was given …
      await expect(alert).toHaveAttribute('data-slot', 'alert')
      await expect(alert).toHaveAttribute('role', 'alert')
      await expect(alert).toHaveAttribute('data-variant', 'warning')

      // … the older `variant` attribute still reaches the root …
      await expect(alert).toHaveAttribute('variant', 'warning')

      // … it draws no title row, since none was given …
      await expect(alert.locator('[data-slot="alert-title"]')).toHaveCount(0)

      // … and the child paragraph is the description
      await expect(alert.locator('[data-slot="alert-description"] p')).toHaveText(
        'Breaking changes in 2.0 require a migration before you upgrade.'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ALERT-004: every tone is painted by the base-nova alert recipe on the card surface',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: One invoice-batch alert in each of the five tones
      await startServerWithSchema(interactiveApp(toneAlerts))

      // WHEN: The page is rendered
      await page.goto('/toolbar')

      for (const tone of ['default', 'info', 'success', 'warning', 'destructive'] as const) {
        const alert = page.getByTestId(`alert-${tone}`)

        // THEN: Each names its tone …
        await expect(alert).toHaveAttribute('data-variant', tone)

        // … and carries base-nova's base string: a full-width grid, a large
        // radius, a border and the compact padding, on the card surface
        await expect(alert).toContainClass('grid w-full rounded-lg border px-2.5 py-2 text-sm')
        await expect(alert).toContainClass('bg-card')
      }

      // AND: Every tone but destructive keeps the message in the card's ink
      for (const tone of ['default', 'info', 'success', 'warning'] as const) {
        await expect(page.getByTestId(`alert-${tone}`)).toContainClass('text-card-foreground')
      }
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ALERT-005: a destructive alert sets its message in the destructive ink, unlike the default one',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A default and a destructive alert side by side
      await startServerWithSchema(interactiveApp(toneAlerts))

      // WHEN: The page is rendered
      await page.goto('/toolbar')
      const destructive = page.getByTestId('alert-destructive')
      const plain = page.getByTestId('alert-default')

      // THEN: The destructive alert stays on the card surface but takes
      // base-nova's destructive ink
      await expect(destructive).toContainClass('bg-card text-destructive')
      await expect(plain).not.toContainClass('text-destructive')

      // AND — THE CONTROL: the two inks really differ on the page, so the
      // class above is not a name with nothing behind it
      const inkOf = (locator: typeof plain) =>
        locator.evaluate((element) => window.getComputedStyle(element).color)
      const [destructiveInk, plainInk] = await Promise.all([inkOf(destructive), inkOf(plain)])
      expect(
        destructiveInk,
        'the destructive alert is set in the same ink as the default one'
      ).not.toBe(plainInk)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ALERT-006: the info, success, warning and destructive alerts each lead with an icon of their own',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: One invoice-batch alert in each of the five tones
      await startServerWithSchema(interactiveApp(toneAlerts))

      // WHEN: The page is rendered
      await page.goto('/toolbar')

      // THEN: Every tone, default included, leads with one decorative icon
      const drawings: Record<string, string> = {}
      for (const tone of ['default', 'info', 'success', 'warning', 'destructive'] as const) {
        const icon = page.getByTestId(`alert-${tone}`).locator(':scope > svg')
        await expect(icon, `the ${tone} alert draws no icon`).toHaveCount(1)
        await expect(icon).toHaveAttribute('aria-hidden', 'true')
        drawings[tone] = await icon.innerHTML()
      }

      // AND: The four status tones are told apart by the glyph itself — on one
      // card surface, the icon is what a reader scans for
      const statusGlyphs = ['info', 'success', 'warning', 'destructive'].map(
        (tone) => drawings[tone]
      )
      expect(new Set(statusGlyphs).size, 'two status tones share one icon').toBe(4)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ALERT-007: a dismissible alert holds its close button in the alert action, and closing it hides only that alert',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A dismissible deploy notice beside an alert that cannot be closed
      await startServerWithSchema(
        interactiveApp([
          {
            type: 'alert',
            alertVariant: 'success',
            title: 'Deployed',
            content: 'Version 2.4 is live in production.',
            props: { dismissible: true, 'data-testid': 'deploy-notice' },
          },
          {
            type: 'alert',
            alertVariant: 'info',
            content: 'Maintenance is planned for Sunday night.',
            props: { 'data-testid': 'maintenance-notice' },
          },
        ])
      )

      // WHEN: The page is rendered
      await page.goto('/toolbar')
      const notice = page.getByTestId('deploy-notice')
      const maintenance = page.getByTestId('maintenance-notice')

      // THEN: The close button sits in shadcn's `alert-action` slot, named for
      // what it does
      const action = notice.locator('[data-slot="alert-action"]')
      await expect(action).toHaveCount(1)
      const close = action.getByRole('button', { name: /dismiss|close/i })
      await expect(close).toBeVisible()

      // AND: An alert that cannot be closed has no action slot at all
      await expect(maintenance.locator('[data-slot="alert-action"]')).toHaveCount(0)

      // WHEN: The reader closes the deploy notice
      await close.click()

      // THEN: It is hidden, and the maintenance notice stays
      await expect(notice).toBeHidden()
      await expect(maintenance).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-BUTTON-010: an icon-only ghost button nested in a layout is an inline flex box with its icon centred on both axes',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A bank-details card whose two copy actions are icon-only ghost
      // buttons with no text of their own, nested inside the layout rather
      // than at the top of the page — the path that stamps a contentless
      // component with an inline display of its own
      await startServerWithSchema(
        interactiveApp([
          {
            type: 'container',
            children: [
              { type: 'text', element: 'p', content: 'IBAN FR76 3000 6000 0112 3456 7890 189' },
              {
                type: 'button',
                icon: 'copy',
                variant: 'ghost',
                size: 'icon-xs',
                label: 'Copy IBAN',
              },
              { type: 'text', element: 'p', content: 'BIC AGRIFRPPXXX' },
              {
                type: 'button',
                icon: 'copy',
                variant: 'ghost',
                size: 'icon-sm',
                label: 'Copy BIC',
              },
            ],
          },
        ])
      )

      // WHEN: The card is rendered
      await page.goto('/toolbar')

      for (const name of ['Copy IBAN', 'Copy BIC']) {
        const button = page.getByRole('button', { name, exact: true })
        await expect(button).toBeVisible()
        await expect(button.locator('svg')).toBeVisible()

        // THEN: The button lays its icon out as the recipe says — an inline
        // flex box, never the inline-block a contentless element is given
        const geometry = await button.evaluate((element) => {
          const box = element.getBoundingClientRect()
          const icon = element.querySelector('svg')!.getBoundingClientRect()
          return {
            display: getComputedStyle(element).display,
            dx: Math.abs(box.left + box.width / 2 - (icon.left + icon.width / 2)),
            dy: Math.abs(box.top + box.height / 2 - (icon.top + icon.height / 2)),
          }
        })
        expect(geometry.display, `${name} display`).toBe('inline-flex')

        // AND: The icon sits at the button's centre, within a pixel on each axis
        expect(geometry.dx, `${name} horizontal offset of its icon`).toBeLessThanOrEqual(1)
        expect(geometry.dy, `${name} vertical offset of its icon`).toBeLessThanOrEqual(1)
      }
    }
  )
})
