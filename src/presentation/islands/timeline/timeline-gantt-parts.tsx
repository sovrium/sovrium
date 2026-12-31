/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Gantt's two drawings beside its bars: a milestone, and a summary row.
 *
 * Both are placed on the same 0–100 axis percentage as the bars, so a diamond
 * and a period cell can never measure a different scale from the records they
 * sit among.
 */

import {
  periodBand,
  summaryRow,
  type SummaryFunction,
  type SummaryWindow,
} from './timeline-summary-compute'
import type { TimelineBounds, TimelineItem } from './timeline-compute'
import type { ReactElement } from 'react'

// The extras' anatomy (`design/timeline-anatomy-classes.ts` holds the rest): here,
// in the extras' own chunk, so a plain timeline downloads none of these classes. The
// chunk imports no value the island also imports (the view hands a milestone its
// place and its label's classes), so loading it adds one request, not a shared chunk.

/** A milestone: a diamond on its end date, with its label beside it. */
const TIMELINE_MILESTONE_CLASSES = 'absolute inset-y-0 flex -translate-x-1.5 items-center gap-2'

/** The milestone's diamond: primary, or destructive on the critical path. */
const TIMELINE_MILESTONE_MARKER_CLASSES =
  'inline-block size-3 shrink-0 rotate-45 rounded-[2px] bg-primary data-[critical=true]:bg-destructive'

/** A summary row: one muted, tabular cell per period, under its lane or under every lane. */
const TIMELINE_SUMMARY_CLASSES =
  'relative h-7 border-t border-border bg-muted/40 text-xs text-muted-foreground tabular-nums'

/** A summary cell on its period; a utilization over capacity is destructive, a high one emphasised. */
const TIMELINE_SUMMARY_CELL_CLASSES =
  'absolute inset-y-0 flex items-center justify-center overflow-hidden border-l border-border px-1 first:border-l-0 data-[utilization=high]:font-medium data-[utilization=high]:text-foreground data-[utilization=over]:font-semibold data-[utilization=over]:text-destructive data-[utilization=unavailable]:bg-muted'

/**
 * A milestone: a diamond on its end date, named by its label. Its name is the
 * visible label, preceded for a screen reader by what it is, and — on the
 * critical path — followed by that too, so neither is told by colour alone.
 */
export function TimelineMilestone({
  item,
  left,
  labelClassName,
  critical,
  words,
}: {
  readonly item: TimelineItem
  /** Its end date's place on the axis, in percent. */
  readonly left: number
  /** A point's label classes (`TIMELINE_POINT_LABEL_CLASSES`), so the two read alike. */
  readonly labelClassName: string
  readonly critical: boolean
  /** What it is and what the critical path is called, in the page language. */
  readonly words: { readonly milestone: string; readonly criticalPath: string }
}): ReactElement {
  return (
    <div
      data-slot="timeline-milestone"
      data-testid="timeline-milestone"
      data-timeline-item={item.id}
      data-timeline-milestone="true"
      {...(critical ? { 'data-timeline-critical': 'true' } : {})}
      {...(item.colorValue !== undefined ? { 'data-color-status': item.colorValue } : {})}
      className={TIMELINE_MILESTONE_CLASSES}
      // eslint-disable-next-line react-perf/jsx-no-new-object-as-prop -- the milestone's axis position is genuinely dynamic; React Compiler not yet enabled in Bun (see docs/infrastructure/ui/react.md)
      style={{ left: `${String(left)}%` }}
      title={item.label}
    >
      <span
        className={TIMELINE_MILESTONE_MARKER_CLASSES}
        data-critical={critical ? 'true' : undefined}
        aria-hidden="true"
      />
      <span className={labelClassName}>
        <span className="sr-only">{`${words.milestone} `}</span>
        {item.label}
        {critical ? <span className="sr-only">{` ${words.criticalPath}`}</span> : undefined}
      </span>
    </div>
  )
}

/**
 * One summary row: a cell per period of the window, `data-period` its first
 * day. A labelled group a screen reader reaches in reading order; it takes no
 * keyboard stop, so the tab order of the timeline is unchanged.
 */
export function TimelineSummaryRow({
  scope,
  items,
  window,
  fn,
  bounds,
  label,
}: {
  readonly scope: 'lane' | 'timeline'
  readonly items: readonly TimelineItem[]
  readonly window: SummaryWindow
  readonly fn: SummaryFunction
  readonly bounds: TimelineBounds
  readonly label: string
}): ReactElement {
  return (
    <div
      data-slot="timeline-summary"
      data-timeline-summary={scope}
      role="group"
      aria-label={label}
      className={TIMELINE_SUMMARY_CLASSES}
    >
      {summaryRow(items, window, fn).map((cell) => {
        const band = periodBand(cell.period, bounds)
        return (
          <div
            key={cell.period.key}
            data-timeline-summary-cell=""
            data-period={cell.period.key}
            {...(cell.level === undefined ? {} : { 'data-utilization': cell.level })}
            title={cell.period.key}
            className={TIMELINE_SUMMARY_CELL_CLASSES}
            // eslint-disable-next-line react-perf/jsx-no-new-object-as-prop -- each period's place on the axis is genuinely dynamic; React Compiler not yet enabled in Bun (see docs/infrastructure/ui/react.md)
            style={{ left: `${String(band.left)}%`, width: `${String(band.width)}%` }}
          >
            {cell.text}
          </div>
        )
      })}
    </div>
  )
}
