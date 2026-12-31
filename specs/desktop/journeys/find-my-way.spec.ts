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
  emitBuilderFrame,
} from '@/specs/helpers/builder-panel'
import {
  WINDOW_SIZES,
  expectLastReachableByWheel,
  expectNothingCut,
  followNativeLayout,
  lastReportedPanelWidth,
  placeOf,
} from '@/specs/helpers/desktop-journeys'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for finding one's way around the window: a way back from every
 * toggle, every long region scrolls, nothing cut at any supported size
 *
 * Source: docs/user-stories/as-business-owner/desktop/journeys/find-my-way.md
 * US: US-DESKTOP-JOURNEYS-FIND-MY-WAY
 *
 * Each test walks a whole family of toggles or regions, not one. The window's
 * front end runs in the desktop shell harness with its IPC mocked; where the
 * size of the panel's own view matters, the native side's layout is played by
 * `followNativeLayout`.
 */

/** A minute apart, newest first, from 18 December 2026 at 17:00. */
const minutesAgo = (index: number): string =>
  new Date(Date.UTC(2026, 11, 18, 17, 0) - index * 60_000).toISOString()

/** A back control of a screen, in either language. */
const backOf = (page: Page) => page.getByRole('button', { name: /^(Back|Retour)/ })

/** The studio's window, ready, on a window of the given size. */
async function openStudio(
  page: Page,
  open: (target: 'shell', ipc: typeof STUDIO_WINDOW) => Promise<void>,
  size: { readonly width: number; readonly height: number }
): Promise<void> {
  await page.setViewportSize(size)
  await open('shell', STUDIO_WINDOW)
  await emitBuilderFrame(page, ATELIER_READY)
  await expect(page.getByTestId(ID.panel)).toBeVisible()
}

/** The id the panel's last read of `what` carries. */
async function readIdOf(
  calls: () => Promise<ReadonlyArray<{ readonly cmd: string; readonly payload: unknown }>>,
  what: 'context' | 'history'
): Promise<string> {
  await expect
    .poll(async () =>
      (await calls()).some(
        (call) => call.cmd === 'builder_read' && (call.payload as { what?: string }).what === what
      )
    )
    .toBe(true)
  const read = (await calls())
    .filter((call) => call.cmd === 'builder_read')
    .findLast((call) => (call.payload as { what?: string }).what === what)
  return String((read?.payload as { readonly id?: string } | undefined)?.id)
}

test.describe('US-DESKTOP-JOURNEYS-FIND-MY-WAY: a way back, scrolling, nothing cut', () => {
  // `followNativeLayout` mirrors `app_pane.rs::layout` and must change with it.
  test(
    'APP-DESKTOP-JOURNEYS-FIND-MY-WAY-001: should bring the hidden panel back at its full width, the window laid out as the native side does',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window at its default size, laid out by the native side
      const size = { width: 1100, height: 760 }
      await openStudio(page, desktopShell.open, size)
      const open = await followNativeLayout(page, desktopShell.ipcCalls, size.width, size.height)
      expect(open).toBeGreaterThanOrEqual(320)

      // WHEN: the person hides the panel
      await page.getByTestId(ID.hide).click()
      await expect(page.getByTestId(ID.rail)).toBeVisible()
      const folded = await followNativeLayout(page, desktopShell.ipcCalls, size.width, size.height)
      expect(folded).toBeLessThanOrEqual(64)

      // AND: brings it back from the rail
      await page.getByTestId(ID.rail).getByTestId(ID.tabChat).click()
      const reopened = await followNativeLayout(
        page,
        desktopShell.ipcCalls,
        size.width,
        size.height
      )

      // THEN: the panel is back at the width it had, its message box usable
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      expect(reopened).toBe(open)
      expect(Math.round((await page.getByTestId(ID.panel).boundingBox())?.width ?? 0)).toBe(open)
      await expect(page.getByTestId(ID.input)).toBeEditable()

      // WHEN: the person opens Settings in this same window, then goes back
      await page.getByTestId(SCREEN.openSettings).click()
      await expect(page.getByTestId(SCREEN.settings)).toBeVisible()
      await followNativeLayout(page, desktopShell.ipcCalls, size.width, size.height)
      await backOf(page).first().click()

      // THEN: the panel is still at its full width
      const back = await followNativeLayout(page, desktopShell.ipcCalls, size.width, size.height)
      expect(back).toBe(open)
      expect(await lastReportedPanelWidth(desktopShell.ipcCalls)).toBe(open)
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-FIND-MY-WAY-002: should give every screen opened from the panel a way back to where the person was',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window, the person on the History tab
      await openStudio(page, desktopShell.open, { width: 1100, height: 760 })
      await page.getByTestId(ID.tabHistory).click()
      await expect(page.getByTestId(ID.tabHistory)).toHaveAttribute('aria-selected', 'true')

      // WHEN: the person opens Settings, then goes back
      await page.getByTestId(SCREEN.openSettings).click()
      await expect(page.getByTestId(SCREEN.settings)).toBeVisible()
      await backOf(page).first().click()

      // THEN: the panel is back, on the tab the person left
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await expect(page.getByTestId(ID.tabHistory)).toHaveAttribute('aria-selected', 'true')

      // WHEN: Settings, then Change on the AI, then the own account's entry
      await page.getByTestId(SCREEN.openSettings).click()
      await page.getByTestId(SCREEN.ai).click()
      await expect(page.getByTestId(SCREEN.aiChoice)).toBeVisible()
      await page.getByTestId(SCREEN.aiChoice).getByTestId(SCREEN.aiOwnKey).click()
      await expect(page.getByTestId(SCREEN.ownKeyForm)).toBeVisible()

      // THEN: each Back steps back one screen: the AI choice, Settings, the panel
      await backOf(page).first().click()
      await expect(page.getByTestId(SCREEN.aiChoice)).toBeVisible()
      await backOf(page).first().click()
      await expect(page.getByTestId(SCREEN.settings)).toBeVisible()
      await backOf(page).first().click()
      await expect(page.getByTestId(ID.panel)).toBeVisible()

      // WHEN: the person opens the menu on the app's name, then presses Escape
      await page.getByTestId(ID.appName).click()
      await expect(page.getByTestId(SCREEN.appsMenu)).toBeVisible()
      await page.keyboard.press('Escape')

      // THEN: the menu is closed and nothing was opened
      await expect(page.getByTestId(SCREEN.appsMenu)).toBeHidden()
      const sent = (await desktopShell.ipcCalls()).map((call) => call.cmd)
      expect(sent).not.toContain('apps_open')
      expect(sent).not.toContain('open_welcome_window')
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-FIND-MY-WAY-003: should give every first-run screen a way back, keeping nothing the person left',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a first launch on Welcome
      await desktopShell.open('shell', FIRST_LAUNCH)
      const welcome = page.getByTestId(SCREEN.welcome)
      await expect(welcome).toBeVisible()

      // WHEN: the person picks a door, then the local AI, then steps back each time
      await welcome.locator('[data-door="describe"]').click()
      await page.getByTestId(SCREEN.aiLocal).click()
      await expect(page.getByTestId(SCREEN.modelStep)).toBeVisible()
      await backOf(page).first().click()

      // THEN: each Back lands one screen earlier: the AI choice, then Welcome
      await expect(page.getByTestId(SCREEN.aiChoice)).toBeVisible()
      await page.getByTestId(SCREEN.aiOwnKey).click()
      await expect(page.getByTestId(SCREEN.ownKeyForm)).toBeVisible()
      await backOf(page).first().click()
      await expect(page.getByTestId(SCREEN.aiChoice)).toBeVisible()
      await backOf(page).first().click()
      await expect(welcome).toBeVisible()
      await expect(welcome.getByTestId(SCREEN.welcomeDoor)).toHaveCount(3)

      // AND: nothing was downloaded, kept or made on the way
      const sent = (await desktopShell.ipcCalls()).map((call) => call.cmd)
      expect(sent).toContain('machine_facts')
      expect(sent).not.toContain('local_model_pull')
      expect(sent).not.toContain('ai_choice_write')
      expect(sent).not.toContain('app_create')
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-FIND-MY-WAY-004: should scroll every region longer than its box, the message box staying in place',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window at the minimum height, laid out by the native side
      const size = { width: 1100, height: 520 }
      await openStudio(page, desktopShell.open, size)
      await followNativeLayout(page, desktopShell.ipcCalls, size.width, size.height)
      const composer = page.getByTestId(ID.input)
      const before = await placeOf(composer)

      // WHEN: a long conversation fills the Chat tab
      for (let index = 0; index < 24; index += 1) {
        const turnId = `3f1c2b4a-5d6e-4f70-8a9b-${String(index).padStart(12, '0')}`
        await emitBuilderFrame(page, {
          v: 1,
          type: 'content',
          turnId,
          text: `Answer ${index + 1}: the invoices of client ${index + 1} are now grouped by month.`,
        })
        await emitBuilderFrame(page, { v: 1, type: 'done', turnId })
      }

      // THEN: the wheel reaches the last answer, and the message box has not moved
      const lastAnswer = page.getByTestId(ID.panel).getByText('Answer 24:', { exact: false })
      await expectLastReachableByWheel(
        page,
        page.getByTestId(ID.panel).getByText('Answer 12:'),
        lastAnswer
      )
      expect(await placeOf(composer)).toEqual(before)
      await expect(composer).toBeInViewport()

      // WHEN: the Context tab lists thirty words
      await page.getByTestId(ID.tabContext).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'context',
        id: await readIdOf(desktopShell.ipcCalls, 'context'),
        terms: Array.from({ length: 30 }, (_, index) => ({
          term: `Gamme ${index + 1}`,
          meaning: `Range ${index + 1} of the studio's ceramics, sold by the piece.`,
          learnedAt: minutesAgo(index),
        })),
        rules: [],
      })

      // THEN: the wheel reaches the thirtieth word
      const terms = page.getByTestId(ID.contextTerm)
      await expect(terms).toHaveCount(30)
      await expectLastReachableByWheel(page, terms.first(), terms.last())

      // WHEN: the History tab lists thirty changes
      await page.getByTestId(ID.tabHistory).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'history',
        id: await readIdOf(desktopShell.ipcCalls, 'history'),
        entries: Array.from({ length: 30 }, (_, index) => ({
          id: `a1b2c3d4-e5f6-4a7b-8c9d-${String(index).padStart(12, '0')}`,
          at: minutesAgo(index),
          text: `Range ${30 - index} now has a price per piece.`,
          kind: 'change',
          touchedData: false,
          canGoBack: true,
        })),
      })

      // THEN: the wheel reaches the oldest change
      const entries = page.getByTestId(ID.historyEntry)
      await expect(entries).toHaveCount(30)
      await expectLastReachableByWheel(page, entries.first(), entries.last())

      // WHEN: the person opens Settings at this height
      await page.getByTestId(SCREEN.openSettings).click()

      // THEN: the wheel reaches its last row
      await expectLastReachableByWheel(
        page,
        page.getByTestId(SCREEN.putOnline),
        page.getByTestId(SCREEN.updates)
      )
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-FIND-MY-WAY-005: should cut nothing a person can press, at each supported window size',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      for (const size of WINDOW_SIZES) {
        // GIVEN: a first launch in a window of this size
        await page.setViewportSize({ width: size.width, height: size.height })
        await desktopShell.open('shell', FIRST_LAUNCH)

        // WHEN: the person reads Welcome, then the AI choice, then the own account's entry
        // THEN: no control of any of them is cut off
        await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()
        await expectNothingCut(page.locator('body'), `on Welcome at ${size.name}`)
        await page.getByTestId(SCREEN.welcome).locator('[data-door="describe"]').click()
        await expect(page.getByTestId(SCREEN.aiChoice)).toBeVisible()
        await expectNothingCut(page.locator('body'), `on the AI choice at ${size.name}`)
        await page.getByTestId(SCREEN.aiOwnKey).click()
        await expectNothingCut(page.locator('body'), `on the own account at ${size.name}`)

        // GIVEN: an app open in a window of this size, laid out by the native side
        await openStudio(page, desktopShell.open, size)
        await followNativeLayout(page, desktopShell.ipcCalls, size.width, size.height)

        // THEN: nothing is cut in the panel, nor in Settings
        await expectNothingCut(page.getByTestId(ID.panel), `in the panel at ${size.name}`)
        await page.getByTestId(SCREEN.openSettings).click()
        await expect(page.getByTestId(SCREEN.settings)).toBeVisible()
        await expectNothingCut(page.getByTestId(SCREEN.settings), `in Settings at ${size.name}`)
      }
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-FIND-MY-WAY-REGRESSION: a way back from every screen, nothing cut at any size',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-JOURNEYS-FIND-MY-WAY-001: the hidden panel back at full width', async () => {
        const size = { width: 1100, height: 760 }
        await openStudio(page, desktopShell.open, size)
        const open = await followNativeLayout(page, desktopShell.ipcCalls, size.width, size.height)
        expect(open).toBeGreaterThanOrEqual(320)
        await page.getByTestId(ID.hide).click()
        await expect(page.getByTestId(ID.rail)).toBeVisible()
        expect(
          await followNativeLayout(page, desktopShell.ipcCalls, size.width, size.height)
        ).toBeLessThanOrEqual(64)
        await page.getByTestId(ID.rail).getByTestId(ID.tabChat).click()
        expect(await followNativeLayout(page, desktopShell.ipcCalls, size.width, size.height)).toBe(
          open
        )
        await expect(page.getByTestId(ID.input)).toBeEditable()
        await page.getByTestId(SCREEN.openSettings).click()
        await followNativeLayout(page, desktopShell.ipcCalls, size.width, size.height)
        await backOf(page).first().click()
        expect(await followNativeLayout(page, desktopShell.ipcCalls, size.width, size.height)).toBe(
          open
        )
        expect(await lastReportedPanelWidth(desktopShell.ipcCalls)).toBe(open)
      })

      await test.step('APP-DESKTOP-JOURNEYS-FIND-MY-WAY-002: back from every panel screen', async () => {
        await openStudio(page, desktopShell.open, { width: 1100, height: 760 })
        await page.getByTestId(ID.tabHistory).click()
        await page.getByTestId(SCREEN.openSettings).click()
        await backOf(page).first().click()
        await expect(page.getByTestId(ID.tabHistory)).toHaveAttribute('aria-selected', 'true')
        await page.getByTestId(SCREEN.openSettings).click()
        await page.getByTestId(SCREEN.ai).click()
        await page.getByTestId(SCREEN.aiChoice).getByTestId(SCREEN.aiOwnKey).click()
        await backOf(page).first().click()
        await expect(page.getByTestId(SCREEN.aiChoice)).toBeVisible()
        await backOf(page).first().click()
        await expect(page.getByTestId(SCREEN.settings)).toBeVisible()
        await backOf(page).first().click()
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await page.getByTestId(ID.appName).click()
        await page.keyboard.press('Escape')
        await expect(page.getByTestId(SCREEN.appsMenu)).toBeHidden()
        expect((await desktopShell.ipcCalls()).map((call) => call.cmd)).not.toContain('apps_open')
      })

      await test.step('APP-DESKTOP-JOURNEYS-FIND-MY-WAY-003: back through the first run', async () => {
        await desktopShell.open('shell', FIRST_LAUNCH)
        const welcome = page.getByTestId(SCREEN.welcome)
        await welcome.locator('[data-door="describe"]').click()
        await page.getByTestId(SCREEN.aiLocal).click()
        await backOf(page).first().click()
        await expect(page.getByTestId(SCREEN.aiChoice)).toBeVisible()
        await backOf(page).first().click()
        await expect(welcome.getByTestId(SCREEN.welcomeDoor)).toHaveCount(3)
        const sent = (await desktopShell.ipcCalls()).map((call) => call.cmd)
        expect(sent).toContain('machine_facts')
        expect(sent).not.toContain('local_model_pull')
        expect(sent).not.toContain('app_create')
      })

      await test.step('APP-DESKTOP-JOURNEYS-FIND-MY-WAY-004: every long region scrolls', async () => {
        const size = { width: 1100, height: 520 }
        await openStudio(page, desktopShell.open, size)
        await followNativeLayout(page, desktopShell.ipcCalls, size.width, size.height)
        const composer = page.getByTestId(ID.input)
        const before = await placeOf(composer)
        for (let index = 0; index < 24; index += 1) {
          const turnId = `3f1c2b4a-5d6e-4f70-8a9b-${String(index).padStart(12, '0')}`
          await emitBuilderFrame(page, {
            v: 1,
            type: 'content',
            turnId,
            text: `Answer ${index + 1}: the invoices of client ${index + 1} are now grouped by month.`,
          })
          await emitBuilderFrame(page, { v: 1, type: 'done', turnId })
        }
        const panel = page.getByTestId(ID.panel)
        await expectLastReachableByWheel(
          page,
          panel.getByText('Answer 12:'),
          panel.getByText('Answer 24:', { exact: false })
        )
        expect(await placeOf(composer)).toEqual(before)
        await page.getByTestId(ID.tabContext).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'context',
          id: await readIdOf(desktopShell.ipcCalls, 'context'),
          terms: Array.from({ length: 30 }, (_, index) => ({
            term: `Gamme ${index + 1}`,
            meaning: `Range ${index + 1} of the studio's ceramics, sold by the piece.`,
            learnedAt: minutesAgo(index),
          })),
          rules: [],
        })
        const terms = page.getByTestId(ID.contextTerm)
        await expect(terms).toHaveCount(30)
        await expectLastReachableByWheel(page, terms.first(), terms.last())
        await page.getByTestId(ID.tabHistory).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'history',
          id: await readIdOf(desktopShell.ipcCalls, 'history'),
          entries: Array.from({ length: 30 }, (_, index) => ({
            id: `a1b2c3d4-e5f6-4a7b-8c9d-${String(index).padStart(12, '0')}`,
            at: minutesAgo(index),
            text: `Range ${30 - index} now has a price per piece.`,
            kind: 'change',
            touchedData: false,
            canGoBack: true,
          })),
        })
        const entries = page.getByTestId(ID.historyEntry)
        await expect(entries).toHaveCount(30)
        await expectLastReachableByWheel(page, entries.first(), entries.last())
        await page.getByTestId(SCREEN.openSettings).click()
        await expectLastReachableByWheel(
          page,
          page.getByTestId(SCREEN.putOnline),
          page.getByTestId(SCREEN.updates)
        )
      })

      await test.step('APP-DESKTOP-JOURNEYS-FIND-MY-WAY-005: nothing cut at each size', async () => {
        for (const size of WINDOW_SIZES) {
          await page.setViewportSize({ width: size.width, height: size.height })
          await desktopShell.open('shell', FIRST_LAUNCH)
          await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()
          await expectNothingCut(page.locator('body'), `on Welcome at ${size.name}`)
          await openStudio(page, desktopShell.open, size)
          await followNativeLayout(page, desktopShell.ipcCalls, size.width, size.height)
          await expectNothingCut(page.getByTestId(ID.panel), `in the panel at ${size.name}`)
          await page.getByTestId(SCREEN.openSettings).click()
          await expectNothingCut(page.getByTestId(SCREEN.settings), `in Settings at ${size.name}`)
        }
      })
    }
  )
})
