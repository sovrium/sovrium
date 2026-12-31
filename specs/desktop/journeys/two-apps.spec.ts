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
import { answerFromNowOn } from '@/specs/helpers/desktop-journeys'

/**
 * E2E Tests for working on two apps: a second app made from the first one's
 * window, then going from one to the other
 *
 * Source: docs/user-stories/as-business-owner/desktop/journeys/two-apps.md
 * US: US-DESKTOP-JOURNEYS-TWO-APPS
 *
 * The mocked window is ONE window at a time: each test plays the window it is
 * about, and the native side's list of apps is changed as the real one would
 * change it (`answerFromNowOn`). Two real windows side by side are the
 * real-bundle tier's; two apps' records kept apart are proved on two real
 * engines by `specs/desktop/several-windows.spec.ts`.
 */

/** The studio, in another window, as the bakery's window lists it. */
const STUDIO_ELSEWHERE = {
  id: 'atelier-lune',
  name: 'Atelier Lune',
  logo: ATELIER_LOGO,
  here: false,
  openElsewhere: true,
} as const

/** The bakery, the second app, as its own window lists it. */
const BAKERY_HERE = {
  id: 'boulangerie-martin',
  name: 'Boulangerie Martin',
  logo: null,
  here: true,
  openElsewhere: false,
} as const

/** A Welcome window opened by "New app", while the studio runs in its own window. */
const WELCOME_WINDOW = {
  responses: {
    ...FIRST_LAUNCH.responses,
    apps_list: [STUDIO_ELSEWHERE],
    ai_choice_read: LOCAL_CHOICE,
    app_create: { id: 'boulangerie-martin' },
  },
} as const

test.describe('US-DESKTOP-JOURNEYS-TWO-APPS: a second app beside the first', () => {
  test(
    'APP-DESKTOP-JOURNEYS-TWO-APPS-001: should ask for a new window from New app, the first app staying in its own',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window, with its panel
      await desktopShell.open('shell', STUDIO_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await expect(page.getByTestId(ID.panel)).toBeVisible()

      // WHEN: the person chooses "New app…" in the menu on the app's name
      await page.getByTestId(ID.appName).click()
      await page.getByTestId(SCREEN.appsMenuNew).click()

      // THEN: a new window is asked for, Welcome in it
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('open_welcome_window')
      // AND: this window stays on the studio: its panel, no Welcome, nothing made here
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await expect(page.getByTestId(ID.appName)).toContainText('Atelier Lune')
      await expect(page.getByTestId(SCREEN.welcome)).toHaveCount(0)
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('app_create')
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-TWO-APPS-002: should make the second app with no AI question, then list both apps in its menu',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the Welcome window "New app" opened, the AI already chosen for all apps
      await desktopShell.open('shell', WELCOME_WINDOW)
      await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()
      await expect(page.getByTestId(SCREEN.welcomeAiInUse)).toBeVisible()

      // WHEN: the person picks "from a description"
      await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()

      // THEN: the app is made at once, with no AI step and no key asked
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('app_create')
      await expect(page.getByTestId(SCREEN.aiChoice)).toHaveCount(0)
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('ai_choice_write')

      // WHEN: the bakery's builder is ready and the native side lists both apps
      await answerFromNowOn(page, 'apps_list', [STUDIO_ELSEWHERE, BAKERY_HERE])
      await emitBuilderFrame(page, {
        ...ATELIER_READY,
        app: { name: 'Boulangerie Martin', logo: null },
      })
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await page.getByTestId(ID.appName).click()

      // THEN: the menu lists both apps: the bakery marked as this window, the studio as another
      const apps = page.getByTestId(SCREEN.appsMenu).getByTestId(SCREEN.appsMenuApp)
      await expect(apps).toHaveCount(2)
      const here = apps.and(page.locator('[data-here="true"]'))
      await expect(here).toHaveCount(1)
      await expect(here).toContainText('Boulangerie Martin')
      await expect(apps.filter({ hasText: 'Atelier Lune' })).not.toHaveAttribute(
        'data-here',
        'true'
      )
    }
  )

  test(
    "APP-DESKTOP-JOURNEYS-TWO-APPS-003: should bring the first app forward from the second one's menu, reopening nothing",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the bakery's window, the studio open in another window
      await desktopShell.open('shell', {
        responses: { ...STUDIO_WINDOW.responses, apps_list: [STUDIO_ELSEWHERE, BAKERY_HERE] },
      })
      await emitBuilderFrame(page, {
        ...ATELIER_READY,
        app: { name: 'Boulangerie Martin', logo: null },
      })
      await expect(page.getByTestId(ID.panel)).toBeVisible()

      // WHEN: the person chooses the studio in the menu on the app's name
      await page.getByTestId(ID.appName).click()
      await page.getByTestId(SCREEN.appsMenuApp).filter({ hasText: 'Atelier Lune' }).click()

      // THEN: the native side is asked to bring the studio's window forward, by its id
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'apps_open')?.payload
        )
        .toEqual({ id: 'atelier-lune' })
      // AND: nothing is made or reopened, and this window stays on the bakery
      const sent = commandsOf(await desktopShell.ipcCalls())
      expect(sent).not.toContain('app_create')
      expect(sent).not.toContain('open_welcome_window')
      await expect(page.getByTestId(ID.appName)).toContainText('Boulangerie Martin')
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-TWO-APPS-REGRESSION: a second app beside the first, and back',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-JOURNEYS-TWO-APPS-001: New app asks for a new window', async () => {
        await desktopShell.open('shell', STUDIO_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await page.getByTestId(ID.appName).click()
        await page.getByTestId(SCREEN.appsMenuNew).click()
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('open_welcome_window')
        await expect(page.getByTestId(ID.appName)).toContainText('Atelier Lune')
      })

      await test.step('APP-DESKTOP-JOURNEYS-TWO-APPS-002: second app made, both listed', async () => {
        await desktopShell.open('shell', WELCOME_WINDOW)
        await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('app_create')
        expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('ai_choice_write')
        await answerFromNowOn(page, 'apps_list', [STUDIO_ELSEWHERE, BAKERY_HERE])
        await emitBuilderFrame(page, {
          ...ATELIER_READY,
          app: { name: 'Boulangerie Martin', logo: null },
        })
        await page.getByTestId(ID.appName).click()
        await expect(page.getByTestId(SCREEN.appsMenu).getByTestId(SCREEN.appsMenuApp)).toHaveCount(
          2
        )
      })

      await test.step('APP-DESKTOP-JOURNEYS-TWO-APPS-003: the first app comes forward', async () => {
        await page.getByTestId(SCREEN.appsMenuApp).filter({ hasText: 'Atelier Lune' }).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'apps_open')?.payload
          )
          .toEqual({ id: 'atelier-lune' })
        await expect(page.getByTestId(ID.appName)).toContainText('Boulangerie Martin')
      })
    }
  )
})
