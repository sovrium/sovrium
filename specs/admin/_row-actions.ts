/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Row actions on the console's data grids.
 *
 * Every console grid is installed from the library's `row-actions` block: a
 * row's actions are the ITEMS of one `…` menu per action column — a ghost icon
 * trigger that opens a `menu` on click — not inline buttons, as shadcn's
 * data-table draws them. A grid may carry more than one action column (the
 * Users directory has `Account`, holding Open, and `Actions`, holding the role,
 * groups and ban gestures), so these helpers walk every menu the row carries.
 *
 * The triggers are found by their behaviour hook, `[data-row-actions-trigger]`,
 * rather than by their accessible name: the name is copy, and a spec that opens
 * a menu to reach an action is not about what the trigger is called.
 */

import { expect, type Locator } from '@playwright/test'

const TRIGGER = '[data-row-actions-trigger]'

/**
 * Open the row's action menus one by one until one offers `name`, and return
 * that menu item — the menu left OPEN, so the caller can click or inspect it.
 * Fails, naming the action, when no menu on the row offers it.
 */
export async function openRowAction(row: Locator, name: string): Promise<Locator> {
  const page = row.page()
  const triggers = row.locator(TRIGGER)
  // The grid is an island: its rows and their menus mount after the document,
  // so the count is read only once the first trigger is drawn.
  await expect(
    triggers.first(),
    `the row carries no action menu (looking for "${name}")`
  ).toBeVisible()
  const count = await triggers.count()
  for (let index = 0; index < count; index += 1) {
    await triggers.nth(index).click()
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    const item = menu.getByRole('menuitem', { name, exact: true })
    if ((await item.count()) > 0) return item
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
  }
  throw new Error(`no action menu on the row offers "${name}"`)
}

/**
 * Open the row's menu that offers `name`, and choose it.
 *
 * Retried as a whole: a grid that re-reads its rows (a refetch after a write,
 * a polling feed) re-renders the row under an open menu, which detaches the
 * item between the moment it is found and the moment it is clicked. Each
 * attempt closes whatever menu the last one left open before starting again.
 *
 * Resolves only once the menu the action was chosen from has finished closing:
 * its popup stays in the tree for the length of its exit animation, and a
 * caller acting in that window (an action refused in milliseconds, then the
 * row's menu opened again) reads or clicks the menu that is leaving. An action
 * that opens a submenu (`aria-haspopup`, the Users grid's Role and Groups)
 * leaves its menu open on purpose, so that one returns at once.
 */
export async function clickRowAction(row: Locator, name: string): Promise<void> {
  const page = row.page()
  let opensSubmenu = false
  await expect(async () => {
    if ((await page.getByRole('menu').count()) > 0) await page.keyboard.press('Escape')
    const item = await openRowAction(row, name)
    const popup = await item.getAttribute('aria-haspopup')
    opensSubmenu = popup !== null && popup !== 'false'
    await item.click({ timeout: 2000 })
  }).toPass({ timeout: 15_000 })
  if (!opensSubmenu) {
    await expect(
      page.getByRole('menu'),
      `the menu "${name}" was chosen from never closed`
    ).toHaveCount(0)
  }
}

/**
 * The names of every action the row offers, across all its menus, each menu
 * closed again after it is read. An empty list when the row carries no menu —
 * which is how a read-only operator's row reads.
 */
export async function rowActionNames(row: Locator): Promise<readonly string[]> {
  const page = row.page()
  const triggers = row.locator(TRIGGER)
  // Wait for the row itself (the island mounts after the document), not for a
  // trigger: a row with no menu is a legitimate answer here.
  await expect(row.first()).toBeVisible()
  const names: string[] = []
  for (let index = 0; index < (await triggers.count()); index += 1) {
    await triggers.nth(index).click()
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    const items = await menu.getByRole('menuitem').allTextContents()
    names.push(...items.map((text) => text.replaceAll(/\s+/g, ' ').trim()))
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
  }
  return names
}
