/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Locators and the macro registry: what the step vocabulary cannot say in one
 * step, each macro with the reason it exists. A renamed hook makes the macro
 * fail its wait, loudly, rather than photograph the wrong state.
 */

import type { Macro, Target } from './scenario-schema'
import type { Locator, Page } from '@playwright/test'

/** How long a macro waits for the overlay it opened. */
const OVERLAY_TIMEOUT_MS = 10_000

/** The console chrome's stable hooks. */
export const CHROME_SELECTORS = {
  paletteTrigger: 'button[data-command-palette-trigger="true"]',
  /**
   * The ⌘K palette, by its command input — never by its name: the dialog is
   * labelled in the operator's language ("Rechercher" in French), and the
   * English label would time out every `french-pass` palette shot.
   */
  palette: '[role="dialog"][data-slot="dialog-content"]:has(input[data-slot="command-input"])',
  drawerTrigger: 'button[data-sidebar-drawer-trigger]',
  /** A NATIVE `<dialog>`, not `[role=dialog]`. */
  drawer: 'dialog[data-sidebar-drawer-panel][open]',
  /** Every open overlay, both spellings. */
  openOverlay: '[role="dialog"]:visible, [role="alertdialog"]:visible, dialog[open]',
} as const

/** One locator per target: `css`, `testId`, `role` + `name`, or `text`. First match. */
export const locatorOf = (page: Page, target: Target): Locator => {
  if ('css' in target) return page.locator(target.css).first()
  if ('testId' in target) return page.getByTestId(target.testId).first()
  if ('role' in target)
    return page
      .getByRole(target.role as Parameters<Page['getByRole']>[0], {
        ...(target.name === undefined ? {} : { name: target.name }),
      })
      .first()
  return page.getByText(target.text).first()
}

/**
 * ⌘K. The header trigger when it is on screen (it is hidden at some widths);
 * otherwise the shortcut, which opens the same dialog on macOS and elsewhere.
 */
const openPalette = async (page: Page): Promise<void> => {
  const trigger = page.locator(CHROME_SELECTORS.paletteTrigger).first()
  if (await trigger.isVisible()) await trigger.click()
  else await page.keyboard.press('ControlOrMeta+K')
  await page
    .locator(CHROME_SELECTORS.palette)
    .waitFor({ state: 'visible', timeout: OVERLAY_TIMEOUT_MS })
}

/** The mobile navigation drawer: closed by default, opened only on request. */
const openNavDrawer = async (page: Page): Promise<void> => {
  await page.locator(CHROME_SELECTORS.drawerTrigger).first().click()
  await page
    .locator(CHROME_SELECTORS.drawer)
    .waitFor({ state: 'visible', timeout: OVERLAY_TIMEOUT_MS })
}

/** Escape until nothing is open (three tries: a menu inside a dialog takes two). */
const closeOverlays = async (page: Page): Promise<void> => {
  for (let i = 0; i < 3; i += 1) {
    if ((await page.locator(CHROME_SELECTORS.openOverlay).count()) === 0) return
    await page.keyboard.press('Escape')
  }
  const left = await page.locator(CHROME_SELECTORS.openOverlay).count()
  if (left > 0)
    throw new Error(`closeOverlays: ${String(left)} overlay(s) still open after three Escapes`)
}

/**
 * Bring a target into view, for a `viewport` shot of something below the fold.
 * A `full` shot never needs it: the unlock shows the whole page.
 */
const scrollTo = async (page: Page, target: Target | undefined): Promise<void> => {
  if (target === undefined) throw new Error('scrollTo needs a target')
  await locatorOf(page, target).scrollIntoViewIfNeeded()
}

/** Run one macro. */
export const runMacro = async (page: Page, macro: Macro, target?: Target): Promise<void> => {
  switch (macro) {
    case 'openPalette':
      return openPalette(page)
    case 'openNavDrawer':
      return openNavDrawer(page)
    case 'closeOverlays':
      return closeOverlays(page)
    case 'scrollTo':
      return scrollTo(page, target)
  }
}
