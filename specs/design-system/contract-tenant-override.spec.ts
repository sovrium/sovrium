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
import { uiKitReferenceApp } from './fixtures/reference-app'
import { setDarkMode } from './fixtures/theme'
import type { AppEncoded } from '@/domain/models/app'
import type { Locator, Page } from '@playwright/test'

/**
 * Contract smoke test — tenant theme overrides win over the inline OKLCH
 * fallback baked into prestyled-by-default islands (DEC-026).
 *
 * The premise of DEC-026 is that a prestyled island's colour reads carry BOTH
 * a default value AND an override channel. That channel is shadcn's own role variable: a recipe
 * reads `--primary`, which the default theme layer declares and the author
 * bridge re-declares. So a tenant setting `design.colors.primary` to
 * terracotta MUST cause buttons / focus rings / accent surfaces to render
 * terracotta — not the neutral baseline.
 *
 * This spec proves it by:
 *   1. Booting a server with a terracotta `design.colors.primary` override.
 *   2. Inspecting the computed `background-color` of a known primary button.
 *   3. Asserting `--primary` itself resolves to the tenant value (proving
 *      the role channel is load-bearing, not just the `bg-primary` utility).
 *
 * ## Why both channels are read
 *
 * Tenant terracotta can reach the rendered button via the `bg-primary` utility alone (which
 * resolves `var(--color-primary)` directly) while the role channel the prestyled islands read
 * still carries the neutral baseline. `theme-generators.ts` emits the role variable in a separate
 * `:root` block (outside `@theme static`) alongside `--color-X` for every author key that maps to
 * a role, so both channels pick up the tenant override directly. The channel-equality step below
 * guards against the utility-only behaviour.
 *
 * ## The removed positions stay refused (`-OVERRIDE-002`)
 *
 * DEC-128 removed two spellings: the tokens under a top-level `theme` key, and under a nested
 * `design.theme`. An app authored either way must not render the untouched baseline while
 * validating cleanly — a silent, total loss of theming with no error anywhere. So the assertion is
 * that the removed spelling is REFUSED, by name, rather than quietly ignored.
 */

// Hex form of the terracotta target (approximately oklch(0.55 0.20 30) — a
// warm orange-red). The Sovrium color schema validator (see
// `src/domain/models/app/design/colors.ts` ColorValueSchema) only accepts
// hex / rgb(a) / hsl(a) — OKLCH literals are rejected as a top-level
// `design.colors.primary` value.
const TERRACOTTA_PRIMARY_HEX = '#c45d3f'

/**
 * One app name for every config of this file.
 */
const TENANT_OVERRIDE_APP_NAME = 'design-system-tenant-override'

/** The one override both tests use, so neither can drift from the other. */
const TOKENS = { colors: { primary: TERRACOTTA_PRIMARY_HEX } }

const buildTenantOverrideApp = (): AppEncoded => {
  // `design.colors.primary` flows through `generateThemeColors` in
  // `src/infrastructure/css/theme/theme-generators.ts`, emitting
  // `--color-primary: <hex>` and `--primary: <hex>` into the compiled CSS.
  return {
    ...uiKitReferenceApp,
    name: TENANT_OVERRIDE_APP_NAME,
    design: TOKENS,
  } as unknown as AppEncoded
}

/** The paint a tenant override is supposed to produce, read off the live page. */
interface PrimaryPaint {
  /** The resolved `--primary` custom property, trimmed. */
  readonly rolePrimary: string
  /** The `background-color` the browser computed for the primary button. */
  readonly bgColor: string
  /** `bgColor` parsed into numeric channels, or null when it is not rgb/rgba. */
  readonly channels: { readonly r: number; readonly g: number; readonly b: number } | null
}

/**
 * Boot `/ui-kit` with the terracotta override authored at `position`.
 *
 * Freezes transitions/animations and pins the loading spinner so the buttons
 * cluster renders deterministically before capture (mirrors the stabilization
 * in ui-kit.spec.ts — same /ui-kit page, same flake).
 */
const mountUiKit = async (
  page: Page,
  startServerWithSchema: (schema: AppEncoded) => Promise<unknown>
): Promise<void> => {
  await startServerWithSchema(buildTenantOverrideApp())
  await page.goto('/ui-kit')
  await expect(page.getByTestId('ui-kit-page')).toBeVisible()
  await page.addStyleTag({
    content:
      '*, *::before, *::after { transition: none !important; animation: none !important; } ' +
      '.animate-spin { transform: none !important; }',
  })
}

/**
 * Read both override channels off the rendered page.
 *
 * The button's computed `background-color` is the paint the user actually
 * sees; `--primary` is the prestyled channel that produced it. Reading both
 * from one settled page keeps them describing the same frame.
 */
const readPrimaryPaint = async (page: Page, primaryButton: Locator): Promise<PrimaryPaint> => {
  const bgColor = await primaryButton.evaluate((el) => window.getComputedStyle(el).backgroundColor)
  const rolePrimary = await page.evaluate(() =>
    window.getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
  )
  // Browsers normalize colors to `rgb(R, G, B)` or `rgba(...)`.
  const rgbMatch = bgColor.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/)
  return {
    rolePrimary,
    bgColor,
    channels: rgbMatch
      ? { r: Number(rgbMatch[1]), g: Number(rgbMatch[2]), b: Number(rgbMatch[3]) }
      : null,
  }
}

/**
 * Terracotta (#c45d3f) is roughly R=196 G=93 B=63 — R dominates G dominates B,
 * and R sits far above the neutral-900 baseline (oklch(0.205 0 0) ≈
 * rgb(43, 38, 33), all channels small and approximately equal).
 */
const isWarmDominant = (channels: PrimaryPaint['channels']): boolean =>
  channels !== null &&
  channels.r > 150 &&
  channels.r > channels.g &&
  channels.r > channels.b &&
  channels.r - channels.b > 50

const isNeutralBaseline = (channels: PrimaryPaint['channels']): boolean =>
  channels !== null &&
  channels.r < 80 &&
  channels.g < 80 &&
  channels.b < 80 &&
  Math.abs(channels.r - channels.g) < 20 &&
  Math.abs(channels.g - channels.b) < 20

test.describe('Design System Contract — tenant theme overrides win', () => {
  test(
    'APP-DESIGN-SYSTEM-CONTRACT-OVERRIDE-001: terracotta primary reaches prestyled buttons',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the UI Kit reference app with a tenant terracotta primary override
      // WHEN: /ui-kit is navigated
      // THEN: a primary button's computed background-color contains the
      //       terracotta OKLCH numbers (not the neutral-900 baseline)
      await test.step('Setup: mount /ui-kit with design.colors.primary = terracotta', async () => {
        await mountUiKit(page, startServerWithSchema)
      })

      let paint: PrimaryPaint | null = null

      await test.step('Light mode: primary button background-color is terracotta', async () => {
        await setDarkMode(page, false)
        // The buttons cluster contains the canonical primary-variant button.
        // Computed style resolves the tenant value only if the author bridge
        // reaches the role variable the prestyled button reads.
        const buttonsCluster = page.getByTestId('ui-kit-buttons')
        await expect(buttonsCluster).toBeVisible()
        // First button in the cluster is the default-variant ("primary"),
        // per the reference-app fixture composition.
        paint = await readPrimaryPaint(page, buttonsCluster.locator('button').first())
        expect(
          {
            bgColor: paint.bgColor,
            channels: paint.channels,
            isWarmDominant: isWarmDominant(paint.channels),
            isNeutralBaseline: isNeutralBaseline(paint.channels),
          },
          'Tenant terracotta primary override must reach the prestyled button. ' +
            'If this fails with the neutral-900 baseline (rgb≈43,38,33), ' +
            'the author key reached `--color-primary` but not the `--primary` role ' +
            'variable the prestyled island reads.'
        ).toMatchObject({
          isWarmDominant: true,
          isNeutralBaseline: false,
        })
      })

      await test.step('Prestyled channel: --primary resolves to tenant terracotta', async () => {
        // `theme-generators.ts` emits `--primary: <value>` in a separate `:root` block when the
        // tenant authors `design.colors.primary`. This step proves the prestyled-by-default channel
        // itself resolves to the tenant value (independent of the `bg-primary` utility).
        //
        // The custom property is compared against the AUTHORED literal rather
        // than merely "not the neutral-900 fallback": browsers do not normalize
        // a custom property's value at `getPropertyValue` (only when it is USED
        // as a color), so the authored hex is what a working bridge must
        // produce, and pinning it refuses every other value instead of one.
        expect(
          paint?.rolePrimary.toLowerCase(),
          'Tenant override should reach --primary verbatim via the author bridge ' +
            'in theme-generators.ts. The neutral-900 baseline resolves to ' +
            '`oklch(0.205 0 0)` — seeing that here means the override never ' +
            'reached the prestyled channel.'
        ).toBe(TERRACOTTA_PRIMARY_HEX)
      })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-CONTRACT-OVERRIDE-002: the removed token positions are refused by name, never silently ignored',
    { tag: ['@spec', '@domain:design-system'] },
    async () => {
      // GIVEN: the SAME terracotta override, authored the two ways DEC-128
      //        removed — at a top-level `theme` key and at a nested
      //        `design.theme` block
      // WHEN:  each config is validated
      // THEN: both are refused, and each message names where the value
      //        goes — because the failure this guards against is not a wrong
      //        colour, it is an app that validates cleanly and renders the
      //        untouched baseline with no error anywhere

      for (const [spelling, config] of [
        ['theme', { name: TENANT_OVERRIDE_APP_NAME, theme: TOKENS }],
        ['design.theme', { name: TENANT_OVERRIDE_APP_NAME, design: { theme: TOKENS } }],
      ] as const) {
        await test.step(`\`${spelling}\` is refused, naming the destination`, async () => {
          const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
          try {
            const result = await captureCliCommand('validate', [configPath])

            expect(result.exitCode).toBe(1)
            expect(result.stderr).toContain(`\`${spelling}\` has been removed`)
            // The destination for the key this app actually declares. Asserting
            // the message merely EXISTS would pass on a bare "unknown property",
            // which is the outcome this whole step exists to refuse.
            expect(result.stderr).toContain('`design.colors`')
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })
      }
    }
  )

  // The file's one regression walks both criteria above, which keep their own
  // @spec tests.
  test(
    'APP-DESIGN-SYSTEM-CONTRACT-OVERRIDE-REGRESSION: a tenant primary reaches the prestyled buttons, and the removed token positions stay refused',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-DESIGN-SYSTEM-CONTRACT-OVERRIDE-001: terracotta primary reaches prestyled buttons', async () => {
        await mountUiKit(page, startServerWithSchema)
        await setDarkMode(page, false)
        const buttonsCluster = page.getByTestId('ui-kit-buttons')
        await expect(buttonsCluster).toBeVisible()
        const paint = await readPrimaryPaint(page, buttonsCluster.locator('button').first())
        expect(isWarmDominant(paint.channels)).toBe(true)
        expect(isNeutralBaseline(paint.channels)).toBe(false)
        expect(paint.rolePrimary.toLowerCase()).toBe(TERRACOTTA_PRIMARY_HEX)
      })

      await test.step('APP-DESIGN-SYSTEM-CONTRACT-OVERRIDE-002: the removed token positions are refused by name, never silently ignored', async () => {
        for (const [spelling, config] of [
          ['theme', { name: TENANT_OVERRIDE_APP_NAME, theme: TOKENS }],
          ['design.theme', { name: TENANT_OVERRIDE_APP_NAME, design: { theme: TOKENS } }],
        ] as const) {
          const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
          try {
            const result = await captureCliCommand('validate', [configPath])
            expect(result.exitCode, spelling).toBe(1)
            expect(result.stderr).toContain(`\`${spelling}\` has been removed`)
            expect(result.stderr).toContain('`design.colors`')
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        }
      })
    }
  )
})
