/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { test } from '@/specs/fixtures/desktop-shell'
import {
  ATELIER_LOGO,
  ATELIER_READY,
  PANEL_TEST_IDS as ID,
  RUNNING_WINDOW,
  emitBuilderFrame,
} from '@/specs/helpers/builder-panel'

/**
 * E2E Tests for the app's name and logo at the top of the panel
 *
 * Source: docs/user-stories/as-business-owner/desktop/app-identity.md
 * US: US-DESKTOP-APP-IDENTITY
 *
 * The panel's half: the window's front end in the desktop shell harness, with
 * the builder's `ready` frame emitted as the native side hands it over. The
 * window title is the native side's (`cargo test`, packaging tier).
 */

test.describe("US-DESKTOP-APP-IDENTITY: the app's name and logo", () => {
  test(
    "APP-DESKTOP-APP-IDENTITY-001: should show the app's own name and logo at the top of the panel",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      await desktopShell.open('shell', RUNNING_WINDOW)

      // WHEN: the builder is ready with the studio's name and crescent logo
      await emitBuilderFrame(page, ATELIER_READY)

      // THEN: the panel shows the name, and the logo is the studio's own bytes
      await expect(page.getByTestId(ID.appName)).toHaveText('Atelier Lune')
      const logo = page.getByTestId(ID.appLogo)
      await expect(logo).toHaveAttribute(
        'src',
        `data:${ATELIER_LOGO.mediaType};base64,${ATELIER_LOGO.base64}`
      )
      await expect(logo).toHaveAttribute('alt', 'Atelier Lune')
    }
  )

  test(
    'APP-DESKTOP-APP-IDENTITY-003: should put the Sovrium logo where the mark would be for an app with no logo',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the window of a bakery whose app has no logo
      await desktopShell.open('shell', RUNNING_WINDOW)

      // WHEN: the builder is ready with a null logo
      await emitBuilderFrame(page, {
        ...ATELIER_READY,
        app: { name: 'Boulangerie Martin', logo: null },
      })

      // THEN: the name is the bakery's, and the mark is Sovrium's own file, not a data address
      await expect(page.getByTestId(ID.appName)).toHaveText('Boulangerie Martin')
      const src = await page.getByTestId(ID.appLogo).getAttribute('src')
      expect(src).not.toBeNull()
      expect(src).not.toMatch(/^data:/)
      expect(src).toMatch(/sovrium/i)
    }
  )

  test(
    'APP-DESKTOP-APP-IDENTITY-005: should show a new name and logo as soon as the builder announces them',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window, ready
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await expect(page.getByTestId(ID.appName)).toHaveText('Atelier Lune')

      // WHEN: the person renamed the app in the chat and the builder re-sends ready
      await emitBuilderFrame(page, {
        ...ATELIER_READY,
        app: { name: 'Atelier Lune & Fils', logo: ATELIER_LOGO },
      })

      // THEN: the panel shows the new name without a reload
      await expect(page.getByTestId(ID.appName)).toHaveText('Atelier Lune & Fils')
    }
  )

  test(
    "APP-DESKTOP-APP-IDENTITY-REGRESSION: the panel shows the app's name and logo, and follows a rename",
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step("APP-DESKTOP-APP-IDENTITY-001: the app's name and logo show", async () => {
        await desktopShell.open('shell', RUNNING_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await expect(page.getByTestId(ID.appName)).toHaveText('Atelier Lune')
        await expect(page.getByTestId(ID.appLogo)).toBeVisible()
      })

      await test.step('APP-DESKTOP-APP-IDENTITY-005: a rename shows at once', async () => {
        await emitBuilderFrame(page, {
          ...ATELIER_READY,
          app: { name: 'Atelier Lune & Fils', logo: ATELIER_LOGO },
        })
        await expect(page.getByTestId(ID.appName)).toHaveText('Atelier Lune & Fils')
      })

      await test.step('APP-DESKTOP-APP-IDENTITY-003: an app with no logo shows the Sovrium mark', async () => {
        await emitBuilderFrame(page, {
          ...ATELIER_READY,
          app: { name: 'Boulangerie Martin', logo: null },
        })
        await expect(page.getByTestId(ID.appName)).toHaveText('Boulangerie Martin')
        const src = await page.getByTestId(ID.appLogo).getAttribute('src')
        expect(src).not.toMatch(/^data:/)
        expect(src).toMatch(/sovrium/i)
      })
    }
  )
})
