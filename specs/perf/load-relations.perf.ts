/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { catchActiveStatements, explainTargets } from './_load-explain'
import { measureHeavyPage } from './_load-measure'
import { loadShape } from './_load-run'

/**
 * Load shape `load-relations`: request lines whose lookups reach four hops
 * (line → request → project → company → region), listed and filtered on the
 * farthest lookup; plus a record page with related lists. Report-only.
 *
 * Diagnosis, after the measured reads: the plans of a request read by id and
 * of a lines page (does the parent VIEW get materialised for every row?),
 * against the same reads on the base tables.
 */
loadShape('load-relations', {}, async ({ fixtures, record, dialect, scale, api, measure }) => {
  const { page, createAuthenticatedAdmin, executeQuery } = fixtures
  await createAuthenticatedAdmin()
  await measureHeavyPage(page, '/lines', 'lines-four-hops', record)
  await measureHeavyPage(page, '/projects/1', 'record-detail', record)
  const label = `load-relations-${dialect}-${scale}`
  await measure('api-lines-100', () => {
    const call = api.get('/api/tables/request_lines/records?limit=100')
    if (dialect === 'postgres')
      void catchActiveStatements(executeQuery, label, 'api-lines-100', call)
    return call
  })
  await measure('api-lines-filter-on-4-hop-lookup', () =>
    api.get(
      `/api/tables/request_lines/records?limit=100&filter=${encodeURIComponent(
        JSON.stringify({ and: [{ field: 'region_name', operator: 'contains', value: 'Amber' }] })
      )}`
    )
  )
  await measure('api-record-detail', () => api.get('/api/tables/projects/records/1'))
  await measure('api-request-by-id', () => api.get('/api/tables/requests/records/1'))
  await measure('api-line-by-id', () => api.get('/api/tables/request_lines/records/1'))

  const live = 'WHERE deleted_at IS NULL'
  await explainTargets({
    query: executeQuery,
    dialect,
    label,
    record,
    targets: [
      { name: 'requests-by-id', sql: 'SELECT * FROM requests WHERE id = 1' },
      { name: 'requests-base-by-id', sql: 'SELECT * FROM requests_base WHERE id = 1' },
      { name: 'lines-by-id', sql: 'SELECT * FROM request_lines WHERE id = 1' },
      { name: 'lines-list-100', sql: `SELECT * FROM request_lines ${live} ORDER BY id LIMIT 100` },
      { name: 'lines-count-view', sql: `SELECT COUNT(*) AS n FROM request_lines ${live}` },
      { name: 'lines-count-base', sql: `SELECT COUNT(*) AS n FROM request_lines_base ${live}` },
    ],
  })
})
