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
  FIRST_LAUNCH,
  PANEL_TEST_IDS as ID,
  SCREEN_TEST_IDS as SCREEN,
  STUDIO_WINDOW,
  TURN,
  commandsOf,
  emitBuilderFrame,
  emitShellEvent,
} from '@/specs/helpers/builder-panel'

/**
 * E2E Tests for being told what is wrong and what to do: an app that cannot
 * start, an AI that does not answer, a download that stops, a refusal of the
 * computer, the AI's helper stopping
 *
 * Source: docs/user-stories/as-business-owner/desktop/journeys/told-what-to-do.md
 * US: US-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked;
 * the native side's states and the builder's frames are played as they come.
 * Whether the native side reports each failure at all (a port taken, Ollama
 * stopped, the builder gone) is the native side's (cargo test, the real-bundle
 * tier).
 */

/** The studio's folder, as the native side knows it and the window must never show. */
const STUDIO_DIR = '/Users/claire/Documents/Sovrium/Atelier Lune'
const STUDIO_PROJECT = {
  dir: STUDIO_DIR,
  configFile: `${STUDIO_DIR}/app.yaml`,
  name: 'Atelier Lune',
  template: null,
  aiWritesSupported: true,
  aiWrites: false,
} as const

/** The studio's window when its engine could not start, with what the engine last printed. */
const failedToStart = (message: string, tail: readonly string[]) => ({
  responses: {
    ...STUDIO_WINDOW.responses,
    shell_snapshot: {
      state: { kind: 'failed', message, tail },
      project: STUDIO_PROJECT,
      engine: null,
    },
  },
})

test.describe('US-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO: told what is wrong and what to do', () => {
  test(
    'APP-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO-001: should say in plain words that the app cannot start, with no log, port or folder, and offer to try again',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's engine could not start because its address is taken
      await desktopShell.open(
        'shell',
        failedToStart('Port 4823 is already in use', [
          'error: listen EADDRINUSE: address already in use 127.0.0.1:4823',
          '    at Server.listen (node:net:1872:7)',
        ])
      )

      // WHEN: the window shows
      await expect(page.getByRole('button', { name: /Try again|Réessayer/ })).toBeVisible()

      // THEN: no log line, port or folder path is shown
      const body = page.locator('body')
      await expect(body).not.toContainText('EADDRINUSE')
      await expect(body).not.toContainText('4823')
      await expect(body).not.toContainText(STUDIO_DIR)
      await expect(body).not.toContainText('node:net')

      // GIVEN: the studio's engine could not start because its file does not load
      await desktopShell.open(
        'shell',
        failedToStart('app.yaml: tables[0].fields[2].type: unknown field type "emial"', [
          'ParseError: Expected one of text, email, number at tables[0].fields[2].type',
        ])
      )

      // THEN: the window says the app needs a repair, in words, without the file's details
      await expect(page.getByRole('button', { name: /Try again|Réessayer/ })).toBeVisible()
      await expect(body).not.toContainText('tables[0]')
      await expect(body).not.toContainText('app.yaml')
      await expect(body).not.toContainText('ParseError')
      await expect(body).not.toContainText(STUDIO_DIR)
    }
  )

  test(
    "APP-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO-002: should say the AI is not answering, ask no other AI, and give the person's words back",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window, its AI on this computer
      await desktopShell.open('shell', STUDIO_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      const request = 'Add a due date to invoices'
      await page.getByTestId(ID.input).fill(request)
      await page.getByTestId(ID.send).click()

      // WHEN: the builder says the AI does not answer (Ollama stopped)
      await emitBuilderFrame(page, {
        v: 1,
        type: 'error',
        turnId: TURN,
        code: 'provider-unreachable',
        text: 'Ollama is not answering on this computer. Open Ollama, then send your request again.',
      })

      // THEN: the chat says so in one sentence, with what to do
      await expect(page.getByTestId(ID.error)).toContainText(
        'Open Ollama, then send your request again.'
      )
      // AND: the person's words are back in the box, ready to send again, and no AI was changed
      await expect(page.getByTestId(ID.input)).toHaveValue(request)
      await expect(page.getByTestId(ID.send)).toBeEnabled()
      await expect(page.getByTestId(ID.stop)).toHaveCount(0)
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('ai_choice_write')
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO-003: should say a download stopped and pick it up again on Try again',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a first app made while its AI downloads
      await desktopShell.open('shell', FIRST_LAUNCH)
      await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()
      await page.getByTestId(SCREEN.aiLocal).click()
      await page.getByTestId(SCREEN.modelProposal).first().getByRole('button').click()
      const pulling = { model: 'ministral-3:8b', completedBytes: 2e9, totalBytes: 5e9 }
      await emitShellEvent(page, 'local-model:progress', { ...pulling, phase: 'downloading' })
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('app_create')
      await emitBuilderFrame(page, {
        ...ATELIER_READY,
        app: { name: 'Nouvelle app', logo: null },
        provider: null,
      })

      // WHEN: the download stops (the connection was lost)
      await emitShellEvent(page, 'local-model:progress', { ...pulling, phase: 'failed' })

      // THEN: the window says it stopped, as an alert, with one thing to do
      const shown = page.getByTestId(SCREEN.modelProgress)
      await expect(shown).toHaveAttribute('data-phase', 'failed')
      await expect(shown).toHaveAttribute('role', 'alert')
      expect(await shown.innerText()).not.toMatch(/\d{6,}|bytes|octets|ECONN|https?:/i)
      const pulls = commandsOf(await desktopShell.ipcCalls()).filter(
        (cmd) => cmd === 'local_model_pull'
      ).length

      // WHEN: the person chooses Try again
      await shown.getByRole('button').click()

      // THEN: the download is asked for again, and the message box still waits for it
      await expect
        .poll(
          async () =>
            commandsOf(await desktopShell.ipcCalls()).filter((cmd) => cmd === 'local_model_pull')
              .length
        )
        .toBe(pulls + 1)
      await expect(page.getByTestId(ID.send)).toBeDisabled()
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO-004: should show a refusal of the computer as its one sentence, until the person closes it',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window, the bakery's folder moved away since yesterday
      await desktopShell.open('shell', {
        responses: STUDIO_WINDOW.responses,
        failures: { apps_open: "This app's folder can no longer be found." },
      })
      await emitBuilderFrame(page, ATELIER_READY)

      // WHEN: the person chooses the bakery in the menu on the app's name
      await page.getByTestId(ID.appName).click()
      await page.getByTestId(SCREEN.appsMenuApp).filter({ hasText: 'Boulangerie Martin' }).click()

      // THEN: the panel says it in that one sentence, without a path
      const notice = page.getByTestId(ID.panel).getByRole('alert')
      await expect(notice).toHaveText("This app's folder can no longer be found.")
      await expect(notice).not.toContainText('/')

      // WHEN: the person closes it
      await notice.getByRole('button').click()

      // THEN: it is gone, and the panel is as it was
      await expect(page.getByTestId(ID.panel).getByRole('alert')).toHaveCount(0)
      await expect(page.getByTestId(ID.input)).toBeEditable()
    }
  )

  test(
    "APP-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO-005: should end a request the AI's helper could not finish, saying so, the box free again",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request under way, its first step done
      await desktopShell.open('shell', STUDIO_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await page.getByTestId(ID.input).fill('Add a calendar of invoices by due date')
      await page.getByTestId(ID.send).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'progress',
        turnId: TURN,
        steps: [
          { text: 'Added a due date to invoices', state: 'done' },
          { text: 'Adding a calendar of due dates', state: 'doing' },
        ],
      })
      await expect(page.getByTestId(ID.stop)).toBeVisible()

      // WHEN: the AI's helper stops unexpectedly and the window is told
      await emitBuilderFrame(page, {
        v: 1,
        type: 'error',
        turnId: TURN,
        code: 'internal',
        text: 'Something went wrong while changing your app. What was done is kept. Try your request again.',
      })

      // THEN: the chat says it, the Stop button is gone and the box takes a request again
      await expect(page.getByTestId(ID.error)).toContainText('What was done is kept.')
      await expect(page.getByTestId(ID.stop)).toHaveCount(0)
      await expect(page.getByTestId(ID.input)).toBeEditable()
      await expect(page.getByTestId(ID.send)).toBeEnabled()
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO-REGRESSION: each failure said plainly, with what to do',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO-001: cannot start, said plainly', async () => {
        await desktopShell.open(
          'shell',
          failedToStart('Port 4823 is already in use', [
            'error: listen EADDRINUSE: address already in use 127.0.0.1:4823',
            '    at Server.listen (node:net:1872:7)',
          ])
        )
        await expect(page.getByRole('button', { name: /Try again|Réessayer/ })).toBeVisible()
        const body = page.locator('body')
        await expect(body).not.toContainText('EADDRINUSE')
        await expect(body).not.toContainText('4823')
        await expect(body).not.toContainText(STUDIO_DIR)
        await desktopShell.open(
          'shell',
          failedToStart('app.yaml: tables[0].fields[2].type: unknown field type "emial"', [
            'ParseError: Expected one of text, email, number at tables[0].fields[2].type',
          ])
        )
        await expect(page.getByRole('button', { name: /Try again|Réessayer/ })).toBeVisible()
        await expect(body).not.toContainText('tables[0]')
        await expect(body).not.toContainText('ParseError')
      })

      await test.step('APP-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO-002: the AI does not answer', async () => {
        await desktopShell.open('shell', STUDIO_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await page.getByTestId(ID.input).fill('Add a due date to invoices')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'provider-unreachable',
          text: 'Ollama is not answering on this computer. Open Ollama, then send your request again.',
        })
        await expect(page.getByTestId(ID.error)).toContainText('Open Ollama')
        await expect(page.getByTestId(ID.input)).toHaveValue('Add a due date to invoices')
        expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('ai_choice_write')
      })

      await test.step('APP-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO-005: the helper stops mid-request', async () => {
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'internal',
          text: 'Something went wrong while changing your app. What was done is kept. Try your request again.',
        })
        await expect(page.getByTestId(ID.error).last()).toContainText('What was done is kept.')
        await expect(page.getByTestId(ID.stop)).toHaveCount(0)
        await expect(page.getByTestId(ID.input)).toBeEditable()
      })

      await test.step('APP-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO-004: a refusal, then closed', async () => {
        await desktopShell.open('shell', {
          responses: STUDIO_WINDOW.responses,
          failures: { apps_open: "This app's folder can no longer be found." },
        })
        await emitBuilderFrame(page, ATELIER_READY)
        await page.getByTestId(ID.appName).click()
        await page.getByTestId(SCREEN.appsMenuApp).filter({ hasText: 'Boulangerie Martin' }).click()
        const notice = page.getByTestId(ID.panel).getByRole('alert')
        await expect(notice).toHaveText("This app's folder can no longer be found.")
        await notice.getByRole('button').click()
        await expect(page.getByTestId(ID.panel).getByRole('alert')).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO-003: a stopped download resumes', async () => {
        await desktopShell.open('shell', FIRST_LAUNCH)
        await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()
        await page.getByTestId(SCREEN.aiLocal).click()
        await page.getByTestId(SCREEN.modelProposal).first().getByRole('button').click()
        const pulling = { model: 'ministral-3:8b', completedBytes: 2e9, totalBytes: 5e9 }
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('app_create')
        await emitBuilderFrame(page, {
          ...ATELIER_READY,
          app: { name: 'Nouvelle app', logo: null },
          provider: null,
        })
        await emitShellEvent(page, 'local-model:progress', { ...pulling, phase: 'failed' })
        const shown = page.getByTestId(SCREEN.modelProgress)
        await expect(shown).toHaveAttribute('role', 'alert')
        await shown.getByRole('button').click()
        await expect
          .poll(
            async () =>
              commandsOf(await desktopShell.ipcCalls()).filter((cmd) => cmd === 'local_model_pull')
                .length
          )
          .toBe(2)
      })
    }
  )
})
