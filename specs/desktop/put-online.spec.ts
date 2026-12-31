/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { test } from '@/specs/fixtures/desktop-shell'
import {
  ATELIER_READY,
  PANEL_TEST_IDS as ID,
  SCREEN_TEST_IDS as SCREEN,
  STUDIO_WINDOW,
  emitBuilderFrame,
} from '@/specs/helpers/builder-panel'

/**
 * E2E Tests for "Put online": a row of Settings that opens the waiting list
 *
 * Source: docs/user-stories/as-business-owner/desktop/put-online.md
 * US: US-DESKTOP-PUT-ONLINE
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked.
 */

test.describe('US-DESKTOP-PUT-ONLINE: Put online', () => {
  test(
    'APP-DESKTOP-PUT-ONLINE-001: should be a row of the app part of Settings naming cloud.sovrium.com',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      await desktopShell.open('shell', STUDIO_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)

      // WHEN: the person opens Settings
      await page.getByTestId(SCREEN.openSettings).click()

      // THEN: Put online is a row of the app's part, which names the waiting list's address
      const row = page.getByTestId(SCREEN.settingsAppPart).getByTestId(SCREEN.putOnline)
      await expect(row).toBeVisible()
      await expect(row).toContainText('cloud.sovrium.com')
    }
  )

  test(
    'APP-DESKTOP-PUT-ONLINE-002: should open the waiting list in the browser with no dialog, price or sign-in',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Settings open in the studio's window
      await desktopShell.open('shell', STUDIO_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await page.getByTestId(SCREEN.openSettings).click()

      // WHEN: the person chooses Put online
      await page.getByTestId(SCREEN.putOnline).click()

      // THEN: the browser is asked to open the waiting list
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'open_external')?.payload
        )
        .toMatchObject({ url: expect.stringMatching(/^https:\/\/cloud\.sovrium\.com\//) })
      // AND: the window shows no dialog
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-PUT-ONLINE-004: should have no Put online button outside Settings and no top bar',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      await desktopShell.open('shell', STUDIO_WINDOW)

      // WHEN: the builder is ready and the panel shows
      await emitBuilderFrame(page, ATELIER_READY)
      await expect(page.getByTestId(ID.panel)).toBeVisible()

      // THEN: no Put online row outside Settings, and no toolbar
      await expect(page.getByTestId(SCREEN.putOnline)).toHaveCount(0)
      await expect(page.getByRole('toolbar')).toHaveCount(0)
      await expect(page.getByRole('banner')).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-PUT-ONLINE-REGRESSION: Put online lives in Settings and opens the waiting list',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-PUT-ONLINE-004: nothing outside Settings', async () => {
        await desktopShell.open('shell', STUDIO_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await expect(page.getByTestId(SCREEN.putOnline)).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-PUT-ONLINE-001: a row of the app part names cloud.sovrium.com', async () => {
        await page.getByTestId(SCREEN.openSettings).click()
        const row = page.getByTestId(SCREEN.settingsAppPart).getByTestId(SCREEN.putOnline)
        await expect(row).toBeVisible()
        await expect(row).toContainText('cloud.sovrium.com')
      })

      await test.step('APP-DESKTOP-PUT-ONLINE-002: the row opens the waiting list', async () => {
        await page.getByTestId(SCREEN.putOnline).click()
        await expect
          .poll(async () => (await desktopShell.ipcCalls()).map((call) => call.cmd))
          .toContain('open_external')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(page.getByRole('alertdialog')).toHaveCount(0)
      })
    }
  )
})
