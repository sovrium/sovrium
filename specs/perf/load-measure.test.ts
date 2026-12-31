/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseServerCounters } from './_load-measure'
import { routeOf } from './_perf-record'

describe('parseServerCounters', () => {
  const text = [
    '# HELP http_server_request_duration Duration of HTTP server requests.',
    '# TYPE http_server_request_duration histogram',
    'http_server_request_duration_bucket{method="GET",route="/api/tables/:tableId/records",status="200",le="0.005"} 1',
    'http_server_request_duration_sum{method="GET",route="/api/tables/:tableId/records",status="200",unit="s"} 1.25',
    'http_server_request_duration_count{method="GET",route="/api/tables/:tableId/records",status="200",unit="s"} 2',
    'http_server_request_duration_sum{method="GET",route="/api/health",status="200",unit="s"} 9',
    'http_server_request_duration_count{method="GET",route="/api/health",status="200",unit="s"} 40',
    'http_server_request_duration_sum{method="GET",route="/",status="200",unit="s"} 0.5',
    'http_server_request_duration_count{method="GET",route="/",status="200",unit="s"} 1',
    'db_query_duration_sum{operation="select",table="projects",unit="s"} 0.75',
    'db_query_duration_count{operation="select",table="projects",unit="s"} 3',
  ].join('\n')

  test('sums handler time and requests, leaving out the probes the harness sends', () => {
    expect(parseServerCounters(text)).toEqual({
      handlerMs: 1750,
      requests: 3,
      dbMs: 750,
      dbCalls: 3,
    })
  })

  test('an empty answer is all zeros', () => {
    expect(parseServerCounters('')).toEqual({ handlerMs: 0, requests: 0, dbMs: 0, dbCalls: 0 })
  })
})

describe('routeOf', () => {
  test('replaces ids and drops the query string', () => {
    expect(routeOf('http://127.0.0.1:4000/api/tables/projects/records/12?limit=1')).toBe(
      '/api/tables/projects/records/:id'
    )
  })

  test('keeps names, replaces uuids', () => {
    expect(
      routeOf('/api/tables/projects/views/by_status/records/0f8fad5b-d9cb-469f-a165-70867728950e')
    ).toBe('/api/tables/projects/views/by_status/records/:id')
  })
})
