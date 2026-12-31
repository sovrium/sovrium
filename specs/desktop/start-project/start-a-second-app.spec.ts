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
  FIRST_LAUNCH,
  LOCAL_CHOICE,
  PANEL_TEST_IDS as ID,
  SCREEN_TEST_IDS as SCREEN,
  STUDIO_WINDOW,
  commandsOf,
  emitBuilderFrame,
} from '@/specs/helpers/builder-panel'

/**
 * E2E Tests for starting a second app while the first keeps running
 *
 * Source: docs/user-stories/as-business-owner/desktop/start-project.md
 * US: US-DESKTOP-START-PROJECT-004
 * Decision: DEC-1933 (`app_create`, and a Welcome window that skips the AI step)
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked.
 * A window that holds Welcome is one whose list (`apps_list`) marks no app
 * `here`: the studio exists, open elsewhere, and this window holds none.
 */

/** A Welcome window opened by "New app": the studio exists elsewhere, the local model kept. */
const NEW_APP_WINDOW = {
  responses: {
    ...FIRST_LAUNCH.responses,
    apps_list: [
      {
        id: 'atelier-lune',
        name: 'Atelier Lune',
        logo: ATELIER_LOGO,
        here: false,
        openElsewhere: true,
      },
    ],
    ai_choice_read: LOCAL_CHOICE,
  },
} as const

test.describe('US-DESKTOP-START-PROJECT-004: Start a second app', () => {
  test(
    'APP-DESKTOP-START-PROJECT-001: should open Welcome in a new window from New app, the first app staying open',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window, ready
      await desktopShell.open('shell', STUDIO_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)

      // WHEN: the person chooses "New app…" in the menu on the app's name
      await page.getByTestId(ID.appName).click()
      await page.getByTestId(SCREEN.appsMenuNew).click()

      // THEN: the native side opens the Welcome window
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('open_welcome_window')
      // AND: the studio keeps running in this window: its panel stays, nothing is stopped
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('builder_stop')
    }
  )

  test(
    'APP-DESKTOP-START-PROJECT-002: should go from the door straight to the new app when an AI is already kept, naming it',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a Welcome window opened by "New app", the local model already kept
      await desktopShell.open('shell', NEW_APP_WINDOW)
      const welcome = page.getByTestId(SCREEN.welcome)
      await expect(welcome).toBeVisible()

      // THEN: Welcome names the AI in use in plain words, without its technical name
      const aiInUse = page.getByTestId(SCREEN.welcomeAiInUse)
      await expect(aiInUse).toBeVisible()
      expect(await aiInUse.innerText()).not.toMatch(/ministral-3:8b|127\.0\.0\.1|11434/)

      // WHEN: the person picks "from a description"
      await welcome.locator('[data-door="describe"]').click()

      // THEN: the app is made at once, no AI question asked and no AI written again
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_create')?.payload
        )
        .toEqual({ door: 'description' })
      await expect(page.getByTestId(SCREEN.aiChoice)).toHaveCount(0)
      const commands = commandsOf(await desktopShell.ipcCalls())
      expect(commands).not.toContain('ai_choice_write')
      expect(commands).not.toContain('local_model_pull')
    }
  )

  test(
    'APP-DESKTOP-START-PROJECT-REGRESSION: a second app starts from New app without the AI step',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-START-PROJECT-001: New app opens Welcome elsewhere', async () => {
        await desktopShell.open('shell', STUDIO_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await page.getByTestId(ID.appName).click()
        await page.getByTestId(SCREEN.appsMenuNew).click()
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('open_welcome_window')
      })

      await test.step('APP-DESKTOP-START-PROJECT-002: the door makes the app at once', async () => {
        await desktopShell.open('shell', NEW_APP_WINDOW)
        await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('app_create')
        await expect(page.getByTestId(SCREEN.aiChoice)).toHaveCount(0)
      })
    }
  )
})
