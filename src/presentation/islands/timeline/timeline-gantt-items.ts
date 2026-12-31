/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the Gantt's extras read off each record as the island places it: a
 * milestone's placement (`milestones`), and the number and capacity a summary
 * reads (`summary.field`, `summary.capacityField`). In the extras' chunk with
 * the rest of them (`timeline-gantt.ts`).
 */

import { zonedDayOf } from './timeline-zone'
import type { GanttItemExtras, GanttItemPart } from './timeline-compute'

/**
 * A record's number for a summary: a number, or text spelling one. Anything
 * else (a lookup's list, a formula's text) counts as empty.
 */
function readNumber(
  record: Record<string, unknown>,
  field: string | undefined
): number | undefined {
  if (!field) return undefined
  const value = record[field]
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}

/**
 * With `milestones`, a record that starts and ends on one calendar day of the
 * timeline's zone, or has an end and no start, sits as a milestone on its end
 * date. Otherwise the island places it as a span or a point.
 */
const milestoneOf = (
  dayOf: ((ms: number) => number) | undefined,
  start: number | undefined,
  end: number | undefined
): Pick<GanttItemPart, 'placement'> =>
  dayOf !== undefined && end !== undefined && (start === undefined || dayOf(start) === dayOf(end))
    ? { placement: { start: end, end, kind: 'milestone' } }
    : {}

/** The extras' reading of each record: its milestone placement and the numbers it holds. */
export const ganttItemPart: GanttItemExtras = (config) => {
  // One calendar reader for every record, read in the timeline's one zone.
  const dayOf = config.milestones === true ? zonedDayOf(config.timeZone) : undefined
  return (record, start, end) => {
    const measure = readNumber(record, config.summaryField)
    const capacity = readNumber(record, config.capacityField)
    return {
      ...milestoneOf(dayOf, start, end),
      ...(measure === undefined ? {} : { measure }),
      ...(capacity === undefined ? {} : { capacity }),
    }
  }
}
