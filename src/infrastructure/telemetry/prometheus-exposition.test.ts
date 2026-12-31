/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Metric } from 'effect'
import { prometheusExposition, renderPrometheusExposition } from './prometheus-exposition'

const counter = (
  id: string,
  attributes: Readonly<Record<string, string>>,
  count: number
): Metric.Metric.Snapshot => ({
  id,
  type: 'Counter',
  description: 'Number of HTTP server requests handled.',
  attributes,
  state: { count, incremental: true },
})

describe('renderPrometheusExposition', () => {
  test('a counter becomes one family ending in _total, with HELP and TYPE once', () => {
    const text = renderPrometheusExposition([
      counter('http.server.request.count', { unit: '{request}', method: 'GET', route: '/' }, 3),
      counter('http.server.request.count', { unit: '{request}', method: 'POST', route: '/' }, 1),
    ])
    expect(text).toBe(
      [
        '# HELP http_server_request_count_total Number of HTTP server requests handled.',
        '# TYPE http_server_request_count_total counter',
        'http_server_request_count_total{method="GET",route="/"} 3',
        'http_server_request_count_total{method="POST",route="/"} 1',
        '',
      ].join('\n')
    )
  })

  test('a histogram becomes cumulative buckets to +Inf, a sum and a count; the unit is no label', () => {
    const text = renderPrometheusExposition([
      {
        id: 'db.query.duration',
        type: 'Histogram',
        description: 'Duration of database queries in seconds.',
        attributes: { unit: 's', operation: 'select', table: 'invoices' },
        state: {
          buckets: [
            [0.005, 1],
            [0.01, 2],
          ],
          count: 3,
          min: 0.001,
          max: 0.2,
          sum: 0.25,
        },
      },
    ])
    expect(text.split('\n')).toEqual([
      '# HELP db_query_duration Duration of database queries in seconds.',
      '# TYPE db_query_duration histogram',
      'db_query_duration_bucket{operation="select",table="invoices",le="0.005"} 1',
      'db_query_duration_bucket{operation="select",table="invoices",le="0.01"} 2',
      'db_query_duration_bucket{operation="select",table="invoices",le="+Inf"} 3',
      'db_query_duration_sum{operation="select",table="invoices"} 0.25',
      'db_query_duration_count{operation="select",table="invoices"} 3',
      '',
    ])
  })

  test('label values and HELP text are escaped', () => {
    const text = renderPrometheusExposition([
      {
        ...counter('ai.request.count', { model: 'a"b\\c\nd' }, 1),
        description: 'line one\nline \\ two',
      },
    ])
    expect(text).toContain('# HELP ai_request_count_total line one\\nline \\\\ two')
    expect(text).toContain('ai_request_count_total{model="a\\"b\\\\c\\nd"} 1')
  })

  test('a series without labels has no braces, and an empty registry renders nothing', () => {
    expect(
      renderPrometheusExposition([
        {
          id: 'queue.depth',
          type: 'Gauge',
          description: undefined,
          attributes: {},
          state: { value: 4 },
        },
      ])
    ).toBe('# HELP queue_depth queue.depth\n# TYPE queue_depth gauge\nqueue_depth 4\n')
    expect(renderPrometheusExposition([])).toBe('')
  })
})

describe('renderPrometheusExposition — names', () => {
  test('a dotted or coloned attribute becomes a label name of letters, digits and _', () => {
    const text = renderPrometheusExposition([
      counter('ai.request.count', { 'gen_ai.system': 'ollama', 'k8s:pod': 'a', '9lives': 'b' }, 1),
    ])
    expect(text).toContain(
      'ai_request_count_total{gen_ai_system="ollama",k8s_pod="a",_9lives="b"} 1'
    )
  })

  test('an le attribute on a histogram and a __ attribute take the attr_ prefix', () => {
    const text = renderPrometheusExposition([
      {
        id: 'db.query.duration',
        type: 'Histogram',
        description: 'Duration of database queries in seconds.',
        attributes: { le: 'mine', __name: 'x' },
        state: { buckets: [[1, 1]], count: 1, min: 0.5, max: 0.5, sum: 0.5 },
      },
    ])
    expect(text).toContain('db_query_duration_bucket{attr_le="mine",attr___name="x",le="1"} 1')
    expect(text).toContain('db_query_duration_count{attr_le="mine",attr___name="x"} 1')
  })

  test('two instruments of different kinds on one family name: the first is shown', () => {
    const text = renderPrometheusExposition([
      counter('queue.depth', {}, 2),
      {
        id: 'queue.depth.total',
        type: 'Gauge',
        description: 'x',
        attributes: {},
        state: { value: 9 },
      },
    ])
    expect(text).toContain('# TYPE queue_depth_total counter')
    expect(text).not.toContain(' 9')
  })

  test('two kinds sanitising to the very same family keep the first kind only', () => {
    const text = renderPrometheusExposition([
      { id: 'jobs', type: 'Gauge', description: 'jobs', attributes: {}, state: { value: 1 } },
      {
        id: 'jobs',
        type: 'Histogram',
        description: 'jobs',
        attributes: {},
        state: { buckets: [[1, 1]], count: 1, min: 1, max: 1, sum: 1 },
      },
    ])
    expect(text).toBe('# HELP jobs jobs\n# TYPE jobs gauge\njobs 1\n')
  })
})

describe('prometheusExposition', () => {
  test('reads the metric registry it runs against', async () => {
    const requests = Metric.counter('http.server.request.count', {
      description: 'Number of HTTP server requests handled.',
      incremental: true,
    }).pipe(Metric.withAttributes({ unit: '{request}', method: 'GET', route: '/api/health' }))
    const text = await Effect.runPromise(
      Effect.provideService(
        Effect.andThen(Metric.update(requests, 2), prometheusExposition),
        Metric.MetricRegistry,
        new Map()
      )
    )
    expect(text).toContain('http_server_request_count_total{method="GET",route="/api/health"} 2')
  })
})
