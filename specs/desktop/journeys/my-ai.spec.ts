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
  commandsOf,
  emitBuilderFrame,
  emitShellEvent,
} from '@/specs/helpers/builder-panel'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for choosing and changing one's AI after the first app: another
 * account, the AI on this computer, one's own AI tool, the language
 *
 * Source: docs/user-stories/as-business-owner/desktop/journeys/my-ai.md
 * US: US-DESKTOP-JOURNEYS-MY-AI
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked.
 * That the next request in every window goes to the new AI is the builder's
 * (`CLI-ASSIST-013`, `specs/cli/commands/assist.spec.ts`).
 */

/** The studio's window on the person's Anthropic account, Settings open. */
const ANTHROPIC_READY = {
  ...ATELIER_READY,
  provider: { kind: 'anthropic', model: 'claude-sonnet-4-5' },
  endpoint: null,
} as const

async function openSettingsOnAnthropic(
  page: Page,
  open: (
    target: 'shell',
    ipc: { readonly responses: Readonly<Record<string, unknown>> }
  ) => Promise<void>,
  responses: Readonly<Record<string, unknown>> = {}
): Promise<void> {
  await open('shell', { responses: { ...STUDIO_WINDOW.responses, ...responses } })
  await emitBuilderFrame(page, ANTHROPIC_READY)
  await page.getByTestId(SCREEN.openSettings).click()
  await expect(page.getByTestId(SCREEN.settings)).toBeVisible()
}

test.describe('US-DESKTOP-JOURNEYS-MY-AI: choose and change my AI', () => {
  test(
    'APP-DESKTOP-JOURNEYS-MY-AI-001: should name the new AI in Settings once the person changed account',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio on the person's Anthropic account, Settings naming it
      await openSettingsOnAnthropic(page, desktopShell.open, {
        ai_choice_write: { saved: true },
      })
      await expect(page.getByTestId(SCREEN.ai)).toContainText('Anthropic')

      // WHEN: the person changes to their Mistral account
      await page.getByTestId(SCREEN.ai).click()
      await page.getByTestId(SCREEN.aiChoice).getByTestId(SCREEN.aiOwnKey).click()
      await page.getByTestId(SCREEN.ownKeyService).selectOption('mistral')
      await page.getByTestId(SCREEN.ownKeyInput).fill('atelier-lune-mistral-key')
      await page.getByTestId(SCREEN.ownKeySave).click()
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('ai_choice_write')

      // THEN: back in Settings, the AI in use is Mistral, and Anthropic is named no more
      await expect(page.getByTestId(SCREEN.settings)).toBeVisible()
      await expect(page.getByTestId(SCREEN.ai)).toContainText('Mistral')
      await expect(page.getByTestId(SCREEN.ai)).not.toContainText('Anthropic')
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-MY-AI-002: should switch to the AI on this computer by downloading it, the chat waiting until it is ready',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio on the person's Anthropic account, Settings open
      await openSettingsOnAnthropic(page, desktopShell.open)

      // WHEN: the person chooses the AI on this computer and its proposed model
      await page.getByTestId(SCREEN.ai).click()
      await page.getByTestId(SCREEN.aiLocal).click()
      await page.getByTestId(SCREEN.modelProposal).first().getByRole('button').click()

      // THEN: the download is asked for, and the local choice is never written by the window
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('local_model_pull')
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('ai_choice_write')

      // WHEN: the download is under way and the person goes back to the chat
      const pulling = { model: 'ministral-3:8b', completedBytes: 1e9, totalBytes: 5e9 }
      await emitShellEvent(page, 'local-model:progress', { ...pulling, phase: 'downloading' })
      await page
        .getByRole('button', { name: /^(Back|Retour)/ })
        .first()
        .click()
      await page
        .getByRole('button', { name: /^(Back|Retour)/ })
        .first()
        .click()
      await page
        .getByRole('button', { name: /^(Back|Retour)/ })
        .first()
        .click()
      await expect(page.getByTestId(ID.panel)).toBeVisible()

      // THEN: the chat says the AI is on its way and nothing can be sent yet
      await expect(page.getByTestId(SCREEN.modelProgress)).toBeVisible()
      await expect(page.getByTestId(ID.send)).toBeDisabled()

      // WHEN: the model is ready
      await emitShellEvent(page, 'local-model:progress', {
        ...pulling,
        completedBytes: 5e9,
        phase: 'ready',
      })

      // THEN: the next request can be sent
      await page.getByTestId(ID.input).fill('Add a due date to invoices')
      await expect(page.getByTestId(ID.send)).toBeEnabled()
    }
  )

  // RED: "Use your own AI tool" is not built (the row does nothing yet).
  test.fixme(
    'APP-DESKTOP-JOURNEYS-MY-AI-003: should connect my own AI tool after a confirmation naming every app it will reach',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Settings, with Claude Desktop found on this computer and two apps in the list
      await openSettingsOnAnthropic(page, desktopShell.open, {
        ai_tools_list: [{ id: 'claude-desktop', name: 'Claude Desktop', connected: false }],
        ai_tool_connect: null,
      })

      // WHEN: the person chooses "Use your own AI tool"
      await page.getByTestId(SCREEN.ownTool).click()

      // THEN: the tools found on this computer are listed by name, each with Connect
      await expect(page.getByText('Claude Desktop')).toBeVisible()
      const connect = page.getByRole('button', { name: /^(Connect|Connecter)/ })
      await expect(connect).toBeVisible()

      // WHEN: the person chooses Connect
      await connect.click()

      // THEN: a confirmation names every app the tool will reach, and nothing is written yet
      const confirmation = page.getByRole('alertdialog').or(page.getByRole('dialog'))
      await expect(confirmation).toContainText('Atelier Lune')
      await expect(confirmation).toContainText('Boulangerie Martin')
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('ai_tool_connect')

      // WHEN: the person confirms
      await confirmation.getByRole('button', { name: /^(Connect|Connecter)/ }).click()

      // THEN: the native side connects that tool, by its id
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'ai_tool_connect')?.payload
        )
        .toEqual({ id: 'claude-desktop' })
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-MY-AI-004: should put the whole window in French at once when the person chooses it in Settings',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio in English, Settings open
      await openSettingsOnAnthropic(page, desktopShell.open)
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')

      // WHEN: the person chooses French
      await page.getByTestId('settings-language').selectOption('fr')

      // THEN: Settings is in French at once, with nothing to restart
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      await expect(page.getByTestId(SCREEN.settings)).toContainText('Langue')

      // WHEN: the person goes back to the panel
      await page
        .getByRole('button', { name: /^(Back|Retour)/ })
        .first()
        .click()

      // THEN: the panel's tabs and message box are in French too
      await expect(page.getByTestId(ID.tabChat)).toHaveText('Discussion')
      await expect(page.getByTestId(ID.tabHistory)).toHaveText('Historique')
      await expect(page.getByTestId(ID.input)).toHaveAttribute(
        'placeholder',
        'Décris un changement pour ton app'
      )
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-MY-AI-REGRESSION: change account, to the local AI, then to French',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-JOURNEYS-MY-AI-001: the new account named in Settings', async () => {
        await openSettingsOnAnthropic(page, desktopShell.open, {
          ai_choice_write: { saved: true },
        })
        await page.getByTestId(SCREEN.ai).click()
        await page.getByTestId(SCREEN.aiChoice).getByTestId(SCREEN.aiOwnKey).click()
        await page.getByTestId(SCREEN.ownKeyService).selectOption('mistral')
        await page.getByTestId(SCREEN.ownKeyInput).fill('atelier-lune-mistral-key')
        await page.getByTestId(SCREEN.ownKeySave).click()
        await expect(page.getByTestId(SCREEN.settings)).toBeVisible()
        await expect(page.getByTestId(SCREEN.ai)).toContainText('Mistral')
        await expect(page.getByTestId(SCREEN.ai)).not.toContainText('Anthropic')
      })

      await test.step('APP-DESKTOP-JOURNEYS-MY-AI-004: French at once from Settings', async () => {
        await openSettingsOnAnthropic(page, desktopShell.open)
        await page.getByTestId('settings-language').selectOption('fr')
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await page
          .getByRole('button', { name: /^(Back|Retour)/ })
          .first()
          .click()
        await expect(page.getByTestId(ID.tabChat)).toHaveText('Discussion')
      })

      await test.step('APP-DESKTOP-JOURNEYS-MY-AI-002: to the local AI, by its download', async () => {
        await openSettingsOnAnthropic(page, desktopShell.open)
        await page.getByTestId(SCREEN.ai).click()
        await page.getByTestId(SCREEN.aiLocal).click()
        await page.getByTestId(SCREEN.modelProposal).first().getByRole('button').click()
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('local_model_pull')
        expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('ai_choice_write')
      })
    }
  )
})
