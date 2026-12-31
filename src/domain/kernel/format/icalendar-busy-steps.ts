/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The stages of a busy-times read after its walk, each done a chunk at a
 * time so the caller can leave the event loop to other work between two
 * steps: the kept components' times are read `BUSY_CHUNK` components a step,
 * then the repeating events are expanded about `BUSY_CHUNK` candidates a step.
 * Every step is pure; the counters it carries are the read's own, and each
 * fails the read, as a value, past its bound.
 */

import { Chunk } from 'effect'
import {
  clocksFor,
  type BusyComponent,
  type BusyEvent,
  type BusyInterval,
  type BusyReadFailure,
} from './icalendar-busy-events'
import {
  clipped,
  mergedIntervals,
  replacedOf,
  seriesIntervals,
  spanOf,
  type BusyExpansion,
  type SeriesContext,
} from './icalendar-busy-expand'
import { beginParse, stepParse, type ParseState } from './icalendar-busy-parse'
import { zoneReading } from './icalendar-zones'

/** Content lines, components or candidates done between two yields. */
export const BUSY_CHUNK = 5000

/** What a read spent, by its own counters: date and time values parsed, candidate dates generated. */
export interface BusyReadCounts {
  readonly values: number
  readonly candidates: number
}

export type BusyReadResult =
  | {
      readonly ok: true
      /** Sorted by start, each clipped to the window. */
      readonly intervals: readonly BusyInterval[]
      /** Components or lines left out: a time that cannot be read, a line too long to read. */
      readonly malformed: number
      /** Repeating events read once: a rule not read, or one past its series' bound. */
      readonly unreadRules: number
      readonly counts: BusyReadCounts
    }
  | { readonly ok: false; readonly reason: BusyReadFailure; readonly counts: BusyReadCounts }

/** Expanding the repeating events. */
interface ExpandState {
  readonly stage: 'expand'
  readonly context: SeriesContext
  readonly fixed: readonly BusyInterval[]
  readonly series: readonly BusyEvent[]
  readonly index: number
  readonly intervals: Chunk.Chunk<readonly BusyInterval[]>
  readonly candidates: number
  readonly unreadRules: number
  readonly malformed: number
  readonly values: number
}

export type BusyStageState = ParseState | ExpandState

export type BusyStageStep =
  | { readonly done: true; readonly result: BusyReadResult }
  | { readonly done: false; readonly state: BusyStageState }

const failed = (reason: BusyReadFailure, counts: BusyReadCounts): BusyStageStep => ({
  done: true,
  result: { ok: false, reason, counts },
})

/** Whether an event is a series' own: a rule, and no changed occurrence. */
const isSeries = (event: BusyEvent): boolean =>
  event.rule !== undefined && event.recurrenceId === undefined

/** The stage after the times are read: every single event, period and series, ready to expand. */
const toExpansion = (state: ParseState): BusyStageStep => {
  const { zone } = state.expansion
  const events = Chunk.toReadonlyArray(state.events)
  const zones = events.flatMap((e) =>
    e.start.kind === 'date-time' ? [e.start.timeZone ?? 'UTC'] : []
  )
  const context = {
    clocks: clocksFor([zone, ...zones]),
    zone,
    expansion: state.expansion,
    replaced: replacedOf(events),
  }
  const singles = events
    .filter((event) => !isSeries(event) && event.blocks)
    .map((event) => spanOf(event.start, event.end, context))
  const periods = Chunk.toReadonlyArray(state.periods).map((p) => spanOf(p.start, p.end, context))
  return {
    done: false,
    state: {
      stage: 'expand',
      context,
      fixed: [...singles, ...periods],
      series: events.filter(isSeries),
      index: 0,
      intervals: Chunk.empty(),
      candidates: 0,
      unreadRules: 0,
      malformed: state.malformed,
      values: state.values,
    },
  }
}

/** One step of the parse stage, then the expansion once every component is read. */
const stepParseStage = (state: ParseState): BusyStageStep => {
  const step = stepParse(state)
  if (step.kind === 'failed')
    return failed('too-many-dates', { values: step.values, candidates: 0 })
  return step.kind === 'parsed' ? toExpansion(step.state) : { done: false, state: step.state }
}

/** The read's result once every series is expanded. */
const finish = (state: ExpandState): BusyStageStep => {
  const { window, bounds } = state.context.expansion
  const counts = { values: state.values, candidates: state.candidates }
  // The feed's busy times merged once: the bound counts what is busy, not how it was written.
  const all = mergedIntervals(
    clipped([...state.fixed, ...Chunk.toReadonlyArray(state.intervals).flat()], window)
  )
  if (all.length > bounds.maxIntervals) return failed('too-many-busy-times', counts)
  return {
    done: true,
    result: {
      ok: true,
      intervals: all,
      malformed: state.malformed,
      unreadRules: state.unreadRules,
      counts,
    },
  }
}

/** One series expanded onto the state; a series past the feed's budget fails the read. */
const expandOne = (state: ExpandState, event: BusyEvent) => {
  const { bounds } = state.context.expansion
  const read = seriesIntervals(event, state.context, bounds.maxRuleSteps - state.candidates)
  const next: ExpandState = {
    ...state,
    index: state.index + 1,
    intervals: Chunk.append(state.intervals, read.intervals),
    candidates: state.candidates + read.steps,
    unreadRules: state.unreadRules + (read.unread ? 1 : 0),
  }
  // A series read once still costs a step of its own, so a feed of them yields too.
  return { next, cost: Math.max(1, read.steps), failed: read.failed }
}

/** Expand series until about `BUSY_CHUNK` candidates are generated, or every one is. */
const stepExpand = (state: ExpandState): BusyStageStep => {
  if (state.index >= state.series.length) return finish(state)
  const walk = state.series.slice(state.index, state.index + BUSY_CHUNK).reduce(
    (acc, event) => {
      if (acc.failed || acc.spent >= BUSY_CHUNK) return acc
      const read = expandOne(acc.state, event)
      return { state: read.next, spent: acc.spent + read.cost, failed: read.failed }
    },
    { state, spent: 0, failed: false }
  )
  if (walk.failed) {
    const counts = { values: walk.state.values, candidates: walk.state.candidates }
    return failed('too-many-busy-times', counts)
  }
  return { done: false, state: walk.state }
}

/** The first stage after the walk, over the components it kept. */
export const beginStages = (
  components: readonly BusyComponent[],
  expansion: BusyExpansion,
  skipped: number
): BusyStageStep => ({
  done: false,
  state: beginParse(components, expansion, { skipped, zones: zoneReading() }),
})

/** One more step of the stages. */
export const continueStages = (state: BusyStageState): BusyStageStep =>
  state.stage === 'parse' ? stepParseStage(state) : stepExpand(state)
