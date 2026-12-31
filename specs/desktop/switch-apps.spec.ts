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
import type { Page } from '@playwright/test'

/** The studio's window, ready, with the menu on the app's name open. */
async function openAppsMenu(
  page: Page,
  open: (target: 'shell', ipc: typeof STUDIO_WINDOW) => Promise<void>
): Promise<void> {
  await open('shell', STUDIO_WINDOW)
  await emitBuilderFrame(page, ATELIER_READY)
  await page.getByTestId(ID.appName).click()
  await expect(page.getByTestId(SCREEN.appsMenu)).toBeVisible()
}

/**
 * E2E Tests for the menu on the app's name: "Your apps", New app, Open
 *
 * Source: docs/user-stories/as-business-owner/desktop/switch-apps.md
 * US: US-DESKTOP-SWITCH-APPS
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked;
 * the list it shows is the native side's (`apps_list`): the studio, here, and
 * the bakery, open in another window.
 */

test.describe("US-DESKTOP-SWITCH-APPS: the menu on the app's name", () => {
  test(
    "APP-DESKTOP-SWITCH-APPS-001: should open a menu on the app's name listing Your apps, then New app and Open",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      await desktopShell.open('shell', STUDIO_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)

      // WHEN: the person chooses the app's name at the top of the panel
      await page.getByTestId(ID.appName).click()

      // THEN: the menu lists both apps, then New app and Open, in that order
      const menu = page.getByTestId(SCREEN.appsMenu)
      await expect(menu).toBeVisible()
      const apps = menu.getByTestId(SCREEN.appsMenuApp)
      await expect(apps).toHaveCount(2)
      await expect(apps.nth(0)).toContainText('Atelier Lune')
      await expect(apps.nth(1)).toContainText('Boulangerie Martin')
      const order = await menu
        .locator('[data-testid^="apps-menu-"]')
        .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-testid')))
      // "Rename this app…" has its own place in the menu, held by -008
      expect(order.filter((id) => id !== SCREEN.appsMenuRename)).toEqual([
        SCREEN.appsMenuApp,
        SCREEN.appsMenuApp,
        SCREEN.appsMenuNew,
        SCREEN.appsMenuOpen,
      ])
    }
  )

  test(
    'APP-DESKTOP-SWITCH-APPS-008: should offer "Rename this app…" right after the list of apps, before New app and Open',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      // WHEN: the person opens the menu on the app's name
      await openAppsMenu(page, desktopShell.open)

      // THEN: the rename item follows both apps and comes before New app and Open
      const order = await page
        .getByTestId(SCREEN.appsMenu)
        .locator('[data-testid^="apps-menu-"]')
        .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-testid')))
      expect(order).toEqual([
        SCREEN.appsMenuApp,
        SCREEN.appsMenuApp,
        SCREEN.appsMenuRename,
        SCREEN.appsMenuNew,
        SCREEN.appsMenuOpen,
      ])
    }
  )

  test(
    'APP-DESKTOP-SWITCH-APPS-003: should ask the native side to bring forward an app open in another window, by its id',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the menu, the bakery open in another window
      await openAppsMenu(page, desktopShell.open)

      // WHEN: the person chooses the bakery
      await page.getByTestId(SCREEN.appsMenuApp).nth(1).click()

      // THEN: the native side is asked for that app by its id, and nothing else names it
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'apps_open')?.payload
        )
        .toEqual({ id: 'boulangerie-martin' })
      // AND: the studio's window keeps its panel
      await expect(page.getByTestId(ID.panel)).toBeVisible()
    }
  )

  test(
    'APP-DESKTOP-SWITCH-APPS-005: should open the Welcome screen in a new window when the person chooses New app',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the menu
      await openAppsMenu(page, desktopShell.open)

      // WHEN: the person chooses "New app…"
      await page.getByTestId(SCREEN.appsMenuNew).click()

      // THEN: the native side opens the Welcome window, and this window stays on its app
      await expect
        .poll(async () => (await desktopShell.ipcCalls()).map((call) => call.cmd))
        .toContain('open_welcome_window')
      await expect(page.getByTestId(SCREEN.welcome)).toHaveCount(0)
      await expect(page.getByTestId(ID.panel)).toBeVisible()
    }
  )

  test(
    'APP-DESKTOP-SWITCH-APPS-006: should never say project, name a folder path or show a port in the menu',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the menu open in the studio's window
      await desktopShell.open('shell', STUDIO_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await page.getByTestId(ID.appName).click()

      // WHEN: the person reads its entries
      const text = await page.getByTestId(SCREEN.appsMenu).innerText()

      // THEN: none says project, a path or a port
      expect(text.length).toBeGreaterThan(0)
      expect(text).not.toMatch(/project|projet|\/Users\/|[A-Z]:\\|localhost|127\.0\.0\.1|:\d{4}\b/i)
    }
  )

  test(
    "APP-DESKTOP-SWITCH-APPS-007: should open the computer's folder picker for an app already made, and show no path",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the menu
      await openAppsMenu(page, desktopShell.open)

      // WHEN: the person chooses "Open an app I already have…" (and cancels the picker)
      await page.getByTestId(SCREEN.appsMenuOpen).click()

      // THEN: the native side shows its own picker, asked with no path
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'apps_open_existing')
              ?.payload
        )
        .toEqual({})
      // AND: the window shows no folder path, and keeps its app
      expect(await page.locator('body').innerText()).not.toMatch(/\/Users\/|[A-Z]:\\|~\//)
      await expect(page.getByTestId(ID.panel)).toBeVisible()
    }
  )

  test(
    "APP-DESKTOP-SWITCH-APPS-REGRESSION: the menu on the app's name lists the apps in plain words",
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-SWITCH-APPS-001: the menu lists the apps', async () => {
        await desktopShell.open('shell', STUDIO_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await page.getByTestId(ID.appName).click()
        await expect(page.getByTestId(SCREEN.appsMenuApp)).toHaveCount(2)
      })

      await test.step('APP-DESKTOP-SWITCH-APPS-008: Rename this app follows the apps', async () => {
        const order = await page
          .getByTestId(SCREEN.appsMenu)
          .locator('[data-testid^="apps-menu-"]')
          .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-testid')))
        expect(order).toEqual([
          SCREEN.appsMenuApp,
          SCREEN.appsMenuApp,
          SCREEN.appsMenuRename,
          SCREEN.appsMenuNew,
          SCREEN.appsMenuOpen,
        ])
      })

      await test.step('APP-DESKTOP-SWITCH-APPS-006: no technical word', async () => {
        expect(await page.getByTestId(SCREEN.appsMenu).innerText()).not.toMatch(
          /project|localhost/i
        )
      })

      await test.step('APP-DESKTOP-SWITCH-APPS-003: another app is asked for by its id', async () => {
        await page.getByTestId(SCREEN.appsMenuApp).nth(1).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'apps_open')?.payload
          )
          .toEqual({ id: 'boulangerie-martin' })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
      })

      await test.step('APP-DESKTOP-SWITCH-APPS-005: New app opens the Welcome window elsewhere', async () => {
        await page.getByTestId(ID.appName).click()
        await page.getByTestId(SCREEN.appsMenuNew).click()
        await expect
          .poll(async () => (await desktopShell.ipcCalls()).map((call) => call.cmd))
          .toContain('open_welcome_window')
        await expect(page.getByTestId(SCREEN.welcome)).toHaveCount(0)
      })

      await test.step("APP-DESKTOP-SWITCH-APPS-007: Open asks the computer's picker, with no path", async () => {
        await page.getByTestId(ID.appName).click()
        await page.getByTestId(SCREEN.appsMenuOpen).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'apps_open_existing')
                ?.payload
          )
          .toEqual({})
        await expect(page.getByTestId(ID.panel)).toBeVisible()
      })
    }
  )
})
