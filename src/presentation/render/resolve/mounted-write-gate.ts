/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isTableOfCustomers } from '@/domain/models/app/auth/console-table-view-service'
import type { App } from '@/domain/models/app'
import type { CallerCapability } from '@/domain/models/app/pages/components/visibility'

/** What the gate reads of a node, and what it takes from one. */
interface MountedNode {
  readonly type?: unknown
  readonly selection?: unknown
  readonly dataSource?: { readonly table?: unknown }
  readonly props?: Record<string, unknown>
}

/**
 * A mounted console grid, read by a caller who may not make the console's
 * operational writes, offers no write at all: no "New record", no Import, no
 * trailing "New row", no inline edit, no Delete on a selection.
 *
 * A mounted page renders SESSION-LESS, so the table's own write gates — which
 * read a session — cannot decide this there, and an absent gate OFFERS create.
 * The mount does know the caller's POWERS (`granted`), and the console's write
 * tier is `edit-operations`. So the two gates are stamped closed here, the way
 * a session would have closed them: ABSENT controls, not disabled ones — a
 * disabled control still tells a read-only operator there is something here
 * they could do. The data stays readable; only the affordances go.
 *
 * A grid over records of the app's customers offers none either, to a caller of
 * any tier: their own people change them. Its rows are not picked, since every
 * action a selection offers is one on records.
 *
 * Not a mount (`granted` absent): the node is returned untouched, and the
 * ordinary session-derived gates decide.
 */
export function gateMountedWrites(
  node: object,
  { granted, app }: { readonly granted?: ReadonlySet<CallerCapability>; readonly app: App }
): object {
  if (granted === undefined) return node
  const component = node as MountedNode
  if (component.type !== 'table') return node
  const ofCustomers = isTableOfCustomers(app.tables, component.dataSource?.table)
  if (granted.has('edit-operations') && !ofCustomers) return node
  const { selection: _picked, ...unpicked } = component
  return {
    ...(ofCustomers ? unpicked : component),
    props: { ...component.props, _canCreate: false, _canUpdate: false, _canDelete: false },
  }
}
