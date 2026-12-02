/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { DrawerFieldAccess } from './resolve-record-drawer-access'

/** The field a footer action's `visibleWhen` reads, when it reads one. */
const conditionFieldOf = (action: unknown): string | undefined => {
  if (typeof action !== 'object' || action === null) return undefined
  const condition = (action as Readonly<Record<string, unknown>>)['visibleWhen']
  if (typeof condition !== 'object' || condition === null) return undefined
  const { field } = condition as Readonly<Record<string, unknown>>
  return typeof field === 'string' ? field : undefined
}

/**
 * A sheet's footer actions as its reader may be offered them: an action whose
 * `visibleWhen` reads a field the reader may not read is left out, the way a
 * view laid out by a hidden field is not offered, since its condition could
 * only be judged on a value she is never sent. Every other action is kept.
 */
export function withoutActionsOnUnreadableFields(
  actions: unknown,
  access: DrawerFieldAccess | undefined
): unknown {
  if (access === undefined || !Array.isArray(actions)) return actions
  const unreadable = new Set(access.unreadable)
  return actions.filter((action) => {
    const field = conditionFieldOf(action)
    return field === undefined || !unreadable.has(field.split('.')[0] ?? field)
  })
}
