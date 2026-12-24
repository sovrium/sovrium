/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows of a paged list drawn from `children`, for the window its page
 * address names (`list-window-pass.ts`).
 *
 * One read of the rows and one count, whatever the window: window n alone for
 * a `numbered` list, windows 1 to n for an appending one. The count is the
 * reader's: her rows after the list's own `filter`, its channel's conditions
 * and term, her row rules and the trash, capped by `limit`. A window past her
 * last row is drawn as the first, so a page number never tells her that rows
 * exist behind a permission: past her rows and past every row read alike.
 */

import {
  APPENDED_ROWS_MAX,
  appends,
  keptRowsOf,
  windowReadOf,
  windowsOf,
  type ListWindowMode,
  type WindowAddressBase,
} from '@/domain/models/app/pages/components/component-types/data/list/list-window-service'
import { rewriteComponent } from './component-rewrite'
import { listWindowAskedOf } from './list-window-pass'
import { sectionRows, type SectionReader } from './section-rows'
import type { Component } from '@/domain/models/app/pages/components'
import type { DataSource } from '@/domain/models/app/pages/components/data-source'

type RecordRow = Readonly<Record<string, unknown>>

/** The private marker a list's drawn window carries to its renderer. */
export const LIST_WINDOW_DRAWN = '_listWindowDrawn'

/** The window a list draws: what its controls and its status say, and where they lead. */
export interface DrawnListWindow {
  readonly key: string
  readonly mode: ListWindowMode
  /** The window shown: the one asked, or the first when it was past her rows. */
  readonly page: number
  /** How many windows her rows fill. */
  readonly pages: number
  /** The rows shown, and how many she may read (capped by `limit`). */
  readonly shown: number
  readonly total: number
  readonly base: WindowAddressBase
}

/** A paged list's rows, their total, and the window they are. */
export interface WindowedRows {
  readonly rows: readonly RecordRow[]
  readonly total: number
  readonly bounded: boolean
  readonly drawn: DrawnListWindow
}

/**
 * The rows of `component`'s window, when the page handed it one; `undefined`
 * for any other list, read as before (`sectionRows`).
 */
export async function windowedSectionRows(
  component: Component,
  dataSource: DataSource | undefined,
  tableName: string,
  ctx: SectionReader
): Promise<WindowedRows | undefined> {
  const asked = listWindowAskedOf(component)
  if (asked === undefined || ctx.nestedInRows === true) return undefined
  const { paging } = asked
  const read = (n: number) =>
    sectionRows(dataSource, tableName, { ...ctx, window: windowReadOf(paging, n) })
  const answer = await read(asked.asked)
  const pages = windowsOf(paging, answer.total)
  const page = asked.asked <= Math.max(pages, 1) ? asked.asked : 1
  // Past her rows: an appending read already holds the first window; a numbered one reads it.
  const drawn = page === asked.asked || appends(paging) ? answer : await read(1)
  const rows = drawn.rows.slice(
    0,
    keptRowsOf(paging, page, Math.min(drawn.rows.length, page * paging.size))
  )
  const total = paging.limit === undefined ? drawn.total : Math.min(drawn.total, paging.limit)
  // An appending list stops at the engine's bound, and says how many of her rows it shows.
  const bounded = appends(paging) && total > APPENDED_ROWS_MAX && page === pages
  return {
    rows,
    total,
    bounded,
    drawn: {
      key: asked.key,
      mode: paging.mode,
      page,
      pages,
      shown: rows.length,
      total,
      base: asked.base,
    },
  }
}

/** `component` carrying the window it draws, for its renderer (`special-components.tsx`). */
export const withDrawnWindow = (
  component: Component,
  windowed: WindowedRows | undefined
): Component =>
  windowed === undefined
    ? component
    : rewriteComponent(component, {
        props: { ...(component.props ?? {}), [LIST_WINDOW_DRAWN]: windowed.drawn },
      })
