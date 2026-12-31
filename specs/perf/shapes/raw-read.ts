/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shape `raw-read`: one table read through the records API by a signed-in
 * member, with no page and no island.
 *
 * What it isolates is the cost of a plain records read that is not the query:
 * knowing who the reader is. The table carries no row rule, so every statement
 * beyond the rows (and, for a page, the total) is identity. The app declares
 * a role and a group as an ordinary app with members does, so the reader is
 * resolved the way such an app resolves her.
 */

import { insertStatements, nameOf, range, seededRandom } from './seed'

/** Rows in the table: more than one page, so the page read counts a total. */
export const RAW_READ_ROWS = 120

/** The table read. */
export const RAW_READ_TABLE = 'items'

export const rawReadApp = {
  name: 'perf-raw-read',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    roles: [{ name: 'reviewer' }],
    groups: [{ name: 'night-crew', description: 'A group the reader is not in' }],
  },
  tables: [
    {
      id: 1,
      name: RAW_READ_TABLE,
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'site', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin'] },
    },
  ],
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Items', description: 'Items' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Items' }],
    },
  ],
}

/** The rows, deterministic. */
export const rawReadSeed = (): readonly string[] => {
  const random = seededRandom(70)
  return insertStatements(
    RAW_READ_TABLE,
    ['title', 'site'],
    range(RAW_READ_ROWS).map((i) => [nameOf(random, i), nameOf(random, i)])
  )
}
