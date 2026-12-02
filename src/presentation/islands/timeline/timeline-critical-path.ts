/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { extentOf } from './timeline-zone'
import type { TimelineItem } from './timeline-compute'

/** One drawn connector, predecessor first. */
export interface TimelineEdge {
  readonly fromId: string
  readonly toId: string
}

/** The records and connectors on the critical path, connectors as `from:to`. */
export interface CriticalPath {
  readonly items: ReadonlySet<string>
  readonly links: ReadonlySet<string>
}

/** Where a record ends on the axis: its end, else its start. */
const endOf = (item: TimelineItem): number => item.end ?? item.start

/**
 * The critical path over the records drawn and the connectors drawn between
 * them — nothing else, so a record the reader may not read, which is never
 * drawn, can never take part in it nor shape it.
 *
 * It starts at the record ending last (every record tied for the latest end)
 * and goes back through, at each step, the predecessor ending latest (each one
 * tied), until a record with no drawn predecessor.
 *
 * Linear in the records and connectors: each record is walked from at most
 * once, so a loop of records following each other ends where it began. A
 * connector from a record to itself is ignored.
 */
export function computeCriticalPath(
  items: readonly TimelineItem[],
  edges: readonly TimelineEdge[]
): CriticalPath {
  if (items.length === 0) return { items: new Set(), links: new Set() }
  const byId = new Map(items.map((item) => [item.id, item] as const))
  const predecessors = new Map<string, Set<TimelineItem>>()
  edges.forEach(({ fromId, toId }) => {
    const from = byId.get(fromId)
    if (from === undefined || fromId === toId || !byId.has(toId)) return
    const known = predecessors.get(toId) ?? new Set<TimelineItem>()
    predecessors.set(toId, known.add(from))
  })
  const latest = extentOf(items.map(endOf)).max
  const onPath = new Set<string>()
  const links = new Set<string>()
  /** One step back from each record of `frontier` not yet on the path: the records it reaches. */
  const stepBack = (frontier: readonly TimelineItem[]): readonly TimelineItem[] =>
    frontier.flatMap((item) => {
      if (onPath.has(item.id)) return []
      onPath.add(item.id)
      const preds = [...(predecessors.get(item.id) ?? [])]
      const best = preds.length === 0 ? undefined : extentOf(preds.map(endOf)).max
      const chosen = preds.filter((pred) => endOf(pred) === best)
      chosen.forEach((pred) => links.add(`${pred.id}:${item.id}`))
      return chosen
    })
  // Level by level, until no record has a drawn predecessor left to walk to.
  let frontier: readonly TimelineItem[] = items.filter((item) => endOf(item) === latest)
  while (frontier.length > 0) frontier = stepBack(frontier)
  return { items: onPath, links }
}
