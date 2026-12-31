/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { componentField, rewriteComponent } from '@/presentation/render/resolve/component-rewrite'
import { mayWriteRecords } from '@/presentation/render/resolve/write-permission-gates'
import type { DrawerFieldAccess } from './resolve-record-drawer-access'
import type { Component } from '@/domain/models/app/pages/components'

/** The field a footer action's `visibleWhen` reads, when it reads one. */
const conditionFieldOf = (action: unknown): string | undefined => {
  if (!isRecord(action)) return undefined
  const condition = action['visibleWhen']
  if (!isRecord(condition)) return undefined
  const { field } = condition
  return typeof field === 'string' ? field : undefined
}

/**
 * A sheet's footer actions, or a grid's row actions, as their reader may be offered them: an action whose
 * `visibleWhen` reads a field the reader may not read is left out, the way a
 * view laid out by a hidden field is not offered, since its condition could
 * only be judged on a value she is never sent. Every other action is kept.
 */
export function withoutActionsOnUnreadableFields(
  actions: unknown,
  access: Pick<DrawerFieldAccess, 'unreadable'> | undefined
): unknown {
  if (access === undefined || !Array.isArray(actions)) return actions
  const unreadable = new Set(access.unreadable)
  return actions.filter((action) => {
    const field = conditionFieldOf(action)
    return field === undefined || !unreadable.has(field.split('.')[0] ?? field)
  })
}

/**
 * A grid's columns, each column of row actions holding those its reader may be
 * offered: the rule of a sheet's footer ({@link withoutActionsOnUnreadableFields}).
 * One left with none goes. The same array back when none is left out.
 */
export function withOfferedRowActions<C>(
  columns: readonly C[] | undefined,
  access: Pick<DrawerFieldAccess, 'unreadable'>
): readonly C[] | undefined {
  const offered = columns?.flatMap((column) => {
    const actions = isRecord(column) ? column['actions'] : undefined
    if (!Array.isArray(actions)) return [column]
    const kept = withoutActionsOnUnreadableFields(actions, access) as readonly unknown[]
    if (kept.length === actions.length) return [column]
    return kept.length === 0 ? [] : [{ ...column, actions: kept }]
  })
  const isUnchanged =
    offered?.length === columns?.length && offered?.every((column, i) => column === columns?.[i])
  return isUnchanged === true ? columns : offered
}

/** Whether the table a footer action writes to through `crud` refuses that write to the reader. */
const isRefusedWrite = (item: unknown, reader: Parameters<typeof mayWriteRecords>[2]): boolean => {
  const action = isRecord(item) ? item['action'] : undefined
  if (!isRecord(action) || action['type'] !== 'crud') return false
  const { operation, table } = action
  if ((operation !== 'update' && operation !== 'delete') || typeof table !== 'string') return false
  return !mayWriteRecords(operation, table, reader)
}

/**
 * A sheet with the footer actions its reader may run: a `crud` update or delete
 * its table refuses her is left out, as a page button for the same write and the
 * sheet's own Delete are. Every other action, and every other component, is kept.
 */
export function withoutRefusedWrites(
  component: Component,
  reader: Parameters<typeof mayWriteRecords>[2]
): Component {
  const actions = component.type === 'sheet' ? componentField(component, 'actions') : undefined
  if (!Array.isArray(actions) || !actions.some((item) => isRefusedWrite(item, reader))) {
    return component
  }
  return rewriteComponent(component, {
    actions: actions.filter((item) => !isRefusedWrite(item, reader)),
  })
}
