/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useEffect, useMemo, useState } from 'react'
import type { ViewStrings } from '../parts/view-states'
import type { ganttExtras } from './timeline-gantt'
import type { GanttExtras } from './timeline-plan'

type MakeGantt = typeof ganttExtras

/** Loads the Gantt extras' chunk. */
export type GanttLoader = () => Promise<{ readonly ganttExtras: MakeGantt }>

/** What loading the chunk came to: its factory, or the failed read it is drawn as. */
export type GanttLoadOutcome = MakeGantt | { readonly error: unknown }

const loadGanttChunk: GanttLoader = () => import('./timeline-gantt')

/** One load of the chunk, settled: a chunk that fails to arrive is an outcome, never a throw. */
export const settleGanttLoad = (load: GanttLoader): Promise<GanttLoadOutcome> =>
  load().then(
    (module) => module.ganttExtras,
    (error: unknown) => ({ error })
  )

/** The Gantt's extras once they arrived, or the failure their chunk ended in. */
export interface TimelineGantt {
  readonly gantt?: GanttExtras
  readonly failure?: { readonly error: unknown }
}

/**
 * The Gantt's extras for a timeline that declares one (`wanted`), loading
 * their chunk on mount: no extras while it is on its way, and always none for
 * a timeline that declares none, which never loads it. A chunk that fails to
 * arrive is a `failure` the timeline draws as a failed read; the next mount
 * loads it again.
 */
export function useTimelineGantt(
  wanted: boolean,
  strings: ViewStrings,
  load: GanttLoader = loadGanttChunk
): TimelineGantt {
  const [outcome, setOutcome] = useState<GanttLoadOutcome>()
  useEffect(() => {
    if (wanted && !outcome) void settleGanttLoad(load).then((settled) => setOutcome(() => settled))
  }, [wanted, outcome, load])
  return useMemo(
    () =>
      typeof outcome === 'function'
        ? { gantt: wanted ? outcome(strings) : undefined }
        : { failure: wanted ? outcome : undefined },
    [wanted, outcome, strings]
  )
}
