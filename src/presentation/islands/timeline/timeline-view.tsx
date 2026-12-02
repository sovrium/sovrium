/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveRecordColor } from '@/domain/kernel/color/record-color'
import {
  TIMELINE_BAR_CLASSES,
  TIMELINE_BAR_CRITICAL_CLASSES,
  TIMELINE_BAR_LABEL_CLASSES,
  TIMELINE_LANE_TITLE_CLASSES,
  TIMELINE_POINT_CLASSES,
  TIMELINE_POINT_LABEL_CLASSES,
  TIMELINE_POINT_MARKER_CLASSES,
  TIMELINE_ROW_CLASSES,
} from '@/presentation/design/timeline-anatomy-classes'
import { TimeAxis } from './timeline-axis'
import {
  toPercent,
  type TimelineBounds,
  type TimelineItem,
  type TimelineLane,
  type TimelineLink,
} from './timeline-compute'
import { TimelineDependencyLinks, TimelineTodayMarker } from './timeline-overlays'
import {
  planTimeline,
  type DrawnSummary,
  type GanttExtras,
  type TimelineViewProps,
} from './timeline-plan'
import { TimelineResizeHandles } from './timeline-resize'
import { useTodayAxisClearance } from './use-today-axis-clearance'
import type { CriticalPath } from './timeline-critical-path'
import type { OptionChipColors } from '@/domain/kernel/color/option-chip-color'
import type { ReactElement } from 'react'

/**
 * Fallback palette for a `colorField` whose options declare no colour of their
 * own — the platform chart series, so a timeline and a chart of the same data
 * categorise it in the same hues instead of two unrelated sets.
 *
 * These are LITERAL hexes rather than `var(--chart-N)`, and that is forced
 * rather than chosen: every entry is fed to `deriveOptionChipColors`, which
 * computes a WCAG-AA foreground and a border by parsing the value as
 * `#RRGGBB`. It returns `undefined` for anything it cannot parse, so a `var()`
 * here would not fall back to the token — it would silently drop the colour
 * from every bar. Keep these in step with `--chart-1..5`.
 */
const COLOR_PALETTE = ['#d4d4d4', '#737373', '#525252', '#404040', '#262626'] as const

/**
 * Resolve each distinct `colorField` value to its painted fill/foreground/border.
 *
 * Previously this assigned palette entries by FIRST-APPEARANCE ORDER over the
 * items actually rendered, which made a bar's colour a function of the record
 * SET: deleting an unrelated row shifted every value after it by one hue. Each
 * value is now resolved independently — the author's declared option colour
 * when there is one, otherwise a hash of the value — so nothing on screen can
 * move a colour that is not its own.
 */
function buildColorMap(
  items: readonly TimelineItem[],
  optionColors: Readonly<Record<string, string>> | undefined
): ReadonlyMap<string, OptionChipColors> {
  const distinct = new Set(
    items.flatMap((item) => (item.colorValue === undefined ? [] : [item.colorValue]))
  )
  return new Map(
    Array.from(distinct).flatMap((value) => {
      const colors = resolveRecordColor(value, optionColors, COLOR_PALETTE)
      return colors ? [[value, colors] as const] : []
    })
  )
}

/** Renders a single horizontal bar positioned on the time axis. */
function TimelineBar({
  item,
  bounds,
  colors,
  critical,
}: {
  readonly item: TimelineItem
  readonly bounds: TimelineBounds
  readonly colors: OptionChipColors | undefined
  /** On the critical path: an outline, and these words for a screen reader. */
  readonly critical: string | undefined
}): ReactElement {
  const left = toPercent(item.start, bounds)
  const right = toPercent(item.end ?? item.start, bounds)
  const width = Math.max(right - left, 2)

  return (
    <div
      data-slot="timeline-bar"
      data-testid="timeline-bar"
      data-timeline-item={item.id}
      {...(critical === undefined ? {} : { 'data-timeline-critical': 'true' })}
      {...(item.colorValue !== undefined ? { 'data-color-status': item.colorValue } : {})}
      className={
        critical === undefined
          ? TIMELINE_BAR_CLASSES
          : `${TIMELINE_BAR_CLASSES} ${TIMELINE_BAR_CRITICAL_CLASSES}`
      }
      // A coloured bar overrides the primary fill and its foreground inline, with
      // the label colour derived to read against the record colour.
      // eslint-disable-next-line react-perf/jsx-no-new-object-as-prop -- per-bar time-axis position + color are genuinely dynamic; React Compiler not yet enabled in Bun
      style={{
        left: `${String(left)}%`,
        width: `${String(width)}%`,
        ...(colors ? { backgroundColor: colors.fill, color: colors.foreground } : {}),
      }}
      title={item.label}
    >
      <span className={TIMELINE_BAR_LABEL_CLASSES}>{item.label}</span>
      {critical === undefined ? undefined : <span className="sr-only">{` ${critical}`}</span>}
      <TimelineResizeHandles
        item={item}
        bounds={bounds}
      />
    </div>
  )
}

/** Renders a single point/diamond marker positioned on the time axis. */
function TimelinePoint({
  item,
  bounds,
  colors,
  critical,
}: {
  readonly item: TimelineItem
  readonly bounds: TimelineBounds
  readonly colors: OptionChipColors | undefined
  readonly critical: string | undefined
}): ReactElement {
  const left = toPercent(item.start, bounds)

  return (
    <div
      data-testid="timeline-point"
      data-timeline-item={item.id}
      {...(critical === undefined ? {} : { 'data-timeline-critical': 'true' })}
      {...(item.colorValue !== undefined ? { 'data-color-status': item.colorValue } : {})}
      className={TIMELINE_POINT_CLASSES}
      // eslint-disable-next-line react-perf/jsx-no-new-object-as-prop -- per-point time-axis position is genuinely dynamic; React Compiler not yet enabled in Bun
      style={{ left: `${String(left)}%` }}
      title={item.label}
    >
      <span
        className={TIMELINE_POINT_MARKER_CLASSES}
        // eslint-disable-next-line react-perf/jsx-no-new-object-as-prop -- per-point diamond colour is genuinely dynamic; React Compiler not yet enabled in Bun
        style={colors ? { backgroundColor: colors.fill } : undefined}
        aria-hidden="true"
      />
      <span className={TIMELINE_POINT_LABEL_CLASSES}>
        {item.label}
        {critical === undefined ? undefined : <span className="sr-only">{` ${critical}`}</span>}
      </span>
    </div>
  )
}

/**
 * One record's mark in its row: a milestone, a point or a bar. A milestone is
 * placed only by a timeline declaring `milestones`, which loads the extras.
 */
function TimelineRecordMark({
  gantt,
  onPath,
  ...props
}: {
  readonly item: TimelineItem
  readonly bounds: TimelineBounds
  readonly colors: OptionChipColors | undefined
  readonly onPath: boolean
  readonly gantt: GanttExtras | undefined
}): ReactElement {
  const critical = onPath ? gantt?.words.criticalPath : undefined
  if (props.item.kind === 'milestone' && gantt) {
    return (
      <gantt.Milestone
        {...props}
        left={toPercent(props.item.start, props.bounds)}
        labelClassName={TIMELINE_POINT_LABEL_CLASSES}
        critical={onPath}
        words={gantt.words}
      />
    )
  }
  return props.item.kind === 'bar' ? (
    <TimelineBar
      {...props}
      critical={critical}
    />
  ) : (
    <TimelinePoint
      {...props}
      critical={critical}
    />
  )
}

/**
 * Renders the ordered rows (bars + points) for one swimlane.
 *
 * The row element is owned HERE rather than by the bar and the marker, because
 * a row now holds two kinds of thing: the record itself, and any dependency
 * connectors that END at it. The row is the positioning context both are
 * placed into, so exactly one of them cannot also be the thing that creates it.
 */
function TimelineRows({
  items,
  bounds,
  colorMap,
  dependencyLinks,
  critical,
  gantt,
}: {
  readonly items: readonly TimelineItem[]
  readonly bounds: TimelineBounds
  readonly colorMap: ReadonlyMap<string, OptionChipColors>
  /** Connectors to draw, keyed by the id of the record they point AT. */
  readonly dependencyLinks: ReadonlyMap<string, readonly TimelineLink[]>
  readonly critical: CriticalPath | undefined
  readonly gantt: GanttExtras | undefined
}): ReactElement {
  // No `space-y-*`: the rows are contiguous and separated by the hairline each
  // one draws under itself (`TIMELINE_ROW_CLASSES`). Air between floating
  // bars is what stopped the view scanning horizontally as a Gantt.
  return (
    <div>
      {items.map((item) => {
        const colors = item.colorValue !== undefined ? colorMap.get(item.colorValue) : undefined
        const links = dependencyLinks.get(item.id)
        return (
          <div
            key={item.id}
            data-slot="timeline-row"
            className={TIMELINE_ROW_CLASSES}
          >
            {links ? (
              <TimelineDependencyLinks
                links={links}
                critical={critical?.links}
              />
            ) : undefined}
            <TimelineRecordMark
              item={item}
              bounds={bounds}
              colors={colors}
              onPath={critical?.items.has(item.id) === true}
              gantt={gantt}
            />
          </div>
        )
      })}
    </div>
  )
}

/**
 * The stack of swimlanes, each optionally under its own title band.
 *
 * Its own component so `TimelineView` stays readable as what it is: a frame
 * holding three things — the lanes, the axis, and the today rule laid over both.
 */
function TimelineLanes({
  lanes,
  bounds,
  colorMap,
  dependencyLinks,
  showLaneHeaders,
  critical,
  summary,
  gantt,
}: {
  readonly lanes: readonly TimelineLane[]
  readonly bounds: TimelineBounds
  readonly colorMap: ReadonlyMap<string, OptionChipColors>
  readonly dependencyLinks: ReadonlyMap<string, readonly TimelineLink[]>
  readonly showLaneHeaders: boolean
  readonly critical: CriticalPath | undefined
  readonly summary: DrawnSummary | undefined
  readonly gantt: GanttExtras | undefined
}): ReactElement {
  return (
    <div className="space-y-3">
      {lanes.map((lane) => {
        const rows = (
          <TimelineRows
            items={lane.items}
            bounds={bounds}
            colorMap={colorMap}
            dependencyLinks={dependencyLinks}
            critical={critical}
            gantt={gantt}
          />
        )
        return showLaneHeaders ? (
          <div
            key={`lane-${lane.key}`}
            data-testid="timeline-swimlane"
            data-timeline-lane={lane.key}
          >
            <div className={TIMELINE_LANE_TITLE_CLASSES}>{lane.label}</div>
            {rows}
            {summary && gantt ? (
              <gantt.SummaryRow
                scope="lane"
                items={lane.items}
                window={summary.window}
                fn={summary.fn}
                bounds={bounds}
                label={gantt.words.summaryOf.replace('{lane}', lane.label)}
              />
            ) : undefined}
          </div>
        ) : (
          <div key={`lane-${lane.key}`}>{rows}</div>
        )
      })}
    </div>
  )
}

/**
 * Renders the populated data-timeline: a time axis plus one or more
 * swimlanes of horizontal bars / point markers.
 */
export function TimelineView(props: TimelineViewProps): ReactElement {
  const { items, zoom, showToday = true, gantt } = props
  const { bounds, lanes, showLaneHeaders, dependencyLinks, critical, summary } = planTimeline(props)
  const colorMap = buildColorMap(items, props.colorFieldColors)

  const plot = useTodayAxisClearance()

  return (
    <div>
      {/* The positioning context for the today rule. It spans the rows AND the
       * axis, so the marker runs the full height of the plot and meets the
       * ruler it is a position on — which is why the wrapper is here rather
       * than around the rows alone. */}
      <div
        ref={plot}
        className="relative"
      >
        <TimelineLanes
          lanes={lanes}
          bounds={bounds}
          colorMap={colorMap}
          dependencyLinks={dependencyLinks}
          showLaneHeaders={showLaneHeaders}
          critical={critical}
          summary={showLaneHeaders ? summary : undefined}
          gantt={gantt}
        />
        {summary && gantt && summary.fn !== 'utilization' ? (
          <gantt.SummaryRow
            scope="timeline"
            items={items}
            window={summary.window}
            fn={summary.fn}
            bounds={bounds}
            label={gantt.words.summary}
          />
        ) : undefined}
        <TimeAxis
          bounds={bounds}
          zoom={zoom}
          timeZone={props.timeZone}
        />
        {showToday ? (
          <TimelineTodayMarker
            bounds={bounds}
            now={Date.now()}
          />
        ) : undefined}
      </div>
    </div>
  )
}
