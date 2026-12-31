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
  SCREEN_TEST_IDS as SCREEN,
  STUDIO_WINDOW,
  emitBuilderFrame,
} from '@/specs/helpers/builder-panel'

/**
 * E2E Tests for "Host it yourself, for free" and the app's folder in Settings
 *
 * Source: docs/user-stories/as-business-owner/desktop/host-it-yourself.md
 * US: US-DESKTOP-HOST-IT-YOURSELF
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked.
 */

test.describe('US-DESKTOP-HOST-IT-YOURSELF: Host it yourself', () => {
  test(
    'APP-DESKTOP-HOST-IT-YOURSELF-001: should open the self-hosting guide in the browser, with no account asked',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Settings open in the studio's window
      await desktopShell.open('shell', STUDIO_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await page.getByTestId(SCREEN.openSettings).click()

      // WHEN: the person chooses Host it yourself
      await page.getByTestId(SCREEN.settingsAppPart).getByTestId(SCREEN.hostYourself).click()

      // THEN: the browser is asked to open the self-hosting guide on sovrium.com
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'open_external')?.payload
        )
        .toMatchObject({ url: expect.stringMatching(/^https:\/\/sovrium\.com\//) })
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
  )

  test(
    "APP-DESKTOP-HOST-IT-YOURSELF-002: should open the app's folder in the file browser from Settings",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Settings open in the studio's window
      await desktopShell.open('shell', STUDIO_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await page.getByTestId(SCREEN.openSettings).click()

      // WHEN: the person chooses Show on the app's folder
      await page.getByTestId(SCREEN.folder).getByRole('button').click()

      // THEN: the native side is asked to reveal the folder
      await expect
        .poll(async () => (await desktopShell.ipcCalls()).map((call) => call.cmd))
        .toContain('reveal_app_folder')
    }
  )

  test(
    'APP-DESKTOP-HOST-IT-YOURSELF-REGRESSION: the guide and the folder are reached from Settings',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-HOST-IT-YOURSELF-001: the guide opens in the browser', async () => {
        await desktopShell.open('shell', STUDIO_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await page.getByTestId(SCREEN.openSettings).click()
        await page.getByTestId(SCREEN.hostYourself).click()
        await expect
          .poll(async () => (await desktopShell.ipcCalls()).map((call) => call.cmd))
          .toContain('open_external')
      })

      await test.step('APP-DESKTOP-HOST-IT-YOURSELF-002: the folder opens', async () => {
        await page.getByTestId(SCREEN.folder).getByRole('button').click()
        await expect
          .poll(async () => (await desktopShell.ipcCalls()).map((call) => call.cmd))
          .toContain('reveal_app_folder')
      })
    }
  )
})
