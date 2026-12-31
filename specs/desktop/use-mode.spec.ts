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
  RUNNING_WINDOW,
  emitBuilderFrame,
} from '@/specs/helpers/builder-panel'
import type { Page } from '@playwright/test'

/** The width the panel last reported to the native side, if any. */
async function lastReportedWidth(
  calls: () => Promise<ReadonlyArray<{ readonly cmd: string; readonly payload: unknown }>>
): Promise<number | undefined> {
  const reports = (await calls()).filter((call) => call.cmd === 'app_pane_layout')
  return (reports.at(-1)?.payload as { readonly panelWidth?: number } | undefined)?.panelWidth
}

/** The rendered width of an element, rounded as the native side would size the app beside it. */
async function widthOf(page: Page, testId: string): Promise<number> {
  return Math.round((await page.getByTestId(testId).boundingBox())?.width ?? -1)
}

/**
 * Play the native side once: size the page to the width the panel last reported,
 * as `app_pane_layout` sizes the panel's own webview (`app_pane.rs::layout`).
 * Waits until a report differs from `previous`, so the sizing follows the panel's
 * latest word, never a stale one. Returns the width it applied.
 */
async function sizeLikeTheNativeSide(
  page: Page,
  calls: () => Promise<ReadonlyArray<{ readonly cmd: string; readonly payload: unknown }>>,
  previous: number | undefined
): Promise<number> {
  await expect
    .poll(async () => Math.round((await lastReportedWidth(calls)) ?? -1))
    .not.toBe(previous ?? -1)
  const width = Math.round((await lastReportedWidth(calls)) ?? -1)
  const height = page.viewportSize()?.height ?? 720
  await page.setViewportSize({ width, height })
  return width
}

/**
 * E2E Tests for the window's panel: its three tabs and the rail it leaves when hidden
 *
 * Source: docs/user-stories/as-business-owner/desktop/use-mode.md
 * US: US-DESKTOP-USE-MODE
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked;
 * the builder's `ready` frame is emitted as the native side would hand it over.
 */

test.describe('US-DESKTOP-USE-MODE: the panel and its rail', () => {
  test(
    'APP-DESKTOP-USE-MODE-011: should leave a narrow rail with the logo, Chat, Context and History when the panel is hidden',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window with its panel showing
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await expect(page.getByTestId(ID.panel)).toBeVisible()

      // WHEN: the person hides the panel
      await page.getByTestId(ID.hide).click()

      // THEN: the panel is gone and the rail holds the app's logo and the three tabs
      await expect(page.getByTestId(ID.panel)).toBeHidden()
      const rail = page.getByTestId(ID.rail)
      await expect(rail).toBeVisible()
      await expect(rail.getByTestId(ID.railLogo)).toBeVisible()
      await expect(rail.getByTestId(ID.tabChat)).toBeVisible()
      await expect(rail.getByTestId(ID.tabContext)).toBeVisible()
      await expect(rail.getByTestId(ID.tabHistory)).toBeVisible()
      // AND: the rail is narrow beside the app
      const box = await rail.boundingBox()
      expect(box?.width ?? 0).toBeLessThanOrEqual(64)

      // WHEN: the person chooses History on the rail
      await rail.getByTestId(ID.tabHistory).click()

      // THEN: the panel opens again on History
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await expect(page.getByTestId(ID.tabHistory)).toHaveAttribute('aria-selected', 'true')
    }
  )

  test(
    'APP-DESKTOP-USE-MODE-013: should hold Chat, Context and History tabs, Chat first, and switch without touching the app',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      const panel = page.getByTestId(ID.panel)
      await expect(panel).toBeVisible()

      // THEN: three tabs, Chat open first
      await expect(panel.getByRole('tab')).toHaveCount(3)
      await expect(panel.getByTestId(ID.tabChat)).toHaveAttribute('aria-selected', 'true')

      // WHEN: the person opens Context
      const before = (await desktopShell.ipcCalls()).length
      await panel.getByTestId(ID.tabContext).click()

      // THEN: Context shows, and the only command sent is the read of what it lists
      await expect(panel.getByTestId(ID.tabContext)).toHaveAttribute('aria-selected', 'true')
      await expect(panel.getByTestId(ID.input)).toBeHidden()
      const sent = (await desktopShell.ipcCalls()).slice(before).map((call) => call.cmd)
      expect(sent.filter((cmd) => cmd !== 'builder_read')).toEqual([])
    }
  )

  test(
    'APP-DESKTOP-USE-MODE-014: should report its width when it shows, changes width or folds to the rail, so the app fills the rest',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await expect(page.getByTestId(ID.panel)).toBeVisible()

      // THEN: the panel reported the width it shows at
      await expect
        .poll(async () => Math.round((await lastReportedWidth(desktopShell.ipcCalls)) ?? -1))
        .toBe(await widthOf(page, ID.panel))

      // WHEN: the window changes size
      await page.setViewportSize({ width: 1600, height: 900 })

      // THEN: the last width reported is still the one the panel shows at
      await expect
        .poll(async () => Math.round((await lastReportedWidth(desktopShell.ipcCalls)) ?? -1))
        .toBe(await widthOf(page, ID.panel))

      // WHEN: the person hides the panel
      await page.getByTestId(ID.hide).click()
      await expect(page.getByTestId(ID.rail)).toBeVisible()

      // THEN: the rail's width is reported, narrower than the panel and never zero
      const rail = await widthOf(page, ID.rail)
      await expect
        .poll(async () => Math.round((await lastReportedWidth(desktopShell.ipcCalls)) ?? -1))
        .toBe(rail)
      expect(rail).toBeGreaterThan(0)

      // WHEN: the person brings the panel back from the rail
      await page.getByTestId(ID.rail).getByTestId(ID.tabChat).click()

      // THEN: the panel's width is reported again
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await expect
        .poll(async () => Math.round((await lastReportedWidth(desktopShell.ipcCalls)) ?? -1))
        .toBe(await widthOf(page, ID.panel))
    }
  )

  test(
    'APP-DESKTOP-USE-MODE-016: should come back at its full width from the rail when the native side sizes its webview to each width reported',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window, the native side sizing the panel's webview to
      // each width the panel reports, as the desktop app does
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      const open = await sizeLikeTheNativeSide(page, desktopShell.ipcCalls, undefined)
      expect(open).toBeGreaterThan(300)

      // WHEN: the person hides the panel, and the native side narrows the webview to the rail
      await page.getByTestId(ID.hide).click()
      await expect(page.getByTestId(ID.rail)).toBeVisible()
      const rail = await sizeLikeTheNativeSide(page, desktopShell.ipcCalls, open)
      expect(rail).toBeLessThanOrEqual(64)

      // AND: brings the panel back from the rail
      await page.getByTestId(ID.rail).getByTestId(ID.tabChat).click()

      // THEN: the panel asks for its full width again, not the rail's
      await expect
        .poll(async () => Math.round((await lastReportedWidth(desktopShell.ipcCalls)) ?? -1))
        .toBeGreaterThan(300)

      // WHEN: the native side widens the webview to that width
      await sizeLikeTheNativeSide(page, desktopShell.ipcCalls, rail)

      // THEN: the panel shows at its full width, and its tabs work
      const panel = page.getByTestId(ID.panel)
      await expect(panel).toBeVisible()
      expect(await widthOf(page, ID.panel)).toBeGreaterThan(300)
      await panel.getByTestId(ID.tabHistory).click()
      await expect(panel.getByTestId(ID.tabHistory)).toHaveAttribute('aria-selected', 'true')
      await panel.getByTestId(ID.tabChat).click()
      await expect(panel.getByTestId(ID.input)).toBeVisible()
    }
  )

  test(
    'APP-DESKTOP-USE-MODE-REGRESSION: the panel shows its tabs and folds to a rail',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-USE-MODE-013: three tabs, Chat first', async () => {
        await desktopShell.open('shell', RUNNING_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await expect(page.getByTestId(ID.panel).getByRole('tab')).toHaveCount(3)
        await expect(page.getByTestId(ID.tabChat)).toHaveAttribute('aria-selected', 'true')
      })

      await test.step('APP-DESKTOP-USE-MODE-011: hidden, the panel leaves its rail', async () => {
        await page.getByTestId(ID.hide).click()
        await expect(page.getByTestId(ID.rail)).toBeVisible()
        await expect(page.getByTestId(ID.panel)).toBeHidden()
      })

      await test.step('APP-DESKTOP-USE-MODE-014: the rail and the panel report their width', async () => {
        const rail = await widthOf(page, ID.rail)
        await expect
          .poll(async () => Math.round((await lastReportedWidth(desktopShell.ipcCalls)) ?? -1))
          .toBe(rail)
        await page.getByTestId(ID.rail).getByTestId(ID.tabChat).click()
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await expect
          .poll(async () => Math.round((await lastReportedWidth(desktopShell.ipcCalls)) ?? -1))
          .toBe(await widthOf(page, ID.panel))
      })

      await test.step('APP-DESKTOP-USE-MODE-016: sized like the native side, the panel comes back from the rail', async () => {
        const open = await sizeLikeTheNativeSide(page, desktopShell.ipcCalls, undefined)
        await page.getByTestId(ID.hide).click()
        const rail = await sizeLikeTheNativeSide(page, desktopShell.ipcCalls, open)
        await page.getByTestId(ID.rail).getByTestId(ID.tabChat).click()
        await sizeLikeTheNativeSide(page, desktopShell.ipcCalls, rail)
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        expect(await widthOf(page, ID.panel)).toBeGreaterThan(300)
      })
    }
  )
})
