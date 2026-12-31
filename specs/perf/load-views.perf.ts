/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { gotoSettled, measureHeavyPage } from './_load-measure'
import { loadShape } from './_load-run'
import { drawnKanban, numberIn, scalar } from './_load-truth'

/**
 * Load shape `load-views`: a kanban and a month calendar over the request
 * table. The kanban's column counts and cards are checked against the
 * database; the calendar's reads are timed for overlap (one at a time or
 * together). Report-only.
 */
loadShape('load-views', {}, async ({ fixtures, record }) => {
  const { page, createAuthenticatedAdmin, executeQuery } = fixtures
  await createAuthenticatedAdmin()
  await measureHeavyPage(page, '/board', 'kanban', record)
  await gotoSettled(page, '/board')
  for (const { column, badge, cards } of await drawnKanban(page)) {
    record('kanban-truth', `${column}-badge`, numberIn(badge))
    record('kanban-truth', `${column}-cards-drawn`, cards)
    record(
      'kanban-truth',
      `${column}-truth`,
      await scalar(executeQuery, `SELECT COUNT(*) AS n FROM requests WHERE status = '${column}'`)
    )
  }
  await measureHeavyPage(page, '/agenda', 'calendar-month', record)
})
