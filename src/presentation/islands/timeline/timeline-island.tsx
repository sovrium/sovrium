/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { ReadingCue } from '../parts/reading-cue'
import { ViewEmpty, ViewError, ViewMissing, type ViewStrings } from '../parts/view-states'
import { hasDataBinding } from '../runtime/data-binding'
import { BoundLine } from './timeline-bound-line'
import { buildTimelineItems, type TimelineConfig } from './timeline-compute'
import { TimelineLoading } from './timeline-skeleton'
import { TimelineView } from './timeline-view'
import { countedLanesOf } from './timeline-window'
import { useTimelineGantt } from './use-timeline-gantt'
import { TimelineResizeContext, useTimelineData } from './use-timeline-resize'
import type { TimelineSummary } from '@/domain/models/app/pages/components/component-types/display/timeline/schema'
import type { DataFilter, DataSort } from '@/domain/models/app/pages/components/data-source'
import type { SystemSource } from '@/domain/models/app/pages/components/system-source'
import type { ReactElement } from 'react'

interface TimelineIslandProps {
  /** The timeline's own words in the page language, where they differ from English. */
  readonly uiStrings?: ViewStrings
  readonly dataSource?: {
    /** DB-table binding — ABSENT for a system-source binding. */
    readonly table?: string
    /**
     * System read-endpoint binding (CAP-1). Plots entries from a named read
     * endpoint instead of a declared DB table. Mutually exclusive with `table`.
     * A system source is READ-ONLY — the timeline is a non-interactive
     * visualization (no drag-reschedule / resize), so writes are gated off
     * intrinsically.
     */
    readonly system?: SystemSource
    readonly view?: string
    readonly filter?: readonly DataFilter[]
    readonly sort?: readonly DataSort[]
    /** The channel a control on the page narrows it by: its line then points at that control. */
    readonly bindTo?: string
  }
  readonly startField?: string
  readonly endField?: string
  readonly labelField?: string
  readonly groupBy?: string
  readonly colorField?: string
  /**
   * `optionValue → #RRGGBB` declared on the field `colorField` names, resolved
   * server-side from `app.tables` (an island receives records, never the field
   * schema). Absent when the field declares no option colours — bars then keep
   * the built-in fallback palette.
   */
  readonly colorFieldColors?: Readonly<Record<string, string>>
  readonly defaultZoom?: TimelineConfig['defaultZoom']
  /**
   * Draw a rule at the current date. ABSENT means ON: the schema declares this
   * with a decoding default of `true`, and a timeline's display bindings reach
   * the island through the component's open `props` object rather than through
   * that schema, so the default has to be honoured here — otherwise "declared
   * nothing" and "declared false" would render identically.
   */
  readonly showToday?: boolean
  /** Draw connectors between a record and the records it follows. Default off. */
  readonly showDependencies?: boolean
  /**
   * Field holding the predecessor ids — the author's, or the table's date
   * dependencies' predecessors link named by the server. Without it there is
   * nothing to connect.
   */
  readonly dependencyField?: string
  /** Draw a one-day or end-only record as a milestone on its end date. */
  readonly milestones?: boolean
  /** Mark the critical path over the records and connectors drawn. */
  readonly criticalPath?: boolean
  /**
   * The summary row, already withheld by the server when its field or its
   * capacity is one this reader may not read.
   */
  readonly summary?: TimelineSummary
  readonly emptyMessage?: string
  /**
   * The date fields this reader may move by dragging a bar's ends, named by the
   * server from the table's update grant and each field's write rule. Absent
   * or empty draws no handle; a system-source timeline is never given any.
   */
  readonly resizeFields?: readonly string[]
  /**
   * The one zone the timeline reads calendar days in, named by the server: UTC
   * for a `date` start field, the zone a `datetime` start field declares when
   * it is one the server knows. Absent is the reader's own zone.
   */
  readonly timeZone?: string
}

const OF = 'timeline' as const

/** The timeline's English for the shared view states. */
const WORDS = {
  'timeline.loadFailed': 'Failed to load timeline records: {error}',
  'timeline.missingTable': 'data-timeline is missing a dataSource.table binding.',
  'timeline.missingStartField': 'data-timeline is missing a required {setting} binding.',
  'timeline.empty': 'No records on the timeline yet.',
  'timeline.emptyHint': 'Records with a value in the configured date field will appear here.',
} as const

/** The `data-timeline-state` each shared state carries: the host names the timeline once. */
const STATE = {
  error: { 'data-timeline-state': 'error' },
  'timeline.missingTable': { 'data-timeline-state': 'missing-table' },
  'timeline.missingStartField': { 'data-timeline-state': 'missing-start-field' },
} as const

/** An empty timeline announces itself, and the host's shell steps out around it. */
const EMPTY = { announce: true, attributes: { 'data-timeline-state': 'empty' } } as const

/** A binding the timeline's config left out. */
const missingOf = (
  sentence: 'timeline.missingTable' | 'timeline.missingStartField',
  strings: ViewStrings
): ReactElement => (
  <ViewMissing
    sentence={sentence}
    setting={sentence === 'timeline.missingStartField' ? 'startField' : undefined}
    words={WORDS}
    strings={strings}
    attributes={STATE[sentence]}
  />
)

/** The record bindings each record is placed by. */
const configOf = (props: TimelineIslandProps, startField: string): TimelineConfig => ({
  startField,
  endField: props.endField,
  labelField: props.labelField,
  groupBy: props.groupBy,
  colorField: props.colorField,
  defaultZoom: props.defaultZoom,
  dependencyField: props.dependencyField,
  milestones: props.milestones,
  summaryField: props.summary?.field,
  capacityField: props.summary?.capacityField,
  timeZone: props.timeZone,
})

/**
 * How the view draws them. Connectors need a field to read; the critical path
 * is marked whenever it is declared beside `showDependencies`, over whatever
 * connectors this reader is drawn — none when the link is hidden from her.
 */
const viewSwitchesOf = (props: TimelineIslandProps) => ({
  groupBy: props.groupBy,
  colorFieldColors: props.colorFieldColors,
  zoom: props.defaultZoom,
  timeZone: props.timeZone,
  showToday: props.showToday !== false,
  showDependencies: props.showDependencies === true && props.dependencyField !== undefined,
  criticalPath: props.criticalPath === true && props.showDependencies === true,
  summaryFunction: props.summary?.function,
})

/**
 * Whether the timeline declares a Gantt extra (milestones, the critical path,
 * a summary), whose code is in its own chunk: only such a timeline loads it.
 */
const asksForGantt = (props: TimelineIslandProps): boolean =>
  props.milestones === true ||
  props.summary !== undefined ||
  (props.criticalPath === true && props.showDependencies === true)

/** The read's failure, else the Gantt chunk's: either is drawn as a failed read. */
const failureOf = (
  isError: boolean,
  error: unknown,
  failure: { readonly error: unknown } | undefined
): { readonly error: unknown } | undefined => (isError ? { error } : failure)

/**
 * data-timeline island — client-side data-bound timeline visualisation.
 *
 * The island contract:
 * - Names the missing binding if NEITHER a `dataSource.table` NOR a
 *   `dataSource.system` read-endpoint binding is configured, or no `startField`.
 * - Returns `TimelineLoading` while the records query is in flight.
 * - Says the read failed on fetch failure, and when a Gantt's chunk fails to load.
 * - Says there is nothing to draw when zero records come back.
 * - Otherwise renders `TimelineView` — horizontal bars on a time axis, point
 *   markers for records lacking an end date, optional swimlanes (`groupBy`)
 *   and per-value bar colors (`colorField`), milestones, connectors, the
 *   critical path and a summary row, all over the records the reader was given.
 *
 * The island host names the timeline (`data-component="data-timeline"`) once,
 * whatever branch is drawn inside it.
 */
export default function TimelineIsland(props: TimelineIslandProps): ReactElement {
  const { dataSource, startField, endField, emptyMessage, resizeFields, uiStrings } = props
  const { records, resize, isLoading, isError, error, isPlaceholderData, data } = useTimelineData(
    dataSource,
    { startField, endField, resizeFields, laneField: props.groupBy }
  )

  const strings = uiStrings
  const wantsGantt = asksForGantt(props)
  const { gantt, failure } = useTimelineGantt(wantsGantt, strings)
  if (!hasDataBinding(dataSource)) return missingOf('timeline.missingTable', strings)
  if (!startField) return missingOf('timeline.missingStartField', strings)
  // A Gantt whose extras did not arrive is a read that failed, never a bare timeline.
  const failed = failureOf(isError, error, failure)
  if (failed !== undefined)
    return <ViewError {...{ ...failed, strings, of: OF, words: WORDS, attributes: STATE.error }} />
  // A Gantt timeline waits for its extras, so it is never first drawn without them.
  if (isLoading || (wantsGantt && !gantt)) return <TimelineLoading strings={strings} />

  const empty = (
    <ViewEmpty {...{ strings, of: OF, words: WORDS, message: emptyMessage, ...EMPTY }} />
  )
  if (records.length === 0) return empty
  const items = buildTimelineItems(records, configOf(props, startField), gantt?.itemPart)
  if (items.length === 0) return empty

  return (
    <TimelineResizeContext.Provider value={resize}>
      <ReadingCue reading={isPlaceholderData} />
      <BoundLine
        shown={records.length}
        read={data}
        source={dataSource}
        strings={strings}
      />
      <TimelineView
        items={items}
        gantt={gantt}
        laneKeys={countedLanesOf(data)}
        {...viewSwitchesOf(props)}
      />
    </TimelineResizeContext.Provider>
  )
}
