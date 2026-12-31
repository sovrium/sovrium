/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The console's records, accounts and runs, as its lists draw them.
 *
 * The console's lists draw `phoneLayout: rows` (DEC-1689 point 6): a table
 * with column headers from the `sm` breakpoint up, a list of items below it.
 * A record is then a table row or an item, and these helpers find it in
 * either, so a spec names the record or the person it is about rather than
 * the markup hooks, and reads the same at every width.
 *
 * - A record is the table's row for it (`tr[data-row-id]`; the loading bars
 *   carry no id) or the data table's own item (`data-table-phone-row`).
 * - Its title is its first field: the row's first cell carrying a field, the
 *   item's `-title`.
 * - Its open target runs what a press on the record runs: the row's link when
 *   the list navigates (`[data-row-link]`, the Users directory), else the row
 *   itself (the records list opens its sheet); on an item, its `-open` button.
 *
 * A spec about the phone-row primitive itself spells the hooks; every other
 * spec reaches them through here.
 */

import type { Locator, Page } from '@playwright/test'

const ROW = 'tr[data-row-id]'
/** A row's first cell carrying a field: no field cell comes before it. */
const ROW_TITLE_CELL = 'td[data-field]:not(td[data-field] ~ td)'
/** That cell, read from the page. */
const ROW_TITLE = `${ROW} > ${ROW_TITLE_CELL}`

const ITEM = '[data-table-phone-row]'
const ITEM_TITLE = '[data-table-phone-row-title]'
const ITEM_OPEN = '[data-table-phone-row-open]'

/** One record, as a table row or as an item. */
const RECORD = `${ITEM}, ${ROW}`
/**
 * A record's title, read INSIDE the record. Written without the row's own
 * selector: a `has` filter or a locator chained on a row matches only what is
 * inside it, so `tr[data-row-id] > td` there finds nothing.
 */
const RECORD_TITLE = `${ITEM_TITLE}, ${ROW_TITLE_CELL}`

/** Something records can be looked up in: the page, or a list or grid on it. */
type Scope = Page | Locator

const pageOf = (scope: Scope): Page => ('page' in scope ? scope.page() : scope)

/**
 * A list named `name`, as either layout draws it: the table or the list of
 * items. A table is a `grid` when its cells are interactive (the records grid)
 * and a plain `table` when they are read only (the Users directory).
 */
export const listNamed = (scope: Scope, name: string | RegExp): Locator =>
  scope
    .getByRole('grid', { name })
    .or(scope.getByRole('table', { name }))
    .or(scope.getByRole('list', { name }))

/** Every record inside `scope`, in reading order. */
export const items = (scope: Scope): Locator => scope.locator(RECORD)

/**
 * The records inside `scope` drawn as items only, never as table rows: what a
 * spec reads to say a list is, or is not, drawn as items at the width it is on.
 */
export const phoneItems = (scope: Scope): Locator => scope.locator(ITEM)

/** The titles of the records inside `scope`, in reading order. */
export const itemTitles = (scope: Scope): Locator =>
  scope.locator(`${ITEM} ${ITEM_TITLE}, ${ROW_TITLE}`)

/** The title of one record. */
export const titleOf = (item: Locator): Locator => item.locator(RECORD_TITLE)

/** A record's open target: a press on it opens what the record stands for. */
export const openTargetOf = (item: Locator): Locator =>
  item
    .locator(`${ITEM_OPEN}, [data-row-link]`)
    .or(item.and(item.page().locator(`${ROW}[tabindex]`)))

/** The record whose title reads `title` (a substring match, as `hasText` reads). */
export const itemTitled = (scope: Scope, title: string): Locator =>
  items(scope).filter({ has: pageOf(scope).locator(RECORD_TITLE, { hasText: title }) })

/**
 * A record's row or item: the first one that draws `text` exactly as one of
 * its values (its title or another field).
 */
export const recordItem = (scope: Scope, text: string): Locator =>
  items(scope)
    .filter({ has: pageOf(scope).getByText(text, { exact: true }) })
    .first()

/** Opens a record, by a press on its open target. */
export async function openRecordItem(scope: Scope, text: string): Promise<void> {
  await openTargetOf(recordItem(scope, text)).click()
}

/**
 * The Users directory on `/_admin/users`: a table of accounts from `sm` up, a
 * list of them below, each titled by its email and ending with its Actions
 * menu. Named in either of the console's languages.
 */
export const usersDirectory = (page: Page): Locator =>
  listNamed(page.getByRole('main'), /Users|Utilisateurs/i)

/** A person's row or item in the directory, by the email it is titled with. */
export const accountItem = (scope: Scope, email: string): Locator => itemTitled(scope, email)

/** The directory's first account: it says the directory has drawn. */
export const firstAccountItem = (page: Page): Locator => items(usersDirectory(page)).first()
