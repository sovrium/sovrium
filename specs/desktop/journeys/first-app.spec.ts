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
  QUESTION,
  SCREEN_TEST_IDS as SCREEN,
  TURN,
  CHANGE,
  commandsOf,
  emitBuilderFrame,
  emitShellEvent,
} from '@/specs/helpers/builder-panel'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the journey from the first launch to the first change asked for
 *
 * Source: docs/user-stories/as-business-owner/desktop/journeys/first-app.md
 * US: US-DESKTOP-JOURNEYS-FIRST-APP
 *
 * One person, one window, every screen on the way: Welcome, the AI choice, the
 * new app's panel, the first request and its change. The window's front end
 * runs in the desktop shell harness with its IPC mocked; the builder is played
 * by emitting its frames. What the AI does with the sentence is the builder's
 * (`specs/cli/commands/assist.spec.ts`); the real window end to end is the
 * `@desktop-bundle` tier's.
 */

const SENTENCE = 'People sign in, then see the suppliers list'

/** `ready` of the new app, made from a description, on the person's own account. */
const NEW_APP_READY = {
  v: 1,
  type: 'ready',
  app: { name: 'Négoce Durand', logo: null },
  locale: 'en',
  provider: { kind: 'anthropic', model: 'claude-sonnet-4-5' },
  endpoint: null,
} as const

/** From Welcome to the new app's panel, with the person's own account. */
async function makeFirstAppWithOwnKey(page: Page): Promise<void> {
  await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()
  await page.getByTestId(SCREEN.aiChoice).getByTestId(SCREEN.aiOwnKey).click()
  await page.getByTestId(SCREEN.ownKeyService).selectOption('anthropic')
  await page.getByTestId(SCREEN.ownKeyInput).fill('negoce-durand-account-key')
  await page.getByTestId(SCREEN.ownKeySave).click()
}

test.describe('US-DESKTOP-JOURNEYS-FIRST-APP: from the first launch to the first change', () => {
  test(
    'APP-DESKTOP-JOURNEYS-FIRST-APP-001: should make the app in this window and send the first sentence as written',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a first launch, the person picks "from a description" and keeps their own key
      await desktopShell.open('shell', FIRST_LAUNCH)
      await makeFirstAppWithOwnKey(page)
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('app_create')
      await emitBuilderFrame(page, NEW_APP_READY)

      // WHEN: the person writes their first sentence and sends it
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await expect(page.getByTestId(SCREEN.welcome)).toHaveCount(0)
      await page.getByTestId(ID.input).fill(SENTENCE)
      await page.getByTestId(ID.send).click()

      // THEN: the sentence reaches the AI exactly as written
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_send')?.payload
        )
        .toMatchObject({ text: SENTENCE })
      // AND: the chat shows it as the person's, and no other window was opened
      await expect(page.getByTestId(ID.panel)).toContainText(SENTENCE)
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('open_welcome_window')
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-FIRST-APP-002: should show the question, the steps and the change, with no plan card, then open the suppliers list',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the first app open, the sentence sent
      await desktopShell.open('shell', FIRST_LAUNCH)
      await makeFirstAppWithOwnKey(page)
      await emitBuilderFrame(page, NEW_APP_READY)
      await page.getByTestId(ID.input).fill(SENTENCE)
      await page.getByTestId(ID.send).click()

      // WHEN: the AI asks one question
      await emitBuilderFrame(page, {
        v: 1,
        type: 'question',
        turnId: TURN,
        questionId: QUESTION,
        text: 'Who may sign in?',
        choices: ['Only people I invite', 'Anyone with an email'],
      })

      // THEN: the question offers its choices, and no plan card is drawn
      await expect(page.getByTestId(ID.choice)).toHaveCount(2)
      await expect(page.getByTestId(ID.plan)).toHaveCount(0)

      // WHEN: the person answers with a choice
      await page.getByTestId(ID.choice).filter({ hasText: 'Only people I invite' }).click()

      // THEN: the answer goes back as the reply to that question
      await expect
        .poll(async () =>
          (await desktopShell.ipcCalls())
            .filter((call) => call.cmd === 'builder_send')
            .map((call) => call.payload)
        )
        .toContainEqual(
          expect.objectContaining({ text: 'Only people I invite', inReplyTo: QUESTION })
        )

      // WHEN: the AI works, then reports the change
      await emitBuilderFrame(page, {
        v: 1,
        type: 'progress',
        turnId: TURN,
        steps: [
          { text: 'People now sign in to use the app', state: 'done' },
          { text: 'Adding the suppliers list', state: 'doing' },
        ],
      })
      await expect(page.getByTestId(ID.step)).toHaveCount(2)
      await emitBuilderFrame(page, {
        v: 1,
        type: 'change',
        turnId: TURN,
        changeId: CHANGE,
        text: 'People now sign in, then see the suppliers list.',
        show: { path: '/suppliers' },
        touchedData: false,
      })
      await emitBuilderFrame(page, { v: 1, type: 'done', turnId: TURN })

      // THEN: the change card says it, and "Show me" opens the suppliers list in the app
      const card = page.getByTestId(ID.change)
      await expect(card).toContainText('People now sign in, then see the suppliers list.')
      await card.getByTestId(ID.changeShow).click()
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_pane_show')?.payload
        )
        .toEqual({ path: '/suppliers' })
      // AND: the request is over: the message box takes the next one
      await expect(page.getByTestId(ID.stop)).toHaveCount(0)
      await expect(page.getByTestId(ID.input)).toBeEditable()
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-FIRST-APP-003: should have the app there during the download, then send the first sentence once the AI is ready',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a first launch, an AI on this computer chosen and its download started
      await desktopShell.open('shell', FIRST_LAUNCH)
      await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()
      await page.getByTestId(SCREEN.aiLocal).click()
      await page.getByTestId(SCREEN.modelProposal).first().getByRole('button').click()
      const pulling = { model: 'ministral-3:8b', completedBytes: 1e9, totalBytes: 5e9 }
      await emitShellEvent(page, 'local-model:progress', { ...pulling, phase: 'downloading' })

      // WHEN: the app is made while the AI is still on its way
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('app_create')
      await emitBuilderFrame(page, { ...NEW_APP_READY, provider: null })

      // THEN: the app's panel is there, the message box waits for the AI
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await expect(page.getByTestId(SCREEN.modelProgress)).toBeVisible()
      await expect(page.getByTestId(ID.send)).toBeDisabled()

      // WHEN: the AI is ready
      await emitShellEvent(page, 'local-model:progress', {
        ...pulling,
        completedBytes: 5e9,
        phase: 'ready',
      })

      // THEN: the person's first sentence reaches it
      await page.getByTestId(ID.input).fill(SENTENCE)
      await expect(page.getByTestId(ID.send)).toBeEnabled()
      await page.getByTestId(ID.send).click()
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_send')?.payload
        )
        .toMatchObject({ text: SENTENCE })
    }
  )

  test.describe('on a French computer', () => {
    test.use({ locale: 'fr-FR' })

    test(
      'APP-DESKTOP-JOURNEYS-FIRST-APP-004: should keep every screen in French from Welcome to the first sentence',
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopShell, page }) => {
        // GIVEN: a first launch on a computer whose language is French
        await desktopShell.open('shell', FIRST_LAUNCH)

        // WHEN: the person goes through Welcome and the AI choice
        await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()
        await expect(page.getByTestId(SCREEN.aiChoice)).toBeVisible()
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await makeFirstAppOwnKeyFromChoice(page)

        // AND: the new app's builder is ready in French
        await emitBuilderFrame(page, { ...NEW_APP_READY, locale: 'fr' })

        // THEN: the panel, its tabs and its message box are in French
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await expect(page.getByTestId(ID.tabChat)).toHaveText('Discussion')
        await expect(page.getByTestId(ID.tabHistory)).toHaveText('Historique')
        await expect(page.getByTestId(ID.input)).toHaveAttribute(
          'placeholder',
          'Décris un changement pour ton app'
        )
      }
    )

    // A French computer for the whole journey: the steps after the first set the app's own
    // language through its `ready` frame, so they read the same on either.
    test(
      'APP-DESKTOP-JOURNEYS-FIRST-APP-REGRESSION: from Welcome to the first change, in this window',
      { tag: ['@regression', '@domain:desktop'] },
      async ({ desktopShell, page }) => {
        await test.step('APP-DESKTOP-JOURNEYS-FIRST-APP-004: every screen in French', async () => {
          await desktopShell.open('shell', FIRST_LAUNCH)
          await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
          await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()
          await expect(page.getByTestId(SCREEN.aiChoice)).toBeVisible()
          await makeFirstAppOwnKeyFromChoice(page)
          await emitBuilderFrame(page, { ...NEW_APP_READY, locale: 'fr' })
          await expect(page.getByTestId(ID.tabChat)).toHaveText('Discussion')
          await expect(page.getByTestId(ID.input)).toHaveAttribute(
            'placeholder',
            'Décris un changement pour ton app'
          )
        })

        await test.step('APP-DESKTOP-JOURNEYS-FIRST-APP-001: the sentence sent as written', async () => {
          await desktopShell.open('shell', FIRST_LAUNCH)
          await makeFirstAppWithOwnKey(page)
          await expect
            .poll(async () => commandsOf(await desktopShell.ipcCalls()))
            .toContain('app_create')
          await emitBuilderFrame(page, NEW_APP_READY)
          await page.getByTestId(ID.input).fill(SENTENCE)
          await page.getByTestId(ID.send).click()
          await expect
            .poll(
              async () =>
                (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_send')?.payload
            )
            .toMatchObject({ text: SENTENCE })
          expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('open_welcome_window')
        })

        await test.step('APP-DESKTOP-JOURNEYS-FIRST-APP-002: question, change, Show me', async () => {
          await emitBuilderFrame(page, {
            v: 1,
            type: 'question',
            turnId: TURN,
            questionId: QUESTION,
            text: 'Who may sign in?',
            choices: ['Only people I invite', 'Anyone with an email'],
          })
          await expect(page.getByTestId(ID.choice)).toHaveCount(2)
          await page.getByTestId(ID.choice).filter({ hasText: 'Only people I invite' }).click()
          await expect
            .poll(async () =>
              (await desktopShell.ipcCalls())
                .filter((call) => call.cmd === 'builder_send')
                .map((call) => call.payload)
            )
            .toContainEqual(
              expect.objectContaining({ text: 'Only people I invite', inReplyTo: QUESTION })
            )
          await emitBuilderFrame(page, {
            v: 1,
            type: 'change',
            turnId: TURN,
            changeId: CHANGE,
            text: 'People now sign in, then see the suppliers list.',
            show: { path: '/suppliers' },
            touchedData: false,
          })
          await emitBuilderFrame(page, { v: 1, type: 'done', turnId: TURN })
          await page.getByTestId(ID.change).getByTestId(ID.changeShow).click()
          await expect
            .poll(
              async () =>
                (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_pane_show')
                  ?.payload
            )
            .toEqual({ path: '/suppliers' })
        })

        await test.step('APP-DESKTOP-JOURNEYS-FIRST-APP-003: the app waits for the downloaded AI', async () => {
          await desktopShell.open('shell', FIRST_LAUNCH)
          await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()
          await page.getByTestId(SCREEN.aiLocal).click()
          await page.getByTestId(SCREEN.modelProposal).first().getByRole('button').click()
          const pulling = { model: 'ministral-3:8b', completedBytes: 1e9, totalBytes: 5e9 }
          await emitShellEvent(page, 'local-model:progress', { ...pulling, phase: 'downloading' })
          await expect
            .poll(async () => commandsOf(await desktopShell.ipcCalls()))
            .toContain('app_create')
          await emitBuilderFrame(page, { ...NEW_APP_READY, provider: null })
          await expect(page.getByTestId(ID.send)).toBeDisabled()
          await emitShellEvent(page, 'local-model:progress', {
            ...pulling,
            completedBytes: 5e9,
            phase: 'ready',
          })
          await page.getByTestId(ID.input).fill(SENTENCE)
          await expect(page.getByTestId(ID.send)).toBeEnabled()
        })
      }
    )
  })
})

/** The own-key entry, from the AI choice already showing. */
async function makeFirstAppOwnKeyFromChoice(page: Page): Promise<void> {
  await page.getByTestId(SCREEN.aiChoice).getByTestId(SCREEN.aiOwnKey).click()
  await page.getByTestId(SCREEN.ownKeyService).selectOption('anthropic')
  await page.getByTestId(SCREEN.ownKeyInput).fill('negoce-durand-account-key')
  await page.getByTestId(SCREEN.ownKeySave).click()
}
