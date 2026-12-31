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
  HANDED_MEASURED_SCORE,
  LOCAL_CHOICE,
  SCREEN_TEST_IDS as SCREEN,
  STUDIO_WINDOW,
  emitBuilderFrame,
  expectShownWithin,
  machineFacts,
  wheelToEnd,
} from '@/specs/helpers/builder-panel'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for Settings: the app's part and Sovrium's part
 *
 * Source: docs/user-stories/as-business-owner/desktop/settings.md
 * US: US-DESKTOP-SETTINGS
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked,
 * the studio's window ready.
 */

/** The studio's window, with Settings open. */
async function openSettings(
  page: Page,
  open: (target: 'shell', ipc: typeof STUDIO_WINDOW) => Promise<void>
): Promise<void> {
  await open('shell', STUDIO_WINDOW)
  await emitBuilderFrame(page, ATELIER_READY)
  await page.getByTestId(SCREEN.openSettings).click()
  await expect(page.getByTestId(SCREEN.settings)).toBeVisible()
}

/** The recommendation under the AI in use (L2, DEC-1983). */
const RECOMMENDATION = 'To build a whole app, your own key works best, then Sovrium Cloud AI.'
const RECOMMENDATION_FR =
  'Pour construire toute une app, ta propre clé marche le mieux, puis l’IA Sovrium Cloud.'

/** What the person may have kept, as `ai_choice_read` answers it, and what the builder then names. */
const KEPT = [
  { what: 'nothing kept yet', read: { choice: null, hasKey: false }, provider: null },
  {
    what: 'a local model',
    read: LOCAL_CHOICE,
    provider: { kind: 'ollama', model: 'ministral-3:8b' },
  },
  {
    what: 'an own key',
    read: { choice: { kind: 'mistral', model: 'mistral-medium-latest' }, hasKey: true },
    provider: { kind: 'mistral', model: 'mistral-medium-latest' },
  },
] as const

/** Where a line of Sovrium's part stands: under the AI in use, before the next row, or elsewhere. */
const placeOf = async (line: Locator): Promise<string> =>
  line.evaluate(
    (element, ids) => {
      const ai = document.querySelector(`[data-testid="${ids.ai}"]`)
      const next = document.querySelector(`[data-testid="${ids.next}"]`)
      if (ai === null || next === null) return 'a row is missing'
      const afterAi =
        ai.contains(element) ||
        (ai.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      const beforeNext =
        (next.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_PRECEDING) !== 0
      return afterAi && beforeNext ? 'under the AI in use' : 'elsewhere'
    },
    { ai: SCREEN.ai, next: SCREEN.ownTool }
  )

test.describe('US-DESKTOP-SETTINGS: Settings', () => {
  // -001 holds the three rows it always held; -010, Passwords and keys between them (DEC-1955
  // point 4).
  test(
    "APP-DESKTOP-SETTINGS-001: should list, under the app's name, Put online, Host it yourself and the app's folder",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      // WHEN: the person opens Settings
      await openSettings(page, desktopShell.open)

      // THEN: the app's part is titled with the app's name and holds its three rows, in order
      const part = page.getByTestId(SCREEN.settingsAppPart)
      await expect(part).toContainText('Atelier Lune')
      const rows = await part
        .locator('[data-testid^="settings-row-"]')
        .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-testid')))
      // The Name row stands above them, held by -012; Passwords and keys, by -010
      expect(rows.filter((id) => id !== SCREEN.name && id !== SCREEN.secrets)).toEqual([
        SCREEN.putOnline,
        SCREEN.hostYourself,
        SCREEN.folder,
      ])
    }
  )

  test(
    'APP-DESKTOP-SETTINGS-002: should list, for all apps, the AI in use, the own AI tool, the language and updates',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window on a local model
      // WHEN: the person opens Settings
      await openSettings(page, desktopShell.open)

      // THEN: Sovrium's part holds its four rows, in order
      const part = page.getByTestId(SCREEN.settingsSovriumPart)
      const rows = await part
        .locator('[data-testid^="settings-row-"]')
        .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-testid')))
      expect(rows).toEqual([SCREEN.ai, SCREEN.ownTool, SCREEN.language, SCREEN.updates])
    }
  )

  test(
    'APP-DESKTOP-SETTINGS-007: should show no port, no log and no file format',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      // WHEN: the person opens Settings
      await openSettings(page, desktopShell.open)

      // THEN: nothing technical shows
      const text = await page.getByTestId(SCREEN.settings).innerText()
      expect(text).not.toMatch(
        /\bport\b|localhost|127\.0\.0\.1|\blogs?\b|\.ya?ml\b|\.json\b|stdout|stderr/i
      )
    }
  )

  test(
    'APP-DESKTOP-SETTINGS-008: should show no price, plan or amount, and name the AI in use in plain words',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window on a local model
      // WHEN: the person opens Settings
      await openSettings(page, desktopShell.open)

      // THEN: no price shows anywhere
      const text = await page.getByTestId(SCREEN.settings).innerText()
      expect(text).not.toMatch(/[€$£]|\d+\s?(EUR|USD)|\/\s?mo(nth)?\b|per month|par mois/i)
      // AND: the AI row names the AI without its technical tag
      const ai = await page.getByTestId(SCREEN.ai).innerText()
      expect(ai.length).toBeGreaterThan(0)
      expect(ai).not.toContain('ministral-3:8b')
    }
  )

  test(
    "APP-DESKTOP-SETTINGS-010: should list Passwords and keys between Host it yourself and the app's folder once secrets can be kept",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window, Sovrium able to keep its passwords and keys
      // WHEN: the person opens Settings
      await openSettings(page, desktopShell.open)

      // THEN: Passwords and keys stands in the app's part, between Host it yourself and the folder
      const rows = await page
        .getByTestId(SCREEN.settingsAppPart)
        .locator('[data-testid^="settings-row-"]')
        .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-testid')))
      // The Name row stands above them, held by -012
      expect(rows.filter((id) => id !== SCREEN.name)).toEqual([
        SCREEN.putOnline,
        SCREEN.hostYourself,
        SCREEN.secrets,
        SCREEN.folder,
      ])
    }
  )

  test(
    'APP-DESKTOP-SETTINGS-011: should scroll Settings taller than the window down to its last row',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a window too short for both parts of Settings
      await page.setViewportSize({ width: 1280, height: 320 })
      await openSettings(page, desktopShell.open)
      const last = page.getByTestId(SCREEN.updates)
      await expect(last).not.toBeInViewport()

      // WHEN: the person scrolls Settings with the mouse wheel
      await wheelToEnd(page, page.getByTestId(SCREEN.settingsAppPart))

      // THEN: Check for updates, the last row, comes into view inside Settings
      await expectShownWithin(last, page.getByTestId(SCREEN.settings))
    }
  )

  test(
    "APP-DESKTOP-SETTINGS-012: should open the app's part on a Name row showing the app's name, with a way to rename it",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      // WHEN: the person opens Settings
      await openSettings(page, desktopShell.open)

      // THEN: the first row of the app's part is Name, holding the studio's name and a Rename button
      const part = page.getByTestId(SCREEN.settingsAppPart)
      const rows = await part
        .locator('[data-testid^="settings-row-"]')
        .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-testid')))
      expect(rows[0]).toBe(SCREEN.name)
      const name = part.getByTestId(SCREEN.name)
      await expect(name).toContainText('Atelier Lune')
      await expect(name.getByRole('button')).toHaveCount(1)
      // AND: the rename form is closed until the person asks for it
      await expect(page.getByTestId(SCREEN.renameInput)).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-SETTINGS-014: should recommend the own key, then Sovrium Cloud AI, directly under the AI in use whatever is kept, and show no measured score',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      for (const kept of KEPT) {
        // GIVEN: the studio's window, with nothing kept, a local model whose score is published,
        // then the person's own key
        await desktopShell.open('shell', {
          responses: {
            ...STUDIO_WINDOW.responses,
            machine_facts: { ...machineFacts(16), measuredScores: [HANDED_MEASURED_SCORE] },
            ai_choice_read: kept.read,
          },
        })
        await emitBuilderFrame(page, { ...ATELIER_READY, provider: kept.provider })

        // WHEN: the person opens Settings
        await page.getByTestId(SCREEN.openSettings).click()
        await expect(page.getByTestId(SCREEN.settings)).toBeVisible()

        // THEN: one line, directly under the AI in use, recommends the own key, then Sovrium Cloud AI
        const line = page.getByTestId(SCREEN.settingsSovriumPart).getByText(RECOMMENDATION, {
          exact: true,
        })
        await expect(line, kept.what).toHaveCount(1)
        expect(await placeOf(line), kept.what).toBe('under the AI in use')
        // AND: no measured score anywhere in Settings, even for a kept model that has one
        const settings = await page.getByTestId(SCREEN.settings).innerText()
        expect(settings, kept.what).not.toMatch(/Measured score|Score mesuré/)
      }

      // GIVEN: the studio's window on its local model, in French
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'fr'] })
      )
      await desktopShell.open('shell', STUDIO_WINDOW)
      await emitBuilderFrame(page, { ...ATELIER_READY, locale: 'fr' })

      // WHEN: the person opens Settings
      await page.getByTestId(SCREEN.openSettings).click()

      // THEN: the line is in French, under the AI in use
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      const line = page.getByTestId(SCREEN.settingsSovriumPart).getByText(RECOMMENDATION_FR, {
        exact: true,
      })
      await expect(line).toHaveCount(1)
      expect(await placeOf(line)).toBe('under the AI in use')
    }
  )

  test(
    'APP-DESKTOP-SETTINGS-REGRESSION: Settings holds the two parts, with nothing technical and no price',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step("APP-DESKTOP-SETTINGS-001: the app's part, its three rows", async () => {
        await openSettings(page, desktopShell.open)
        const part = page.getByTestId(SCREEN.settingsAppPart)
        await expect(part).toContainText('Atelier Lune')
        expect(
          (
            await part
              .locator('[data-testid^="settings-row-"]')
              .evaluateAll((elements) =>
                elements.map((element) => element.getAttribute('data-testid'))
              )
          ).filter((id) => id !== SCREEN.name && id !== SCREEN.secrets)
        ).toEqual([SCREEN.putOnline, SCREEN.hostYourself, SCREEN.folder])
      })

      await test.step("APP-DESKTOP-SETTINGS-010: Passwords and keys, between Host it yourself and the app's folder", async () => {
        const rows = await page
          .getByTestId(SCREEN.settingsAppPart)
          .locator('[data-testid^="settings-row-"]')
          .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-testid')))
        expect(rows.filter((id) => id !== SCREEN.name)).toEqual([
          SCREEN.putOnline,
          SCREEN.hostYourself,
          SCREEN.secrets,
          SCREEN.folder,
        ])
      })

      await test.step("APP-DESKTOP-SETTINGS-012: the app's part opens on its Name row", async () => {
        const part = page.getByTestId(SCREEN.settingsAppPart)
        const rows = await part
          .locator('[data-testid^="settings-row-"]')
          .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-testid')))
        expect(rows[0]).toBe(SCREEN.name)
        await expect(part.getByTestId(SCREEN.name)).toContainText('Atelier Lune')
        await expect(part.getByTestId(SCREEN.name).getByRole('button')).toHaveCount(1)
        await expect(page.getByTestId(SCREEN.renameInput)).toHaveCount(0)
      })

      await test.step("APP-DESKTOP-SETTINGS-002: Sovrium's part", async () => {
        await expect(
          page.getByTestId(SCREEN.settingsSovriumPart).getByTestId(SCREEN.ai)
        ).toBeVisible()
      })

      await test.step('APP-DESKTOP-SETTINGS-007: no port, no log, no file format', async () => {
        expect(await page.getByTestId(SCREEN.settings).innerText()).not.toMatch(
          /\bport\b|localhost|127\.0\.0\.1|\blogs?\b|\.ya?ml\b|\.json\b|stdout|stderr/i
        )
      })

      await test.step('APP-DESKTOP-SETTINGS-008: no price, and the AI named in plain words', async () => {
        expect(await page.getByTestId(SCREEN.settings).innerText()).not.toMatch(
          /[€$£]|\d+\s?(EUR|USD)|\/\s?mo(nth)?\b|per month|par mois/i
        )
        const ai = await page.getByTestId(SCREEN.ai).innerText()
        expect(ai.length).toBeGreaterThan(0)
        expect(ai).not.toContain('ministral-3:8b')
      })

      await test.step('APP-DESKTOP-SETTINGS-014: the recommendation directly under the AI in use, whatever is kept, and no measured score', async () => {
        for (const kept of KEPT) {
          await desktopShell.open('shell', {
            responses: {
              ...STUDIO_WINDOW.responses,
              machine_facts: { ...machineFacts(16), measuredScores: [HANDED_MEASURED_SCORE] },
              ai_choice_read: kept.read,
            },
          })
          await emitBuilderFrame(page, { ...ATELIER_READY, provider: kept.provider })
          await page.getByTestId(SCREEN.openSettings).click()
          await expect(page.getByTestId(SCREEN.settings)).toBeVisible()
          const line = page.getByTestId(SCREEN.settingsSovriumPart).getByText(RECOMMENDATION, {
            exact: true,
          })
          await expect(line, kept.what).toHaveCount(1)
          expect(await placeOf(line), kept.what).toBe('under the AI in use')
          const settings = await page.getByTestId(SCREEN.settings).innerText()
          expect(settings, kept.what).not.toMatch(/Measured score|Score mesuré/)
        }
      })

      await test.step('APP-DESKTOP-SETTINGS-011: a short window scrolls Settings to its last row', async () => {
        await page.setViewportSize({ width: 1280, height: 320 })
        await wheelToEnd(page, page.getByTestId(SCREEN.settingsAppPart))
        await expectShownWithin(page.getByTestId(SCREEN.updates), page.getByTestId(SCREEN.settings))
      })

      await test.step('APP-DESKTOP-SETTINGS-014: on a French computer, the recommendation in French under the AI in use', async () => {
        await page.addInitScript(() =>
          Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'fr'] })
        )
        await desktopShell.open('shell', STUDIO_WINDOW)
        await emitBuilderFrame(page, { ...ATELIER_READY, locale: 'fr' })
        await page.getByTestId(SCREEN.openSettings).click()
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        const line = page.getByTestId(SCREEN.settingsSovriumPart).getByText(RECOMMENDATION_FR, {
          exact: true,
        })
        await expect(line).toHaveCount(1)
        expect(await placeOf(line)).toBe('under the AI in use')
      })
    }
  )
})
