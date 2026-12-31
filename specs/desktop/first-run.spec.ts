/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { test } from '@/specs/fixtures/desktop-shell'
import {
  FIRST_LAUNCH,
  PANEL_TEST_IDS as ID,
  SCREEN_TEST_IDS as SCREEN,
  commandsOf,
  emitBuilderFrame,
} from '@/specs/helpers/builder-panel'

/**
 * E2E Tests for the Welcome screen of a first launch
 *
 * Source: docs/user-stories/as-business-owner/desktop/first-run.md
 * US: US-DESKTOP-FIRST-RUN
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked
 * as a first launch: no app yet. Screens are found by their handles
 * (`SCREEN_TEST_IDS`), never by their words, which are the interface copy.
 */

test.describe('US-DESKTOP-FIRST-RUN: Welcome on a first launch', () => {
  test.describe('on a French computer', () => {
    test.use({ locale: 'fr-FR' })

    test(
      'APP-DESKTOP-FIRST-RUN-001: should open Welcome in French and switch to English from it',
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopShell, page }) => {
        // GIVEN: a first launch on a computer whose language is French
        await desktopShell.open('shell', FIRST_LAUNCH)

        // WHEN: the window opens
        await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()

        // THEN: the page is in French
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')

        // WHEN: the person switches to English on Welcome
        await page.getByTestId(SCREEN.welcomeLanguage).selectOption('en')

        // THEN: the page is in English, still on Welcome
        await expect(page.locator('html')).toHaveAttribute('lang', 'en')
        await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()
      }
    )

    // The one regression runs on a French computer: Welcome's language is the
    // first thing it proves, and the doors and the AI step are found by handle.
    test(
      'APP-DESKTOP-FIRST-RUN-REGRESSION: Welcome offers its three doors and leads to the AI choice',
      { tag: ['@regression', '@domain:desktop'] },
      async ({ desktopShell, page }) => {
        await test.step('APP-DESKTOP-FIRST-RUN-001: Welcome opens in French and switches to English', async () => {
          await desktopShell.open('shell', FIRST_LAUNCH)
          await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()
          await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
          await page.getByTestId(SCREEN.welcomeLanguage).selectOption('en')
          await expect(page.locator('html')).toHaveAttribute('lang', 'en')
          await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()
        })

        await test.step('APP-DESKTOP-FIRST-RUN-002: three doors', async () => {
          await expect(page.getByTestId(SCREEN.welcomeDoor)).toHaveCount(3)
          await expect(page.getByTestId(SCREEN.welcome).getByRole('textbox')).toHaveCount(0)
        })

        await test.step('APP-DESKTOP-FIRST-RUN-003: the AI choice comes next', async () => {
          await page.locator('[data-door="describe"]').click()
          await expect(page.getByTestId(SCREEN.aiChoice)).toBeVisible()
        })

        await test.step('APP-DESKTOP-FIRST-RUN-005: the key kept, the app is made in this window', async () => {
          await page.getByTestId(SCREEN.aiChoice).getByTestId(SCREEN.aiOwnKey).click()
          await page.getByTestId(SCREEN.ownKeyService).selectOption('anthropic')
          await page.getByTestId(SCREEN.ownKeyInput).fill('atelier-lune-test-key')
          await page.getByTestId(SCREEN.ownKeySave).click()
          await expect
            .poll(async () => commandsOf(await desktopShell.ipcCalls()))
            .toContain('app_create')
          const order = commandsOf(await desktopShell.ipcCalls())
          expect(order.indexOf('ai_choice_write')).toBeLessThan(order.indexOf('app_create'))
          expect(order).not.toContain('create_project')
          await emitBuilderFrame(page, {
            v: 1,
            type: 'ready',
            app: { name: 'Nouvelle app', logo: null },
            locale: 'fr',
            provider: { kind: 'anthropic', model: 'claude-sonnet-4-5' },
            endpoint: null,
          })
          await expect(page.getByTestId(ID.panel)).toBeVisible()
          await expect(page.getByTestId(SCREEN.welcome)).toHaveCount(0)
        })
      }
    )
  })

  test(
    'APP-DESKTOP-FIRST-RUN-005: should make the first app in this same window once the AI is kept, the panel beside it',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a first launch, "from a description", with the person's own account entered
      await desktopShell.open('shell', FIRST_LAUNCH)
      await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()
      await page.getByTestId(SCREEN.aiChoice).getByTestId(SCREEN.aiOwnKey).click()
      await page.getByTestId(SCREEN.ownKeyService).selectOption('anthropic')
      await page.getByTestId(SCREEN.ownKeyInput).fill('atelier-lune-test-key')

      // WHEN: the person saves the key
      await page.getByTestId(SCREEN.ownKeySave).click()

      // THEN: the key is kept first, then the app is made from the description, in this window
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('app_create')
      const calls = await desktopShell.ipcCalls()
      const order = commandsOf(calls)
      expect(order.indexOf('ai_choice_write')).toBeLessThan(order.indexOf('app_create'))
      expect(calls.find((call) => call.cmd === 'app_create')?.payload).toEqual({
        door: 'description',
      })
      // AND: no folder is asked, no other window is opened, and no path crosses the window
      expect(order).not.toContain('create_project')
      expect(order).not.toContain('open_welcome_window')

      // WHEN: the new app's builder is ready
      await emitBuilderFrame(page, {
        v: 1,
        type: 'ready',
        app: { name: 'Nouvelle app', logo: null },
        locale: 'en',
        provider: { kind: 'anthropic', model: 'claude-sonnet-4-5' },
        endpoint: null,
      })

      // THEN: the same window shows the panel, Welcome gone
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await expect(page.getByTestId(SCREEN.welcome)).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-FIRST-RUN-002: should offer exactly three equal ways to start and ask nothing else first',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a first launch
      await desktopShell.open('shell', FIRST_LAUNCH)

      // WHEN: Welcome shows
      const welcome = page.getByTestId(SCREEN.welcome)
      await expect(welcome).toBeVisible()

      // THEN: three doors, from a tool, from a ready-made app, from a description, the same size
      const doors = welcome.getByTestId(SCREEN.welcomeDoor)
      await expect(doors).toHaveCount(3)
      const kinds = await doors.evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-door'))
      )
      expect([...kinds].sort()).toEqual(['describe', 'template', 'tool'])
      const widths = await doors.evaluateAll((elements) =>
        elements.map((element) => Math.round(element.getBoundingClientRect().width))
      )
      expect(new Set(widths).size).toBe(1)
      // AND: nothing else is asked first: no field to fill
      await expect(welcome.getByRole('textbox')).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-FIRST-RUN-003: should show the AI choice next, with no model, port, path or file format named before it',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Welcome on a first launch
      await desktopShell.open('shell', FIRST_LAUNCH)
      const welcome = page.getByTestId(SCREEN.welcome)
      await expect(welcome).toBeVisible()
      const welcomeText = await welcome.innerText()

      // WHEN: the person picks "from a description"
      await welcome.locator('[data-door="describe"]').click()

      // THEN: the AI choice comes next
      await expect(page.getByTestId(SCREEN.aiChoice)).toBeVisible()
      // AND: Welcome named no model, port, folder path or file format
      expect(welcomeText).not.toMatch(
        /ministral|qwen|llama|localhost|127\.0\.0\.1|:\d{4}\b|\/Users\/|\.ya?ml\b|\.json\b/i
      )
    }
  )
})
