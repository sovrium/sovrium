/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { asPagePrintAction } from '@/domain/models/app/pages/page-print-action-service'
import type { Page } from '@/domain/models/app/pages'

/**
 * A menu row that prints the page.
 *
 * The menu island draws its rows itself and replaces its own markup when it
 * mounts, so a print row cannot carry the print button the client runtime
 * binds. What the island does is press a hidden print button of the page a
 * print row names through `trigger` (`menu-item-actions.ts`), as an
 * `openImport` row presses its hidden Import button. So each print row of a
 * dropdown or context menu's top level keeps its print action, gains the
 * `trigger` of a hidden print button of its own, appended to the page with the
 * row's paper, and picking the row presses it. (The load-time rules leave
 * a print nowhere else in a menu: `page-print-validation.ts`.)
 */

type Node = Readonly<Record<string, unknown>>

/** The menus whose top-level rows the island presses a hidden button from. */
const PRINTING_MENUS: ReadonlySet<unknown> = new Set(['dropdown-menu', 'context-menu'])

/** The id of the hidden print button the `index`-th print row of a page presses. */
const menuPrintButtonId = (index: number): string => `sovrium-menu-print-${index}`

/** Every print row of a printing menu's top level under `value`, in page order. */
const printRowsIn = (value: unknown): readonly Node[] => {
  if (Array.isArray(value)) return value.flatMap(printRowsIn)
  if (!isRecord(value)) return []
  const rows =
    PRINTING_MENUS.has(value['type']) && Array.isArray(value['menuItems'])
      ? value['menuItems'].filter(
          (item: unknown): item is Node =>
            isRecord(item) && asPagePrintAction(item['action']) !== undefined
        )
      : []
  return [...rows, ...Object.values(value).flatMap(printRowsIn)]
}

/** `value` with each row of `ids` pointed at its hidden button; untouched branches by reference. */
const pointRows = (value: unknown, ids: ReadonlyMap<unknown, string>): unknown => {
  if (Array.isArray(value)) {
    const mapped = value.map((item: unknown) => pointRows(item, ids))
    return mapped.every((item, index) => item === value[index]) ? value : mapped
  }
  if (!isRecord(value)) return value
  const trigger = ids.get(value)
  if (trigger !== undefined) return { ...value, action: { ...(value['action'] as Node), trigger } }
  const entries = Object.entries(value)
  const mapped = entries.map(([key, child]) => [key, pointRows(child, ids)] as const)
  return mapped.every(([, child], index) => child === entries[index]?.[1])
    ? value
    : Object.fromEntries(mapped)
}

/**
 * The page's components with every top-level print row of a dropdown or
 * context menu pointed at a hidden print button, followed by those buttons:
 * ordinary print buttons, drawn and bound as any is. A page with no print row
 * is returned by reference.
 */
export function withMenuPrintButtons(components: Page['components']): Page['components'] {
  const rows = printRowsIn(components)
  if (components === undefined || rows.length === 0) return components
  const ids = new Map(rows.map((row, index) => [row, menuPrintButtonId(index + 1)] as const))
  const buttons = rows.map((row, index) => ({
    type: 'button',
    content: typeof row['label'] === 'string' ? row['label'] : '',
    action: row['action'],
    props: { id: menuPrintButtonId(index + 1), hidden: true },
  }))
  const pointed = pointRows(components, ids) as NonNullable<Page['components']>
  return [...pointed, ...(buttons as NonNullable<Page['components']>)]
}
