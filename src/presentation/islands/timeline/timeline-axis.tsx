/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { usableLocale } from '@/domain/kernel/format/usable-locale'
import { TIMELINE_AXIS_CLASSES } from '@/presentation/design/timeline-anatomy-classes'
import { resolvePageLocale } from '../runtime/page-locale'
import {
  DEFAULT_TIMELINE_ZOOM,
  computeTimelineTicks,
  type TimelineBounds,
  type TimelineZoom,
} from './timeline-compute'
import type { ReactElement } from 'react'

// Spelled locally, not imported from `kernel/time/durations`: this module ships in
// the island bundle, where a shared constants module becomes a chunk of its own
// and adds a request and graph bytes to every island that mounts it.
const ONE_DAY_MS = 86_400_000
const ONE_YEAR_MS = 365 * ONE_DAY_MS

/**
 * Formats an axis tick at the precision its own STEP earns.
 *
 * The label follows the gap between ticks rather than the zoom that produced
 * it, because those two come apart: a fine zoom over a three-year span still
 * steps in months, and printing a clock time on it would claim a precision the
 * axis does not have. Ticks closer together than a day are timed, ticks inside
 * a year are dated, and anything coarser carries the year — otherwise a
 * multi-year axis reads as the same few months repeating.
 */
function formatAxisTick(ms: number, stepMs: number, timeZone: string | undefined): string {
  const date = new Date(ms)
  // The page's language, like every other date the page prints, in the timeline's one zone.
  const locale = usableLocale(resolvePageLocale())
  if (stepMs < ONE_DAY_MS) {
    return date.toLocaleTimeString(locale, { hour: 'numeric', timeZone })
  }
  if (stepMs < ONE_YEAR_MS) {
    return date.toLocaleDateString(locale, { month: 'short', day: 'numeric', timeZone })
  }
  return date.toLocaleDateString(locale, { month: 'short', year: 'numeric', timeZone })
}

/**
 * The ruler under the plot, divided at the resolution the declared zoom asks
 * for.
 *
 * Each tick carries `data-timeline-tick` holding its own instant. The axis is
 * the part of the view whose shape IS the zoom, so that attribute is what
 * makes a declared zoom observable rather than merely accepted.
 */
export function TimeAxis({
  bounds,
  zoom,
  timeZone,
}: {
  readonly bounds: TimelineBounds
  readonly zoom: TimelineZoom | undefined
  /** The zone the ticks are labelled in, the one the summary cuts periods in; absent is the reader's. */
  readonly timeZone?: string | undefined
}): ReactElement {
  const ticks = computeTimelineTicks(bounds, zoom ?? DEFAULT_TIMELINE_ZOOM)
  const step = ticks.length > 1 ? (bounds.max - bounds.min) / (ticks.length - 1) : 0

  return (
    <div
      data-slot="timeline-axis"
      data-testid="time-axis"
      data-timeline-zoom={zoom ?? DEFAULT_TIMELINE_ZOOM}
      className={TIMELINE_AXIS_CLASSES}
    >
      {ticks.map((tick) => (
        <span
          key={tick}
          data-timeline-tick={String(tick)}
        >
          {formatAxisTick(tick, step, timeZone)}
        </span>
      ))}
    </div>
  )
}
