/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The conditions a page holds beside its data components, as its reader is
 * offered them. On a field closed to her:
 *
 *  - a filter bar with hand-written `fields` offers the others alone, and one
 *    left with none is not drawn;
 *  - a control publishing one condition (a select, a toggle, a slider…) is a
 *    filter as well, and is not drawn;
 *  - a tab counting records under one loses its figure, and keeps its label.
 *
 * A bar and a control hold no records of their own, so the components listening
 * to their channel decide, each by the table or the view it reads: a field one
 * of them serves her is offered. A field no table of the channel declares is the
 * author's own (an address's parameter, a system source's column) and stays. A
 * figure is judged by the table or the view it counts. A component reading a view
 * is served what that view lists, whoever reads the table. The counterpart for
 * `fieldsFrom`, which names its table, is `filter-bar-fields-from-resolver.ts`.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { pruneNodes } from '@/domain/models/app/pages/component-prune-service'
import { nodesIn } from '@/domain/models/app/pages/component-tree-has-type'
import { findViewByKey } from '@/domain/models/app/tables/views/view-read-service'
import { keyOf } from './component-rewrite'
import {
  readsAsDeclared,
  servesField,
  viewServesField,
  type JudgedReader,
} from './reader-field-judge'
import type { App } from '@/domain/models/app'

type Table = NonNullable<App['tables']>[number]

/** What reads records: a declared table, through one of its views or not. */
interface Reading {
  readonly table: Table
  readonly view: unknown
}

/** One component listening to a channel, by what it reads. */
interface Listener extends Reading {
  readonly channel: unknown
}

/** What a binding reads, `undefined` when it names no declared table. */
const readingOf = (binding: unknown, app: App): Reading | undefined => {
  const table = app.tables?.find((candidate) => candidate.name === keyOf(binding, 'table'))
  return table === undefined ? undefined : { table, view: keyOf(binding, 'view') }
}

/** Every component of `nodes` reading a declared table on a channel, at any depth. */
const listenersIn = (nodes: readonly unknown[], app: App): readonly Listener[] =>
  nodesIn(nodes, (node) => keyOf(node['dataSource'], 'bindTo') !== undefined).flatMap((node) => {
    const reading = readingOf(node['dataSource'], app)
    return reading === undefined
      ? []
      : [{ ...reading, channel: keyOf(node['dataSource'], 'bindTo') }]
  })

/** The field a condition reads, a dotted name by its first part. */
const ownFieldOf = (field: string): string => field.split('.')[0] ?? field

const declares = ({ table }: Reading, field: string): boolean =>
  table.fields.some(({ name }) => name === ownFieldOf(field))

/** Whether one reading serves the reader `field`: its view when it reads one, else its table. */
const serves = ({ table, view }: Reading, field: string, reader: JudgedReader): boolean => {
  const read = view === undefined ? undefined : findViewByKey(table.views, String(view))
  return read === undefined
    ? servesField(table, ownFieldOf(field), [], reader)
    : viewServesField(table, read, ownFieldOf(field), reader)
}

/** The hand-written fields of a bar, `undefined` for any other node. */
const writtenFields = (node: unknown): readonly unknown[] | undefined => {
  const fields = keyOf(node, 'type') === 'filter-bar' ? keyOf(node, 'fields') : undefined
  return Array.isArray(fields) ? fields : undefined
}

/** The `conditions` a bar opens with, less those on a field its reader is not offered. */
export const openingOn = (bar: object, isOffered: (field: string) => boolean): object => {
  const conditions = keyOf(bar, 'conditions')
  if (!Array.isArray(conditions)) return {}
  return {
    conditions: conditions.filter((condition) => {
      const field = keyOf(condition, 'field')
      return typeof field !== 'string' || isOffered(ownFieldOf(field))
    }),
  }
}

/** The controls whose value a channel reads; a data component publishes its selected record. */
const FILTERING_CONTROLS: ReadonlySet<unknown> = new Set([
  'combobox',
  'date-range-picker',
  'native-select',
  'select',
  'slider',
  'switch',
  'toggle',
  'toggle-group',
])

/** Whether a node is a control, whose `publishes` may be a condition on a field. */
const isFilteringControl = (node: object): boolean => FILTERING_CONTROLS.has(keyOf(node, 'type'))

/** Whether a figure counts under a condition on a declared field its reading does not serve. */
const countsByClosed = (count: unknown, reader: JudgedReader): boolean => {
  const reading = readingOf(count, reader.app)
  const filter = keyOf(count, 'filter')
  if (reading === undefined || !Array.isArray(filter)) return false
  return filter
    .map((condition) => keyOf(condition, 'field'))
    .filter((field) => typeof field === 'string')
    .some((field) => declares(reading, field) && !serves(reading, field, reader))
}

/** A tab set with each figure the reader may be told; the node itself when that is all of them. */
const withServedCounts = <N extends object>(node: N, reader: JudgedReader): N => {
  const panels = keyOf(node, 'type') === 'tabs' ? keyOf(node, 'panels') : undefined
  if (!Array.isArray(panels)) return node
  if (!panels.some((panel) => countsByClosed(keyOf(panel, 'count'), reader))) return node
  const told = panels.map((panel: unknown) => {
    if (!isRecord(panel) || !countsByClosed(panel['count'], reader)) return panel
    const { count: _closed, ...rest } = panel
    return rest
  })
  return { ...node, panels: told }
}

/** `components` with the filters and the counted tabs their reader is served. */
export function withServedFilters(
  components: readonly unknown[],
  reader: JudgedReader
): readonly unknown[] {
  if (readsAsDeclared(reader)) return components
  const listeners = listenersIn(components, reader.app)
  const isOffered = (publisher: object, field: unknown): boolean => {
    if (typeof field !== 'string') return true
    const channel = keyOf(keyOf(publisher, 'publishes'), 'bindTo')
    const declaring = listeners.filter((one) => one.channel === channel && declares(one, field))
    return declaring.length === 0 || declaring.some((one) => serves(one, field, reader))
  }
  const offered = (bar: object) =>
    writtenFields(bar)?.filter((entry) => isOffered(bar, keyOf(entry, 'name')))
  return pruneNodes(components, {
    keep: (node) => {
      if (!isRecord(node)) return true
      if (isFilteringControl(node)) return isOffered(node, keyOf(node['publishes'], 'field'))
      return offered(node)?.length !== 0
    },
    reshape: (node) => {
      const fields = offered(node)
      if (fields === undefined) return withServedCounts(node, reader)
      if (fields.length === writtenFields(node)?.length) return node
      return { ...node, fields, ...openingOn(node, (field) => isOffered(node, field)) }
    },
  })
}
