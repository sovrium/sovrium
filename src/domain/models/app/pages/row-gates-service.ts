/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows of a component that carry a gate of their own without being
 * components: a `command`'s authored groups and items, and a table's action
 * column. Each is REMOVED for a reader its gate refuses, before the island's
 * config is serialised, never hidden in the browser: an island ships its config
 * to every reader, and a row filtered on the client would still name its
 * address there. The predicate is the caller's, so a row and a component can
 * never disagree about a gate, and neither can the page a reader is served and
 * the press she makes on it.
 */

import type { CallerCapability } from '@/domain/models/app/pages/components/visibility'

type Row = Readonly<Record<string, unknown>>

const rowsOf = (value: unknown): readonly Row[] =>
  Array.isArray(value) ? (value as readonly Row[]) : []

/**
 * Keep, in a `command` node's `groups`, only the groups and items `admits`
 * keeps. A group left with no item is removed with it, as typing hides a group
 * left with no match. The SAME node when nothing is dropped.
 */
export function gateCommandRows(node: object, admits: (row: unknown) => boolean): object {
  const { type, groups } = node as { readonly type?: unknown; readonly groups?: unknown }
  if (type !== 'command' || !Array.isArray(groups)) return node
  const gated = rowsOf(groups)
    .filter(admits)
    .map((group) => {
      const items = rowsOf(group['items'])
      const kept = items.filter(admits)
      return kept.length === items.length ? group : { ...group, items: kept }
    })
    .filter((group) => rowsOf(group['items']).length > 0)
  const unchanged =
    gated.length === groups.length && gated.every((group, index) => group === groups[index])
  return unchanged ? node : { ...(node as Row), groups: gated }
}

/**
 * Drop every table COLUMN whose declared capability the reader lacks.
 *
 * A column is not a component — it has no `props`, no `children` and no
 * `visibility` — so an action column carries its capability at its own root.
 * A field column takes none: its confidentiality is the field's permissions,
 * enforced by the records API, and the schema refuses the key there. The SAME
 * node when nothing is dropped.
 */
export function gateCapabilityColumns(
  node: object,
  holds: (capability: CallerCapability) => boolean
): object {
  const { columns } = node as { readonly columns?: unknown }
  if (!Array.isArray(columns) || columns.length === 0) return node
  const kept = columns.filter((column: unknown) => {
    if (typeof column !== 'object' || column === null) return true
    const { capability } = column as { readonly capability?: CallerCapability }
    return capability === undefined || holds(capability)
  })
  return kept.length === columns.length ? node : { ...node, columns: kept }
}
