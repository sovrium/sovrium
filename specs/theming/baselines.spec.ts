/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { uiKitReferenceApp } from '@/specs/design-system/fixtures/reference-app'
import { setDarkMode } from '@/specs/design-system/fixtures/theme'
import { test, expect } from '@/specs/fixtures'
import { requireSnapshotGate, settleForSnapshot } from '@/specs/fixtures/snapshots'
import type { AppEncoded } from '@/domain/models/app'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * Committed baselines for THEMING: the kit an app restyles, before and after
 * its `design` key.
 *
 * User Story: US-THEMING-BASELINES
 * Source: specs/design-system/fixtures/reference-app.ts (`/ui-kit`)
 *
 * One page, `/ui-kit` — the whole
 * prebuilt kit on one surface — rendered twice: on the binary's default
 * (shadcn base-nova, no `design`) and under an app that declares a primary
 * colour. The pair is the point: a theming regression shows up as the themed
 * picture moving while the default one does not, or the reverse.
 *
 *   - `@spec 001`: the kit's accessible structure, which no theme may change.
 *   - `@spec 002`: the declared primary really paints the kit's primary button,
 *     in both schemes — the precondition that makes the themed pictures mean
 *     something.
 *   - `@regression`: the ARIA baseline, then the full kit in light and dark,
 *     default and themed.
 *
 * Every test is behind the snapshot gate (`SOVRIUM_SNAPSHOTS=1`).
 */

/** A warm terracotta, far from base-nova's near-black primary. */
const DECLARED_PRIMARY = '#c45d3f'

const themedKitApp = {
  ...uiKitReferenceApp,
  name: 'theming-baselines-themed',
  design: { colors: { primary: DECLARED_PRIMARY } },
} as unknown as AppEncoded

/**
 * Close the three overlays the kit renders OPEN on load. Its dialog, alert
 * dialog and sheet name no trigger, so each mounts open (the contract
 * `specs/design-system/ui-kit.spec.ts` asserts), and an open modal makes the
 * page behind it inert: `main` is `aria-hidden`, so its accessible tree is
 * empty, and the picture is a blurred page under two dialogs. Escape closes
 * the topmost one at a time, whatever order the lazy portals mounted in.
 */
async function closeOpenOverlays(page: Page): Promise<void> {
  const openOverlays = page.locator('[role="dialog"]:visible, [role="alertdialog"]:visible')
  await expect(openOverlays).toHaveCount(3)
  await expect(async () => {
    await page.keyboard.press('Escape')
    await expect(openOverlays).toHaveCount(0, { timeout: 1000 })
  }).toPass()
  await expect(page.getByTestId('ui-kit-page')).not.toHaveAttribute('aria-hidden')
}

/** Open the kit, close its open overlays and freeze the one element that would move between frames. */
async function openKit(page: Page): Promise<void> {
  await page.goto('/ui-kit')
  await expect(page.getByTestId('ui-kit-page')).toBeAttached()
  await closeOpenOverlays(page)
  await page.addStyleTag({ content: '.animate-spin { animation: none !important; }' })
}

/** The paint of the kit's first button, which the fixture makes the default (primary) variant. */
const primaryButtonPaint = (page: Page): Promise<string> =>
  page
    .getByTestId('ui-kit-buttons')
    .locator('button')
    .first()
    .evaluate((button) => getComputedStyle(button).backgroundColor)

test.describe('US-THEMING-BASELINES: theming baselines', () => {
  requireSnapshotGate()

  test(
    'APP-THEMING-BASELINES-001: the kit matches its committed accessible-structure baseline',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the kit on the binary's default, with no design key
      await startServerWithSchema(uiKitReferenceApp)

      // WHEN: /ui-kit is rendered and settled
      await openKit(page)
      await settleForSnapshot(page)

      // THEN: its accessible structure equals the committed ARIA baseline
      await expect(page.getByTestId('ui-kit-page')).toMatchAriaSnapshot({
        name: 'ui-kit.aria.yml',
      })
    }
  )

  test(
    'APP-THEMING-BASELINES-002: a declared primary colour paints the kit’s primary button in light and in dark',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the kit under an app that declares design.colors.primary = #c45d3f
      await startServerWithSchema(themedKitApp)
      await openKit(page)

      for (const dark of [false, true]) {
        // WHEN: the page is put in the scheme under test
        await setDarkMode(page, dark)

        // THEN: the primary button is painted rgb(196, 93, 63), the declared colour
        expect(await primaryButtonPaint(page)).toBe('rgb(196, 93, 63)')
      }
    }
  )

  test(
    'APP-THEMING-BASELINES-REGRESSION: the kit matches its structure baseline and its pixel baselines, default and themed, in both schemes',
    { tag: ['@regression', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the kit on the default; later, the same kit under a declared primary
      await test.step('APP-THEMING-BASELINES-001: accessible structure', async () => {
        await startServerWithSchema(uiKitReferenceApp)
        await openKit(page)
        await settleForSnapshot(page)
        await expect(page.getByTestId('ui-kit-page')).toMatchAriaSnapshot({
          name: 'ui-kit.aria.yml',
        })
        for (const dark of [false, true]) {
          await setDarkMode(page, dark)
          await settleForSnapshot(page)
          await expect(page.getByTestId('ui-kit-page')).toHaveScreenshot(
            `ui-kit-default-${dark ? 'dark' : 'light'}.png`
          )
        }
      })

      await test.step('APP-THEMING-BASELINES-002: the declared primary, light and dark', async () => {
        await startServerWithSchema(themedKitApp)
        await openKit(page)
        for (const dark of [false, true]) {
          await setDarkMode(page, dark)
          expect(await primaryButtonPaint(page)).toBe('rgb(196, 93, 63)')
          await settleForSnapshot(page)
          await expect(page.getByTestId('ui-kit-page')).toHaveScreenshot(
            `ui-kit-themed-${dark ? 'dark' : 'light'}.png`
          )
        }
      })
    }
  )
})
