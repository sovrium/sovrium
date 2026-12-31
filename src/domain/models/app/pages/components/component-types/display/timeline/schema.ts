/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Schema } from 'effect'

// ---------------------------------------------------------------------------
// Timeline / Gantt Component Schema
// ---------------------------------------------------------------------------

/**
 * Dependency link between two timeline items.
 *
 * Supports finish-to-start (FS), start-to-start (SS), finish-to-finish (FF),
 * and start-to-finish (SF) relationship types.
 */
export const TimelineDependencySchema = Schema.Struct({
  /** Record ID of the predecessor task */
  from: Schema.String.annotate({ description: 'Record ID of the predecessor task' }),

  /** Record ID of the successor task */
  to: Schema.String.annotate({ description: 'Record ID of the successor task' }),

  /** Dependency type (default: finish-to-start) */
  type: Schema.optional(
    Schema.Literals(['FS', 'SS', 'FF', 'SF']).annotate({
      description:
        'Dependency type: FS (finish-to-start), SS (start-to-start), FF (finish-to-finish), SF (start-to-finish)',
    })
  ),
}).annotate({
  identifier: 'TimelineDependency',
  title: 'Timeline Dependency',
  description: 'Dependency link between two timeline items for drawing arrows',
})

/**
 * Timeline / Gantt component configuration.
 *
 * Displays records as horizontal bars on a time axis. Each record is
 * positioned based on a start date field, with optional end date for
 * duration bars. Records without an end date render as point markers.
 *
 * @example
 * ```yaml
 * components:
 *   - type: data-timeline
 *     dataSource:
 *       table: projects
 *     props:
 *       startField: startDate
 *       endField: endDate
 *       labelField: name
 *       groupBy: team
 *       colorField: status
 *       defaultZoom: month
 *       showToday: true
 * ```
 */
/** The functions a timeline summary computes per period. */
export const TIMELINE_SUMMARY_FUNCTIONS = [
  'count',
  'sum',
  'average',
  'min',
  'max',
  'range',
  'median',
  'utilization',
] as const

/**
 * A timeline's summary bar: one value per period of the zoom (a day, an ISO
 * week, a calendar month, quarter or year), over the records the reader sees
 * whose span overlaps that period. Drawn for the whole timeline and, when the
 * timeline is grouped, for each lane. `utilization` is the share of a lane's
 * capacity its records take, and is drawn per lane only.
 */
export const TimelineSummarySchema = Schema.Struct({
  function: Schema.Literals(TIMELINE_SUMMARY_FUNCTIONS).annotate({
    description:
      'count, sum, average, min, max, range or median of field over the records overlapping each period, or utilization: the share of a lane capacity they take.',
  }),
  field: Schema.optional(
    Schema.String.annotate({
      description:
        'The number field summed, averaged or compared. For utilization, the units a record takes on each day it runs. Needed by every function but count.',
    })
  ),
  capacityField: Schema.optional(
    Schema.String.annotate({
      description:
        'For utilization: the number field holding the units a lane has on each day, often a lookup from the person the lane is grouped by.',
    })
  ),
}).annotate({
  identifier: 'TimelineSummary',
  title: 'Timeline Summary',
  description: 'One value per period of the zoom, for each lane and for the whole timeline',
})

export type TimelineSummary = Schema.Schema.Type<typeof TimelineSummarySchema>

export const DataTimelineSchema = Schema.Struct({
  /** Field name containing the record's start date (required) */
  startField: Schema.String.pipe(
    Schema.annotate({ description: 'Field name for the start date of each timeline bar' }),
    Schema.check(Schema.isMinLength(1))
  ),

  /** Field name containing the record's end date (omit for point markers) */
  endField: Schema.optional(
    Schema.String.annotate({
      description:
        'Field name for the end date; records without end date render as point/diamond markers',
    })
  ),

  /** Field name whose value is shown as the label on each bar/point */
  labelField: Schema.optional(
    Schema.String.annotate({
      description: 'Field name displayed as the label on each timeline bar or point',
    })
  ),

  /** Field name to group records into swimlanes */
  groupBy: Schema.optional(
    Schema.String.annotate({
      description: 'Field name to organise records into horizontal swimlanes',
    })
  ),

  /** Field name whose values determine bar colour (using field colour config) */
  colorField: Schema.optional(
    Schema.String.annotate({
      description: 'Field name whose values map to bar colours via the field colour config',
    })
  ),

  /** Default zoom level when the timeline first renders */
  defaultZoom: Schema.optional(
    Schema.Literals(['day', 'week', 'month', 'quarter', 'year']).annotate({
      description: 'Initial zoom level for the time axis (default: month)',
    })
  ),

  /** Whether to show a "today" marker line on the time axis */
  showToday: Schema.Boolean.annotate({
    defaultNote: 'true',
    description: 'Display a vertical marker line at the current date (default true)',
  }).pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),

  /** Whether users can drag bars to reschedule (requires dataSource write permission) */
  draggable: Schema.Boolean.annotate({
    description: 'Allow drag-to-reschedule on timeline bars (default false)',
  }).pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),

  /** Whether users can resize bars to change duration */
  resizable: Schema.Boolean.annotate({
    description: 'Allow drag-to-resize on timeline bars to change duration (default false)',
  }).pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),

  /** Whether to draw dependency arrows between linked tasks */
  showDependencies: Schema.Boolean.annotate({
    description: 'Render dependency arrows between linked tasks (default false)',
  }).pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),

  /**
   * Draw a record whose start and end fall on the same day, or that has an end
   * and no start, as a milestone: a diamond on its end date.
   */
  milestones: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Draws a record whose start and end fall on the same day, or that has an end and no start, as a milestone: a diamond on its end date instead of a bar.',
      defaultNote: 'false',
    })
  ),

  /** Mark the chain of dependencies that ends at the latest end. Needs showDependencies. */
  criticalPath: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Marks the critical path among the records drawn: from the record ending last, back through each predecessor ending latest, to a record with none. Needs showDependencies.',
      defaultNote: 'false',
    })
  ),

  /** One summary row per lane and one for the whole timeline, a cell per period of the zoom. */
  summary: Schema.optional(TimelineSummarySchema),

  /** Field name containing the dependency references (array of record IDs) */
  dependencyField: Schema.optional(
    Schema.String.annotate({
      description: 'Field name containing an array of predecessor record IDs for dependencies',
    })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'DataTimeline',
    title: 'Data Timeline (Gantt)',
    description:
      'Configuration for a timeline/Gantt component that displays table records as horizontal bars on a time axis',
  })
)

/** @public Public type surface of the timeline schema; awaiting adoption at callsites. */
export type DataTimeline = Schema.Schema.Type<typeof DataTimelineSchema>
/** @public Public type surface of the timeline schema; awaiting adoption at callsites. */
export type TimelineDependency = Schema.Schema.Type<typeof TimelineDependencySchema>
