/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { requireSnapshotGate, settleForSnapshot } from '@/specs/fixtures/snapshots'
import { designSystemReferenceApp } from './fixtures/reference-app'
import { setDarkMode } from './fixtures/theme'

test.use({ serverMode: 'inprocess' })

/**
 * Committed baselines for the design-system FOUNDATIONS surface.
 *
 * User Story: US-DESIGN-SYSTEM-FOUNDATIONS-BASELINES
 * Source: specs/design-system/fixtures/reference-app.ts (`/foundations`)
 *
 * Pixel and ARIA baselines of the token sections, on the shadcn anatomy.
 * `foundations.spec.ts` keeps the behavioural claims (each section mounts);
 * this file holds the two committed artefacts that lock what they look like:
 *
 *   - an ARIA baseline (`toMatchAriaSnapshot`) of the page's structure — the
 *     headings, landmarks and labels a screen reader announces;
 *   - pixel baselines (`toHaveScreenshot`) of every section in light and dark,
 *     in the `@regression` test only (`@spec` stays functional).
 *
 * Every test is behind the snapshot gate (`SOVRIUM_SNAPSHOTS=1`): without it they are skipped.
 */

/** The eight foundation sections, by the `data-testid` the reference page gives each. */
const SECTIONS = [
  'foundations-colors',
  'foundations-typography',
  'foundations-spacing',
  'foundations-radii',
  'foundations-shadows',
  'foundations-motion',
  'foundations-breakpoints',
  'foundations-voice',
] as const

test.describe('US-DESIGN-SYSTEM-FOUNDATIONS-BASELINES: foundations baselines', () => {
  requireSnapshotGate()

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-BASELINES-001: the foundations page matches its committed accessible-structure baseline',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the reference app with no design override (shadcn base-nova defaults)
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: /foundations is rendered and settled
      await page.goto('/foundations')
      await expect(page.getByTestId('foundations-page')).toBeVisible()
      await settleForSnapshot(page)

      // THEN: its accessible structure equals the committed ARIA baseline
      await expect(page.getByTestId('foundations-page')).toMatchAriaSnapshot({
        name: 'foundations-page.aria.yml',
      })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-BASELINES-002: every foundation section renders in light and in dark, ready to be pixel-locked',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the reference app with no design override
      await startServerWithSchema(designSystemReferenceApp)
      await page.goto('/foundations')

      for (const dark of [false, true]) {
        // WHEN: the page is put in the scheme under test
        await setDarkMode(page, dark)

        // THEN: the root carries that scheme and each of the eight sections is visible
        const rootIsDark = await page.evaluate(() =>
          document.documentElement.classList.contains('dark')
        )
        expect(rootIsDark).toBe(dark)
        for (const section of SECTIONS) {
          await expect(page.getByTestId(section)).toBeVisible()
        }
      }
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-BASELINES-REGRESSION: the foundations surface matches its structure and pixel baselines in both schemes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the reference app, mounted once
      await test.step('Setup: mount /foundations against the reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
        await page.goto('/foundations')
        await expect(page.getByTestId('foundations-page')).toBeVisible()
        await settleForSnapshot(page)
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-BASELINES-001: accessible structure', async () => {
        await expect(page.getByTestId('foundations-page')).toMatchAriaSnapshot({
          name: 'foundations-page.aria.yml',
        })
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-BASELINES-002: every section, light and dark', async () => {
        for (const dark of [false, true]) {
          await setDarkMode(page, dark)
          await settleForSnapshot(page)
          for (const section of SECTIONS) {
            await expect(page.getByTestId(section)).toHaveScreenshot(
              `${section}-${dark ? 'dark' : 'light'}.png`
            )
          }
        }
      })
    }
  )
})
