/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A board, a calendar, a timeline, a chart or a KPI, as its reader may see
 * it, on a table she may read.
 *
 * Each of them names fields of its table in its own configuration — the field
 * a board lays its columns out by, the one a calendar colours its events by,
 * the axis a chart groups by — and its island props carry that configuration
 * and what the server derives from it: the field's option labels, their
 * colours, its day-valued date fields. All of it is written into the page. So
 * a field the reader may not read (`readableFieldsOf`, the records API's own
 * answer) is a DIMENSION the component drops for her: the board is drawn
 * ungrouped, the events and bars uncoloured, the footer without that item, the
 * column headers without a figure computed over it —
 * and neither the field's name nor any of its options reaches the page.
 *
 * A dimension the component cannot be drawn without leaves it with nothing
 * meaningful to show, and it is WITHHELD exactly as over a table she may not
 * read (`withheld-component.ts`): a calendar whose date field she may not
 * read, a timeline whose start field she may not read, a chart whose category
 * or plotted value she may not read, a figure counted under a condition on one.
 * For a reader served a set of fields and no other (`recordViewForServed`), a map
 * whose location field, and a tree whose parent field, is outside it as well.
 * A condition is never taken off what it conditions: the part goes with it.
 *
 * Without a stamp — no auth, or a render outside the page route funnel — the
 * component is returned as written.
 */

import {
  componentFields,
  synthesizedComponent,
} from '@/presentation/render/resolve/component-rewrite'
import { readableFieldsForComponent, readableFieldsOf } from './caller-table-inputs'
import type { CallerTableView } from '@/application/ports/services/page-renderer'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'

type Bag = Readonly<Record<string, unknown>>

/** `true` for a declared field of the table its reader may not read. */
type IsHidden = (field: unknown) => boolean

/** `true` for a condition the page may not tell its reader ({@link closedConditions}). */
type IsClosed = (condition: unknown) => boolean

/** The component, or the answer that it must leave the page. */
export type RecordViewForReader = Component | 'withheld'

const bagOf = (value: unknown): Bag | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Bag) : undefined

/** `bag` without `key`, when the field `key` names is hidden from the reader. */
const withoutHidden = (bag: Bag, key: string, isHidden: IsHidden): Bag => {
  if (!isHidden(bag[key])) return bag
  const { [key]: _hidden, ...rest } = bag
  return rest
}

/** `bag` without the keys naming hidden fields. */
const withoutHiddenKeys = (bag: Bag, keys: readonly string[], isHidden: IsHidden): Bag =>
  keys.reduce((acc, key) => withoutHidden(acc, key, isHidden), bag)

/** A nested object dropped whole when its own `field` is hidden. */
const withoutHiddenAxis = (bag: Bag, key: string, isHidden: IsHidden): Bag => {
  if (!isHidden(bagOf(bag[key])?.['field'])) return bag
  const { [key]: _hidden, ...rest } = bag
  return rest
}

/** A list of `{ field }` entries less those naming a hidden field. */
const withoutHiddenEntries = (entries: unknown, isHidden: IsHidden): unknown =>
  Array.isArray(entries) ? entries.filter((entry) => !isHidden(bagOf(entry)?.['field'])) : entries

/** The binding's own projection less the hidden fields. */
function bindingForReader(component: Bag, isHidden: IsHidden): Bag {
  const dataSource = bagOf(component['dataSource'])
  const fields = dataSource?.['fields']
  if (dataSource === undefined || !Array.isArray(fields)) return component
  return { ...component, dataSource: { ...dataSource, fields: fields.filter((f) => !isHidden(f)) } }
}

/**
 * A board's column axis for the reader: an empty `kanbanGroupBy` — present,
 * naming no field — when its field is hidden, which the island draws as ONE
 * column holding every card (an absent `kanbanGroupBy` stays the author's
 * missing-configuration notice). Its `collapsed` values go with it: they are
 * the hidden field's options. One column leaves no column to drag a card to.
 */
const ungroupedWhenHidden = (component: Bag, isHidden: IsHidden): Bag =>
  isHidden(bagOf(component['kanbanGroupBy'])?.['field'])
    ? { ...component, kanbanGroupBy: {}, drag: { enabled: false } }
    : component

/**
 * A board's column figure (`kanbanGroupBy.aggregate`) is dropped when the field
 * it aggregates is hidden — a `count` too, since how many cards hold a value is
 * itself read from the field. The header then prints its count alone: a total
 * computed over a field she may not read never reaches her page.
 */
const withoutHiddenAggregate = (component: Bag, isHidden: IsHidden): Bag => {
  const groupBy = bagOf(component['kanbanGroupBy'])
  if (groupBy === undefined) return component
  const narrowed = withoutHiddenAxis(groupBy, 'aggregate', isHidden)
  return narrowed === groupBy ? component : { ...component, kanbanGroupBy: narrowed }
}

/**
 * A board: ungrouped, un-laned and uncoloured by a hidden field; its column
 * figure and its footer without it.
 */
function kanbanForReader(component: Bag, isHidden: IsHidden): Bag {
  const card = bagOf(component['card'])
  const laidOut = withoutHiddenAxis(
    ungroupedWhenHidden(
      withoutHiddenAggregate(withoutHidden(component, 'colorField', isHidden), isHidden),
      isHidden
    ),
    'swimlanes',
    isHidden
  )
  if (card === undefined) return laidOut
  const cardForReader = withoutHidden(card, 'colorField', isHidden)
  return {
    ...laidOut,
    card:
      cardForReader['footer'] === undefined
        ? cardForReader
        : { ...cardForReader, footer: withoutHiddenEntries(cardForReader['footer'], isHidden) },
  }
}

/** A calendar: withheld without its date field, otherwise without the hidden ones. */
function calendarForReader(component: Bag, isHidden: IsHidden): Bag | 'withheld' {
  if (isHidden(component['dateField'])) return 'withheld'
  return withoutHiddenKeys(
    component,
    ['endDateField', 'allDayField', 'labelField', 'colorField'],
    isHidden
  )
}

/**
 * A timeline's summary dropped whole when the field it reads, or the capacity
 * it divides by, is hidden: a sum or a utilization computed over a field she
 * may not read never reaches her page, nor does the field's name. A `count`
 * reads no field and stays.
 */
const withoutHiddenSummary = (props: Bag, isHidden: IsHidden): Bag => {
  const summary = bagOf(props['summary'])
  if (summary === undefined) return props
  if (!isHidden(summary['field']) && !isHidden(summary['capacityField'])) return props
  const { summary: _hidden, ...rest } = props
  return rest
}

/** A timeline: withheld without its start field, otherwise without the hidden ones. */
function timelineForReader(component: Bag, isHidden: IsHidden): Bag | 'withheld' {
  const props = bagOf(component['props']) ?? {}
  if (isHidden(props['startField'])) return 'withheld'
  const keys = ['endField', 'labelField', 'groupBy', 'colorField', 'dependencyField']
  return {
    ...component,
    props: withoutHiddenSummary(withoutHiddenKeys(props, keys, isHidden), isHidden),
  }
}

/** `true` when a chart's category or its plotted value is a hidden field. */
function chartAxisHidden(component: Bag, isHidden: IsHidden): boolean {
  const aggregate = bagOf(component['chartAggregate'])
  const category = aggregate?.['groupBy'] ?? bagOf(component['xAxis'])?.['field']
  const value = aggregate === undefined ? bagOf(component['yAxis'])?.['field'] : aggregate['field']
  return isHidden(category) || isHidden(value)
}

/**
 * A chart: withheld when its category or its plotted value is hidden — the
 * island has no ungrouped drawing — otherwise without the hidden series.
 */
function chartForReader(component: Bag, isHidden: IsHidden, isClosed: IsClosed): Bag | 'withheld' {
  if (chartAxisHidden(component, isHidden) || filtersByClosed(component['dataSource'], isClosed)) {
    return 'withheld'
  }
  const painted = withoutClosedPaints(component, isClosed)
  const { series } = painted
  if (!Array.isArray(series) || series.length === 0) return painted
  const readable = withoutHiddenEntries(series, isHidden) as readonly unknown[]
  return readable.length === 0 ? 'withheld' : { ...painted, series: readable }
}

/** Whether one of the conditions under a holder's `filter` is closed to the reader. */
const filtersByClosed = (holder: unknown, isClosed: IsClosed): boolean => {
  const filter = bagOf(holder)?.['filter']
  return Array.isArray(filter) && filter.some(isClosed)
}

/** A chart less the colour rules whose condition is closed to the reader: no bar is painted by them. */
function withoutClosedPaints(component: Bag, isClosed: IsClosed): Bag {
  const { barColor, ...rest } = component
  if (!Array.isArray(barColor)) return component
  const rules = barColor.filter((rule) => !isClosed(bagOf(rule)?.['when']))
  return rules.length === 0 ? rest : { ...rest, barColor: rules }
}

/**
 * A KPI: withheld — its label kept, as over a table she may not read — when
 * the field it aggregates is hidden, or a condition of the figure (a side of its
 * ratio, its own filter) reads one. Without its field the island would fall
 * back to a count, printing a number under a label that promises another. Its
 * sparkline goes whole with the field it sums or the date it is drawn along.
 */
function kpiForReader(component: Bag, isHidden: IsHidden, isClosed: IsClosed): Bag | 'withheld' {
  const aggregate = bagOf(component['kpiAggregate'])
  const counted = [component['dataSource'], aggregate?.['numerator'], aggregate?.['denominator']]
  if (isHidden(aggregate?.['field'])) return 'withheld'
  if (counted.some((holder) => filtersByClosed(holder, isClosed))) return 'withheld'
  const { sparkline, ...rest } = component
  const { field, groupBy } = bagOf(sparkline) ?? {}
  return isClosed({ field }) || isClosed({ field: groupBy }) ? rest : component
}

type ForReader = (component: Bag, isHidden: IsHidden, isClosed: IsClosed) => Bag | 'withheld'

const FOR_READER: Readonly<Record<string, ForReader>> = {
  kpi: kpiForReader,
  kanban: kanbanForReader,
  'event-calendar': calendarForReader,
  timeline: timelineForReader,
  chart: chartForReader,
}

/** True for a component type this module narrows. */
export function isRecordViewForReader(component: Component): boolean {
  return FOR_READER[component.type] !== undefined
}

/**
 * The declared fields of `table` whose values the reader of `component` may not
 * read, by name: what a condition may not be judged on for her. Her permission
 * map decides, so a field she may read counts even where the view leaves it out;
 * without one, the view serves her what she reads.
 */
export function unreadableFieldsOf(
  table: Tables[number],
  component: Component,
  callerTable: CallerTableView
): readonly string[] {
  const readable = new Set(
    callerTable.permissionMap === undefined
      ? readableFieldsForComponent(table, component, callerTable)
      : readableFieldsOf(table, callerTable)
  )
  return table.fields.map((field) => field.name).filter((name) => !readable.has(name))
}

/**
 * Whether a condition is closed to the reader: it reads one of the `unreadable`
 * fields, a dotted name by its first part. What it compares the field with is
 * the author's own data, whatever field is spelled like it.
 */
function closedConditions(unreadable: readonly string[]): IsClosed {
  const closed = new Set<unknown>(unreadable)
  return (condition) => closed.has(String(bagOf(condition)?.['field']).split('.')[0])
}

/**
 * A component whose island asks its own rows, as its reader is answered them:
 * `'withheld'` when its own `filter` reads a field closed to her, whatever it
 * draws, since without the condition it would say something else; without a
 * `sort` on such a field, her rows come in their usual order. The component
 * itself when neither reads one.
 */
export function ownRowsForReader(
  component: Component,
  table: Tables[number],
  callerTable: CallerTableView
): RecordViewForReader {
  const isClosed = closedConditions(unreadableFieldsOf(table, component, callerTable))
  const { sort, ...binding } = bagOf(componentFields(component)['dataSource']) ?? {}
  if (filtersByClosed(binding, isClosed)) return 'withheld'
  if (!Array.isArray(sort)) return component
  const open = sort.filter((rule) => !isClosed({ field: bagOf(rule)?.['field'] }))
  if (open.length === sort.length) return component
  return synthesizedComponent({
    ...componentFields(component),
    dataSource: open.length === 0 ? binding : { ...binding, sort: open },
  })
}

/** The component narrowed to the fields `readable` names, or `'withheld'`. */
function narrowedTo(
  component: Component,
  table: Tables[number],
  told: { readonly readable: readonly string[]; readonly isClosed: IsClosed }
): RecordViewForReader {
  const narrow = FOR_READER[component.type]
  if (narrow === undefined) return component
  const readable = new Set(told.readable)
  const declared = new Set(table.fields.map((f) => f.name))
  const isHidden: IsHidden = (field) =>
    typeof field === 'string' && declared.has(field) && !readable.has(field)
  const narrowed = narrow(
    bindingForReader(componentFields(component), isHidden),
    isHidden,
    told.isClosed
  )
  return narrowed === 'withheld' ? 'withheld' : synthesizedComponent(narrowed)
}

/**
 * The component as `callerTable`'s reader may see it — see the module header —
 * or `'withheld'` when a field it cannot be drawn without is hidden from her.
 */
export function recordViewForReader(
  component: Component,
  table: Tables[number],
  callerTable: CallerTableView | undefined
): RecordViewForReader {
  if (callerTable === undefined) return component
  return narrowedTo(component, table, {
    readable: readableFieldsForComponent(table, component, callerTable),
    isClosed: closedConditions(unreadableFieldsOf(table, component, callerTable)),
  })
}

/** The field a component of each type places its records by, and is not drawn without. */
const PLACED_BY: Readonly<Record<string, string>> = { map: 'locationField', tree: 'parentField' }

/**
 * {@link recordViewForReader} for a reader served the fields `served` of the
 * table and no other: a map or a tree placed by a field outside them is
 * withheld too.
 */
export function recordViewForServed(
  component: Component,
  table: Tables[number],
  served: readonly string[]
): RecordViewForReader {
  const unserved = table.fields.map(({ name }) => name).filter((name) => !served.includes(name))
  const placedBy = componentFields(component)[PLACED_BY[component.type] ?? '']
  if (typeof placedBy === 'string' && unserved.includes(placedBy)) return 'withheld'
  return narrowedTo(component, table, {
    readable: served,
    isClosed: closedConditions(unserved),
  })
}
