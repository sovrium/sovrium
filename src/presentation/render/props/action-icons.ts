/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveLucideIconNode } from '@/presentation/render/elements/lucide-resolver'

/** Every `icon` name an action list holds. */
const iconNamesOf = (items: unknown): readonly string[] =>
  Array.isArray(items)
    ? items.flatMap((item: unknown) => {
        const icon = (item as { readonly icon?: unknown } | null)?.icon
        return typeof icon === 'string' ? [icon] : []
      })
    : []

/**
 * The Lucide geometry of every `icon` a grid's row and bulk actions name,
 * resolved on the server as a button's is and keyed by name, so the grid
 * draws them with no icon set in the browser. Kept beside the actions rather
 * than written into them, so the actions reach the island exactly as the
 * config wrote them. A name Lucide does not have is left out and draws
 * nothing. `undefined` when no action names an icon.
 */
export const actionIconsOf = (grid: {
  readonly bulkActions?: unknown
  readonly rowActions?: unknown
  readonly columns?: unknown
}): Readonly<Record<string, unknown>> | undefined => {
  const columns = Array.isArray(grid.columns) ? grid.columns : []
  const names = [
    ...iconNamesOf(grid.bulkActions),
    ...iconNamesOf(grid.rowActions),
    ...columns.flatMap((column: unknown) =>
      iconNamesOf((column as { readonly actions?: unknown } | null)?.actions)
    ),
  ]
  const entries = [...new Set(names)].flatMap((name) => {
    const iconNode = resolveLucideIconNode(name)
    return iconNode === undefined ? [] : [[name, iconNode] as const]
  })
  return entries.length === 0 ? undefined : Object.fromEntries(entries)
}
