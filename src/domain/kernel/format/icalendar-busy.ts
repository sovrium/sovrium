/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The busy times of an iCalendar (RFC 5545) feed: a list of `[start, end)`
 * instants, and nothing else.
 *
 * An event blocks unless it is cancelled, transparent, or one Outlook marks
 * free; an all-day event covers its dates from midnight to midnight in the
 * host's zone; a free/busy component's busy periods block and its free ones
 * do not. Repeating events are expanded (`icalendar-busy-expand.ts`,
 * `icalendar-recurrence.ts`).
 *
 * The walk keeps a handful of properties per component (its times, status,
 * transparency, uid and rule) and drops every other line as it reads it:
 * titles, places, attendees, descriptions and `X-` properties never leave
 * this module, and only intervals come out of it.
 *
 * Every bound is a count (`BUSY_READ_BOUNDS`), and passing one is a failure
 * VALUE: the reader is pure, synchronous and linear in the body.
 */

import { Chunk } from 'effect'
import { BUSY_READ_BOUNDS, type BusyComponent, type BusyReadBounds } from './icalendar-busy-events'
import {
  BUSY_CHUNK,
  beginStages,
  continueStages,
  type BusyReadResult,
  type BusyStageState,
} from './icalendar-busy-steps'
import { parseContentLine, unfoldLines, type ContentLine } from './icalendar-reader'

/** The properties a component keeps; every other line is dropped as it is read. */
const KEPT = new Set([
  'UID',
  'DTSTART',
  'DTEND',
  'DURATION',
  'STATUS',
  'TRANSP',
  'X-MICROSOFT-CDO-BUSYSTATUS',
  'RECURRENCE-ID',
  'RRULE',
  'EXDATE',
  'RDATE',
  'FREEBUSY',
])

const READ_COMPONENTS = new Set(['VEVENT', 'VFREEBUSY'])

interface Walk {
  readonly phase: 'before' | 'inside' | 'after'
  /** How many components are open below the calendar. */
  readonly depth: number
  readonly open: { readonly kind: string; readonly lines: Chunk.Chunk<ContentLine> } | undefined
  readonly components: Chunk.Chunk<BusyComponent>
  /** `VEVENT` and `VFREEBUSY` components met directly below the calendar. */
  readonly count: number
  /** Lines skipped unread: too long, or not a content line. */
  readonly skipped: number
}

/** A `BEGIN` below the calendar: one deeper, and a component opened at the top. */
const openComponent = (walk: Walk, name: string): Walk => {
  const depth = walk.depth + 1
  if (depth !== 1 || !READ_COMPONENTS.has(name)) return { ...walk, depth }
  return { ...walk, depth, count: walk.count + 1, open: { kind: name, lines: Chunk.empty() } }
}

/** An `END` below the calendar: one up, closing the component at the top. */
const closeComponent = (walk: Walk, name: string): Walk => {
  if (walk.depth === 0) return name === 'VCALENDAR' ? { ...walk, phase: 'after' } : walk
  const closing = walk.depth === 1 ? walk.open : undefined
  return {
    ...walk,
    depth: walk.depth - 1,
    open: walk.depth === 1 ? undefined : walk.open,
    components:
      closing === undefined
        ? walk.components
        : Chunk.append(walk.components, {
            kind: closing.kind,
            lines: Chunk.toReadonlyArray(closing.lines),
          }),
  }
}

/**
 * One line of the walk. Only the components directly below the calendar are
 * read, and a property counts only at its component's own level: a component
 * nested in one (a `VALARM`), at any depth, is skipped with everything inside
 * it. Depth is a count, so the walk never recurses however deep a feed nests.
 */
const stepWalk = (walk: Walk, line: ContentLine): Walk => {
  if (walk.phase === 'after') return walk
  const name = line.value.trim().toUpperCase()
  if (walk.phase === 'before') {
    return line.name === 'BEGIN' && name === 'VCALENDAR' ? { ...walk, phase: 'inside' } : walk
  }
  if (line.name === 'BEGIN') return openComponent(walk, name)
  if (line.name === 'END') return closeComponent(walk, name)
  if (walk.depth !== 1 || walk.open === undefined || !KEPT.has(line.name)) return walk
  return {
    ...walk,
    open: { ...walk.open, lines: Chunk.append(walk.open.lines, line) },
  }
}

const OPENING: Walk = {
  phase: 'before',
  depth: 0,
  open: undefined,
  components: Chunk.empty(),
  count: 0,
  skipped: 0,
}

/** One line of the walk, a line too long to read or not a content line skipped and counted. */
const walkLine =
  (bounds: BusyReadBounds) =>
  (state: Walk, raw: string): Walk => {
    // Past the components' bound the read fails: nothing more is parsed.
    if (state.count > bounds.maxComponents) return state
    const parsed = raw.length > bounds.maxLineLength ? undefined : parseContentLine(raw)
    return parsed === undefined ? { ...state, skipped: state.skipped + 1 } : stepWalk(state, parsed)
  }

/** Walking the body's lines, `BUSY_CHUNK` lines a step. */
interface WalkState {
  readonly stage: 'walk'
  readonly lines: readonly string[]
  readonly index: number
  readonly walk: Walk
  readonly options: BusyReadOptions
}

/** What a read keeps: the host's zone, the window, and its bounds. */
export interface BusyReadOptions {
  readonly zone: string
  readonly window: { readonly from: number; readonly to: number }
  readonly bounds?: BusyReadBounds
}

/** One step of a read: its result, or where it stands. */
export type BusyReadStep =
  | { readonly done: true; readonly result: BusyReadResult }
  | { readonly done: false; readonly state: WalkState | BusyStageState }

const NOTHING_COUNTED = { values: 0, candidates: 0 }

/** The walk's end: a refusal, or the components handed to the next stages. */
const afterWalk = (state: WalkState, bounds: BusyReadBounds): BusyReadStep => {
  const { walk, options } = state
  if (walk.phase === 'before') {
    return { done: true, result: { ok: false, reason: 'not-a-calendar', counts: NOTHING_COUNTED } }
  }
  if (walk.count > bounds.maxComponents) {
    const reason = 'too-many-components'
    return { done: true, result: { ok: false, reason, counts: NOTHING_COUNTED } }
  }
  const expansion = { zone: options.zone, window: options.window, bounds }
  return beginStages(Chunk.toReadonlyArray(walk.components), expansion, walk.skipped)
}

const stepWalkState = (state: WalkState): BusyReadStep => {
  const bounds = state.options.bounds ?? BUSY_READ_BOUNDS
  if (state.index >= state.lines.length) return afterWalk(state, bounds)
  const chunk = state.lines.slice(state.index, state.index + BUSY_CHUNK)
  const walk = chunk.reduce(walkLine(bounds), state.walk)
  return { done: false, state: { ...state, walk, index: state.index + chunk.length } }
}

/** The first step of a read: the body unfolded and split, refused past its lines' bound. */
export const beginBusyRead = (body: string, options: BusyReadOptions): BusyReadStep => {
  const bounds = options.bounds ?? BUSY_READ_BOUNDS
  const lines = unfoldLines(body).filter((line) => line !== '')
  if (lines.length > bounds.maxLines) {
    return { done: true, result: { ok: false, reason: 'too-many-lines', counts: NOTHING_COUNTED } }
  }
  return { done: false, state: { stage: 'walk', lines, index: 0, walk: OPENING, options } }
}

/** One more step of a read: at most `BUSY_CHUNK` lines, components or candidates of work. */
export const continueBusyRead = (state: WalkState | BusyStageState): BusyReadStep =>
  state.stage === 'walk' ? stepWalkState(state) : continueStages(state)

const runToEnd = (step: BusyReadStep): BusyReadResult =>
  step.done ? step.result : runToEnd(continueBusyRead(step.state))

/**
 * Read the busy times of the first `VCALENDAR` of `body`, kept from
 * `window.from` to `window.to`, each interval clipped to it. `zone` is the
 * host's: a floating time, a `TZID` the runtime does not know and an all-day
 * event are read in it. Synchronous: a caller that must leave the event
 * loop to other work drives {@link beginBusyRead} and {@link continueBusyRead}
 * itself, yielding between steps.
 */
export const readBusyIntervals = (body: string, options: BusyReadOptions): BusyReadResult =>
  runToEnd(beginBusyRead(body, options))

export { BUSY_READ_BOUNDS } from './icalendar-busy-events'
export type { BusyInterval, BusyReadBounds, BusyReadFailure } from './icalendar-busy-events'
export type { BusyReadResult } from './icalendar-busy-steps'
