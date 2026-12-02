/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The parse stage of a busy-times read: the kept components' times read
 * `BUSY_CHUNK` values a step, whatever the components hold, so one event
 * carrying a long `EXDATE` or `RDATE` list is read across many steps as a
 * feed of many small events is. A date or a time costs one value, an `RDATE`
 * or `FREEBUSY` period two, against both the step and the read's charge of
 * `maxValues`.
 */

import { Chunk } from 'effect'
import { type IcsTime } from './icalendar'
import {
  periodOf,
  readBusyEventCore,
  type BusyComponent,
  type BusyEvent,
} from './icalendar-busy-events'
import { parseTime, type ContentLine } from './icalendar-reader'
import type { BusyExpansion } from './icalendar-busy-expand'
import type { ZoneReading } from './icalendar-zones'

/** Values read between two yields. */
export const PARSE_CHUNK = 5000

type Period = { readonly start: IcsTime; readonly end?: IcsTime | undefined }

/** One value of a component's lists, and what reading it costs. */
interface ListItem {
  readonly line: ContentLine
  readonly value: string
  readonly cost: number
}

/** A component being read: its own times, and how far through its lists the read is. */
interface OpenComponent {
  readonly kind: string
  readonly event: BusyEvent | undefined
  readonly items: readonly ListItem[]
  readonly index: number
  /** What its list values still to read cost: charged before they are read. */
  readonly pending: number
  readonly exdates: Chunk.Chunk<IcsTime>
  readonly rdates: Chunk.Chunk<Period>
  readonly periods: Chunk.Chunk<{ readonly start: IcsTime; readonly end: IcsTime }>
}

/** Reading the kept components' times. */
export interface ParseState {
  readonly stage: 'parse'
  readonly expansion: BusyExpansion
  /** The names this read met that are not zones, remembered for this read only. */
  readonly zones: ZoneReading
  readonly components: readonly BusyComponent[]
  readonly index: number
  readonly open: OpenComponent | undefined
  readonly events: Chunk.Chunk<BusyEvent>
  readonly periods: Chunk.Chunk<{ readonly start: IcsTime; readonly end: IcsTime }>
  readonly malformed: number
  readonly values: number
}

export type ParseStep =
  | { readonly kind: 'parsing'; readonly state: ParseState }
  | { readonly kind: 'parsed'; readonly state: ParseState }
  | { readonly kind: 'failed'; readonly values: number }

const CORE_VALUES = new Set(['DTSTART', 'DTEND', 'RECURRENCE-ID'])

/** The list values a component holds, `FREE` periods of a free/busy component left out. */
const itemsOf = (component: BusyComponent): readonly ListItem[] =>
  component.lines
    .filter((line) =>
      component.kind === 'VFREEBUSY'
        ? line.name === 'FREEBUSY' && (line.params['FBTYPE'] ?? 'BUSY').toUpperCase() !== 'FREE'
        : line.name === 'EXDATE' || line.name === 'RDATE'
    )
    .flatMap((line) =>
      line.value.split(',').map((raw) => {
        const value = raw.trim()
        const period = line.name === 'FREEBUSY' || value.includes('/')
        return { line, value, cost: period ? 2 : 1 }
      })
    )

/** The values a component's own times cost: its `DTSTART`, `DTEND` and `RECURRENCE-ID`. */
const coreCost = (component: BusyComponent): number =>
  component.lines.filter((line) => CORE_VALUES.has(line.name)).length

/** Open the next component: its own times read, its lists to read. */
const openNext = (state: ParseState, component: BusyComponent) => {
  const cost = coreCost(component)
  const event =
    component.kind === 'VEVENT'
      ? readBusyEventCore(component.lines, state.expansion.zone, state.zones)
      : undefined
  const unread = component.kind === 'VEVENT' && event === undefined
  const items = unread ? [] : itemsOf(component)
  const open: OpenComponent = {
    kind: component.kind,
    event,
    items,
    index: 0,
    pending: items.reduce((sum, item) => sum + item.cost, 0),
    exdates: Chunk.empty(),
    rdates: Chunk.empty(),
    periods: Chunk.empty(),
  }
  const next = {
    ...state,
    index: state.index + 1,
    open,
    malformed: state.malformed + (unread ? 1 : 0),
    values: state.values + cost,
  }
  return { state: next, cost }
}

/** One list value read onto its component. */
const readItem = (open: OpenComponent, item: ListItem, state: ParseState): OpenComponent => {
  const { zone } = state.expansion
  if (item.line.name === 'EXDATE') {
    const time = parseTime({ ...item.line, value: item.value }, zone, state.zones)
    return time === undefined ? open : { ...open, exdates: Chunk.append(open.exdates, time) }
  }
  const period = periodOf(item.line, item.value, zone, state.zones)
  if (period === undefined) return open
  if (item.line.name === 'RDATE') return { ...open, rdates: Chunk.append(open.rdates, period) }
  return period.end === undefined
    ? open
    : { ...open, periods: Chunk.append(open.periods, { start: period.start, end: period.end }) }
}

/** A component whose lists are read, kept as its event or its busy periods. */
const close = (state: ParseState, open: OpenComponent): ParseState => {
  if (open.kind === 'VFREEBUSY') {
    return { ...state, open: undefined, periods: Chunk.appendAll(state.periods, open.periods) }
  }
  if (open.event === undefined) return { ...state, open: undefined }
  const event = {
    ...open.event,
    exdates: Chunk.toReadonlyArray(open.exdates),
    rdates: Chunk.toReadonlyArray(open.rdates),
  }
  return { ...state, open: undefined, events: Chunk.append(state.events, event) }
}

/** Read the open component's list values while `left` allows, then close it once all are read. */
const continueOpen = (state: ParseState, left: number) => {
  const open = state.open!
  const slice = open.items.slice(open.index, open.index + Math.max(0, left))
  const taken = slice.reduce(
    (acc, item) =>
      acc.stopped || acc.cost + item.cost > left
        ? { ...acc, stopped: true }
        : {
            open: readItem(acc.open, item, state),
            cost: acc.cost + item.cost,
            count: acc.count + 1,
            stopped: false,
          },
    { open, cost: 0, count: 0, stopped: false }
  )
  const read = {
    ...taken.open,
    index: open.index + taken.count,
    pending: open.pending - taken.cost,
  }
  const values = state.values + taken.cost
  const next =
    read.index >= read.items.length
      ? close({ ...state, values }, read)
      : { ...state, values, open: read }
  return { state: next, left: left - taken.cost }
}

/** Read at most `PARSE_CHUNK` values: the open component's, then the next components'. */
export const stepParse = (start: ParseState): ParseStep => {
  const { maxValues } = start.expansion.bounds
  const first =
    start.open === undefined
      ? { state: start, left: PARSE_CHUNK }
      : continueOpen(start, PARSE_CHUNK)
  const walk = start.components
    .slice(first.state.index, first.state.index + PARSE_CHUNK)
    .reduce((acc, component) => {
      if (acc.left <= 0 || acc.state.open !== undefined) return acc
      // A component whose own times do not fit waits for the next step.
      if (coreCost(component) > acc.left) return { ...acc, left: 0 }
      const opened = openNext(acc.state, component)
      return continueOpen(opened.state, acc.left - opened.cost)
    }, first)
  // Past the charge nothing more counts: the read fails, saying what was read before this step.
  // An open component's list is charged whole, so one too long fails before it is read.
  const charged = walk.state.values + (walk.state.open?.pending ?? 0)
  if (charged > maxValues) return { kind: 'failed', values: start.values }
  const done = walk.state.open === undefined && walk.state.index >= walk.state.components.length
  return { kind: done ? 'parsed' : 'parsing', state: walk.state }
}

/** The parse stage's first state, over the components the walk kept. */
export const beginParse = (
  components: readonly BusyComponent[],
  expansion: BusyExpansion,
  context: { readonly skipped: number; readonly zones: ZoneReading }
): ParseState => ({
  stage: 'parse',
  expansion,
  zones: context.zones,
  components,
  index: 0,
  open: undefined,
  events: Chunk.empty(),
  periods: Chunk.empty(),
  malformed: context.skipped,
  values: 0,
})
