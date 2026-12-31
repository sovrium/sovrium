/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Probe rows for removals on a component's `dataSource`, and the refresh keys it took. */

import { componentKey, type Json, type Probe, type ProbeEntry, TABLE } from './shapes'

/** A grid reading the accounts endpoint, with `extra` merged into its `system` read. */
const systemGrid = (extra: Json): Json => ({
  type: 'table',
  dataSource: { system: { endpoint: '/api/admin/users', rowsKey: 'users', ...extra } },
})

/** A button adding a deal, its `onSuccess` extended by `extra`. */
const addDeal = (extra: Json): Json => ({
  type: 'button',
  content: 'Add',
  action: {
    type: 'fetch',
    method: 'POST',
    url: '/api/tables/deals/records',
    onSuccess: { type: 'toast', message: 'Added', ...extra },
  },
})

/** A sidebar listing one entry, with `extra` merged into it. */
const sidebar = (extra: Json): Json => ({
  type: 'sidebar',
  groups: [{ label: 'Deals', items: [{ label: 'Deals', href: '/deals' }] }],
  ...extra,
})

export const DATA_SOURCE_PROBES: readonly ProbeEntry[] = [
  [
    '`dataSource.targetId`',
    [
      {
        valid: TABLE,
        refused: { ...TABLE, dataSource: { table: 'deals', targetId: 'deals-grid' } },
      },
    ],
  ],
  // 0.47 → 0.48: the engine chooses where a search list searches, and paces it.
  ['`dataSource.searchEngine`', [searchList({ searchEngine: 'fts' })]],
  ['`dataSource.debounceMs`', [searchList({ debounceMs: 300 })]],
  [
    "`refreshMode` on a data source (a component's, a tab's count, a drawer's)",
    [
      { valid: TABLE, refused: { ...TABLE, dataSource: { table: 'deals', refreshMode: 'none' } } },
      {
        valid: TABLE,
        refused: { ...TABLE, dataSource: { table: 'deals', refreshMode: 'realtime' } },
      },
    ],
  ],
  [
    '`pollIntervalMs` on a data source bound to a table',
    [{ valid: TABLE, refused: { ...TABLE, dataSource: { table: 'deals', pollIntervalMs: 5000 } } }],
  ],
  [
    "`refreshMode` inside a `system` read, a KPI's included",
    [
      {
        valid: systemGrid({ pollIntervalMs: 30_000 }),
        refused: systemGrid({ refreshMode: 'poll' }),
      },
    ],
  ],
  [
    "`refetch` in an `onSuccess` (a button's, an automation action's, an endpoint form's, an upload's)",
    [
      { valid: addDeal({}), refused: addDeal({ refetch: 'deals-grid' }) },
      { valid: addDeal({}), refused: addDeal({ refetch: [] }) },
    ],
  ],
  [
    '`refreshMode` on `comments`',
    [
      componentKey(
        { type: 'comments', table: 'deals', recordId: '1' },
        { refreshMode: 'realtime' }
      ),
    ],
  ],
  [
    '`clientSideNavigation` on `sidebar`',
    [
      { valid: sidebar({}), refused: sidebar({ clientSideNavigation: false }) },
      { valid: sidebar({}), refused: sidebar({ clientSideNavigation: true }) },
    ],
  ],
  [
    '`trackNavigation` on `sidebar`',
    [{ valid: sidebar({}), refused: sidebar({ trackNavigation: true }) }],
  ],
]

/** A search list over `deals`, with `extra` merged into its `dataSource`. */
function searchList(extra: Json): Probe {
  const list = (dataSource: Json): Json => ({
    type: 'list',
    dataSource: { table: 'deals', mode: 'search', searchFields: ['title'], ...dataSource },
  })
  return { valid: list({}), refused: list(extra) }
}
