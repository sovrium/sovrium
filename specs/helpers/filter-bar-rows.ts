/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, type Locator, type Page } from '@playwright/test'

/**
 * Driving a `filter-bar`'s row builder the way a reader does: open the panel,
 * find a row by its name, choose its field and operator in their selects, and
 * give it a value.
 *
 * The anatomy is the story's (`filter-bar.md`, « Conditions built as rows »):
 * a row is a group named « Condition N »; its Field and Operator selects are
 * named « Field » and « Operator », and their options carry the field name and
 * the operator token as their values (and as `data-filter-field-option` /
 * `data-filter-operator-option`); its value control is `[data-filter-value-input]`.
 * A typed value applies on Enter, never per keystroke, so the helper presses it.
 *
 * One helper rather than a copy per spec: every step that chooses a field or an
 * operator does it here.
 */

/** One condition as a reader builds it; `value` is left out to leave the row incomplete. */
export interface FilterRowCondition {
  readonly field: string
  readonly operator?: string
  readonly value?: string
}

/** Open the bar's rows panel with its « Add filter » control. */
export const openFilterRows = async (bar: Locator): Promise<Locator> => {
  await bar.getByRole('button', { name: 'Add filter' }).click()
  // The rows are fetched on the first open: wait for the first one to be drawn.
  await expect(bar.locator('[data-filter-row]').first()).toBeVisible()
  return bar.locator('[data-slot="popover-content"]')
}

/** Row `n` (1-based) of the bar's rows panel. */
export const filterRow = (bar: Locator, n: number): Locator =>
  bar.getByRole('group', { name: `Condition ${String(n)}` })

/** Choose a row's field, then its operator, then give it a value. */
export const fillFilterRow = async (row: Locator, condition: FilterRowCondition): Promise<void> => {
  await row.getByRole('combobox', { name: 'Field' }).selectOption(condition.field)
  if (condition.operator !== undefined) {
    await row.getByRole('combobox', { name: 'Operator' }).selectOption(condition.operator)
  }
  if (condition.value === undefined) return
  const value = row.locator('[data-filter-value-input]')
  if ((await value.evaluate((element) => element.tagName)) === 'SELECT') {
    await value.selectOption(condition.value)
    return
  }
  await value.fill(condition.value)
  await value.press('Enter')
}

/** A bar, or a page holding one bar. */
type BarScope = Locator | Page

/** The filter bar of `scope`: the bar itself, or the page's only one. */
const barOf = (scope: BarScope): Locator =>
  'page' in scope ? scope : scope.locator('[data-island="filter-bar"]')

/** The bar's « Add filter » control, whatever the page language names it. */
const addControlOf = (scope: BarScope): Locator =>
  barOf(scope).locator('button[aria-haspopup="dialog"]')

/**
 * The row a new condition is built on: the panel opened if it is closed, and a
 * row added under the last one when that one already holds a field. Works in
 * any page language: it finds the controls by their markers, never their words.
 */
export const freeFilterRow = async (scope: BarScope): Promise<Locator> => {
  const bar = barOf(scope)
  const add = addControlOf(bar)
  if ((await add.getAttribute('aria-expanded')) !== 'true') await add.click()
  const rows = bar.locator('[data-filter-row]')
  await expect(rows.first()).toBeVisible()
  const count = await rows.count()
  const last = rows.nth(count - 1)
  if ((await last.locator('[data-filter-field-select]').inputValue()) === '') return last
  await bar.locator('[data-filter-add-row]').click()
  await expect(rows).toHaveCount(count + 1)
  return rows.nth(count)
}

/** Choose `field` on a free row ({@link freeFilterRow}), and return that row. */
export const pickFilterField = async (scope: BarScope, field: string): Promise<Locator> => {
  const row = await freeFilterRow(scope)
  await row.locator('[data-filter-field-select]').selectOption(field)
  return row
}

/** Close the rows panel, as Escape does, leaving focus on « Add filter ». */
export const closeFilterRows = async (scope: BarScope): Promise<void> => {
  const bar = barOf(scope)
  const add = addControlOf(bar)
  if ((await add.getAttribute('aria-expanded')) !== 'true') return
  await bar.locator('[data-slot="filter-bar-rows"] select').first().focus()
  await bar.page().keyboard.press('Escape')
  await expect(add).toHaveAttribute('aria-expanded', 'false')
}

/**
 * Commit the row being built and close the panel: Enter in each of its boxes (a choice
 * applies as it is made), then Escape.
 */
export const commitFilterRow = async (scope: BarScope): Promise<void> => {
  const boxes = barOf(scope).locator('[data-filter-row]').last().locator('input')
  for (const box of await boxes.all()) await box.press('Enter')
  await closeFilterRows(scope)
}
