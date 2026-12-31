/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { CONTROL_TABLE_KEY } from '@/domain/models/app/pages/record-control-service'
import { substituteRecordVars } from '@/domain/models/app/pages/substitute-record-vars'
import {
  componentField,
  componentFields,
  entryAsComponent,
  keyOf,
  rewriteComponent,
  type RenderProps,
} from './component-rewrite'
import { walkComponentSlots, type ComponentListEntry } from './component-slot-walk'
import { withControlRecord } from './record-control-binding'
import type { Component } from '@/domain/models/app/pages/components'

type Node = Readonly<Record<string, unknown>>

/** Whether the `crud` action of the button `component` writes a record of `tableName`. */
const actsOnTable = (component: Component, tableName: string): boolean => {
  const action = componentField(component, 'action')
  return keyOf(action, 'type') === 'crud' && keyOf(action, 'table') === tableName
}

/**
 * The props of a button told the record of `tableName` it is drawn on, or `undefined`
 * for one that record says nothing to: a button the record can disable gets its
 * id and the server's verdict ({@link withControlRecord}), whatever its action;
 * a `crud` button on the table gets its id. One that already holds a record
 * keeps it.
 */
const propsOnRecord = (
  component: Component,
  record: Node,
  tableName: string
): RenderProps | undefined => {
  const props: RenderProps = component.props ?? {}
  if (component.type !== 'button' || props['_record'] !== undefined) return undefined
  if (componentFields(component)[CONTROL_TABLE_KEY] === tableName) {
    return withControlRecord(component, props, record)
  }
  return actsOnTable(component, tableName) ? { ...props, _record: { id: record['id'] } } : undefined
}

/** The button's `disabledReason` filled from the record, as its label is; nothing without one. */
const filledReasonOf = (
  component: Component,
  record: Node
): { readonly disabledReason?: string } => {
  const { disabledReason } = componentFields(component)
  return typeof disabledReason === 'string'
    ? { disabledReason: substituteRecordVars(disabledReason, record) }
    : {}
}

/**
 * A page bound to one record hands that record to the buttons placed in the
 * page, as a row template hands its row to the buttons of each row: its id to
 * every `crud` button on its table (an update writes the page's record, a
 * delete removes it), and its id with the server's verdict to every button
 * whose `disabledWhen` reads it.
 *
 * The id is read from the bound record, never from a route parameter: the
 * segment that names the record need not be called `id`, nor hold the id. A
 * node carrying its own `dataSource` is not entered (its children read their
 * own records), and a button that already holds a record keeps it.
 */
export function bindPageRecordToButtons(
  component: Component,
  record: Node,
  tableName: string
): Component {
  if (componentField(component, 'dataSource') !== undefined) return component
  return bindRecordToButtonsWithin(component, record, tableName)
}

/**
 * A component bound to one record by its own `dataSource` (`mode: 'single'`)
 * hands that record's id to the `crud` buttons on its table placed inside it,
 * as a page bound to one record does: the button writes the component's record,
 * not the page's and not the table's first row. The bound node itself is
 * entered; a node nested in it with its own `dataSource` is not.
 */
export function bindRecordToButtonsWithin(
  component: Component,
  record: Node,
  tableName: string
): Component {
  const props = propsOnRecord(component, record, tableName)
  if (props !== undefined) {
    return rewriteComponent(component, { props, ...filledReasonOf(component, record) })
  }
  const walk = (entries: readonly ComponentListEntry[]): readonly ComponentListEntry[] =>
    entries.map((entry) =>
      typeof entry === 'string'
        ? entry
        : bindPageRecordToButtons(entryAsComponent(entry), record, tableName)
    )
  return component.children === undefined
    ? rewriteComponent(component, walkComponentSlots(component, walk))
    : rewriteComponent(component, {
        ...walkComponentSlots(component, walk),
        children: walk(component.children),
      })
}
