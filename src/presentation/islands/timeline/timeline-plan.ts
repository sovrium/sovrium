/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the Gantt draws, worked out once per render before anything is drawn:
 * the axis bounds, the lanes, the connectors, the critical path and the
 * summary window (each value's colour stays with the view, beside its
 * palette). Its own module so the view is left with the drawing alone.
 *
 * The critical path, the summary and the milestone mark are the Gantt's
 * EXTRAS: they reach the view as {@link GanttExtras}, loaded in their own chunk
 * (`timeline-gantt.tsx`) only by a timeline that declares one of them, so a
 * plain timeline downloads none of their code. This module names their types
 * alone.
 */

import {
  DEFAULT_TIMELINE_ZOOM,
  buildDependencyLinks,
  buildTimelineLanes,
  computeTimelineBounds,
  type GanttItemExtras,
  type TimelineBounds,
  type TimelineItem,
  type TimelineLane,
  type TimelineLink,
  type TimelineZoom,
} from './timeline-compute'
import type { CriticalPath, computeCriticalPath } from './timeline-critical-path'
import type { TimelineMilestone, TimelineSummaryRow } from './timeline-gantt-parts'
import type { SummaryFunction, SummaryWindow, summaryWindow } from './timeline-summary-compute'

/**
 * What a Gantt timeline reads out for a screen reader, in the page language:
 * `summaryOf` names a swimlane's summary, `{lane}` its title.
 */
export interface GanttWords {
  readonly milestone: string
  readonly criticalPath: string
  readonly summary: string
  readonly summaryOf: string
}

/** The Gantt's extras, from their own chunk: the record reader, the planners, the marks and their words. */
export interface GanttExtras {
  readonly itemPart: GanttItemExtras
  readonly computeCriticalPath: typeof computeCriticalPath
  readonly summaryWindow: typeof summaryWindow
  readonly Milestone: typeof TimelineMilestone
  readonly SummaryRow: typeof TimelineSummaryRow
  readonly words: GanttWords
}

/** The view's inputs: the records placed, and how the timeline draws them. */
export interface TimelineViewProps {
  readonly items: readonly TimelineItem[]
  readonly groupBy: string | undefined
  /** The lanes the server counted over every record, each to its title: drawn even when no item drawn falls in one. */
  readonly laneKeys?: ReadonlyMap<string, string | undefined> | undefined
  /** `optionValue → #RRGGBB` declared on the `colorField`; absent when it declares none. */
  readonly colorFieldColors?: Readonly<Record<string, string>>
  /** How finely the time axis is ruled. Absent takes the schema's default. */
  readonly zoom?: TimelineZoom
  /** The one zone the axis and the summary read calendar days in; absent is the reader's own. */
  readonly timeZone?: string
  /** Draw the rule at the current date. Defaults ON, matching the schema. */
  readonly showToday?: boolean
  /** Draw the connectors declared through `dependencyField`. Defaults OFF. */
  readonly showDependencies?: boolean
  /** Mark the critical path over the records and connectors drawn. */
  readonly criticalPath?: boolean
  /** The summary row's function, when the timeline declares one its reader may see. */
  readonly summaryFunction?: SummaryFunction
  /**
   * The extras, present when the timeline declares a milestone, a critical
   * path or a summary. Without them none of the three is drawn.
   */
  readonly gantt?: GanttExtras
}

/** A summary to draw: its function and the periods of its window. */
export interface DrawnSummary {
  readonly fn: SummaryFunction
  readonly window: SummaryWindow
}

/** Everything the view draws. */
export interface TimelinePlan {
  readonly bounds: TimelineBounds
  readonly lanes: readonly TimelineLane[]
  readonly showLaneHeaders: boolean
  readonly dependencyLinks: ReadonlyMap<string, readonly TimelineLink[]>
  readonly critical: CriticalPath | undefined
  readonly summary: DrawnSummary | undefined
}

/** Nothing to look up when the view draws no connectors at all. */
const NO_DEPENDENCY_LINKS: ReadonlyMap<string, readonly TimelineLink[]> = new Map()

/**
 * The summary the view draws, or `undefined`: none declared, nothing to
 * summarise, a window wider than 366 periods, or a utilization with no lanes.
 */
function drawnSummary(
  props: TimelineViewProps,
  gantt: GanttExtras,
  grouped: boolean
): DrawnSummary | undefined {
  const fn = props.summaryFunction
  if (fn === undefined || (fn === 'utilization' && !grouped)) return undefined
  const zoom = props.zoom ?? DEFAULT_TIMELINE_ZOOM
  const window = gantt.summaryWindow(props.items, zoom, props.timeZone)
  return window === undefined ? undefined : { fn, window }
}

/**
 * Plan the drawing. The connectors are only those between two drawn records,
 * and the critical path and the summary are computed over the drawn records
 * and those connectors alone: the records the reader was given.
 */
export function planTimeline(props: TimelineViewProps): TimelinePlan {
  const { items, groupBy, gantt } = props
  const bounds = computeTimelineBounds(items)
  const showLaneHeaders = Boolean(groupBy)
  const dependencyLinks =
    props.showDependencies === true ? buildDependencyLinks(items, bounds) : NO_DEPENDENCY_LINKS
  return {
    bounds,
    lanes: buildTimelineLanes(items, groupBy, props.laneKeys),
    showLaneHeaders,
    dependencyLinks,
    critical:
      gantt && props.criticalPath === true
        ? gantt.computeCriticalPath(items, [...dependencyLinks.values()].flat())
        : undefined,
    summary: gantt && drawnSummary(props, gantt, showLaneHeaders),
  }
}
