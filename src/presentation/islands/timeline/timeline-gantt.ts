/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Gantt timeline's extras: the critical path, the summary rows and the
 * milestone mark. Their own chunk, loaded by the island only for a timeline
 * that declares one of them (`use-timeline-gantt.ts`), so a plain timeline
 * carries none of their code.
 *
 * Their words come from the page language's catalogue entries the server
 * passed the island (`timeline.*`), English where the page passed none.
 */

import { computeCriticalPath } from './timeline-critical-path'
import { ganttItemPart } from './timeline-gantt-items'
import { TimelineMilestone, TimelineSummaryRow } from './timeline-gantt-parts'
import { summaryWindow } from './timeline-summary-compute'
import type { ViewStrings } from '../parts/view-states'
import type { GanttExtras } from './timeline-plan'

/** The extras, their words in the page language, English where the server passed none. */
export const ganttExtras = (strings: ViewStrings): GanttExtras => ({
  itemPart: ganttItemPart,
  computeCriticalPath,
  summaryWindow,
  Milestone: TimelineMilestone,
  SummaryRow: TimelineSummaryRow,
  words: {
    milestone: strings?.['timeline.milestone'] ?? 'Milestone:',
    criticalPath: strings?.['timeline.criticalPath'] ?? '(critical path)',
    summary: strings?.['timeline.summary'] ?? 'Summary',
    summaryOf: strings?.['timeline.summaryOf'] ?? 'Summary, {lane}',
  },
})
