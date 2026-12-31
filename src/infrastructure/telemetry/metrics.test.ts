/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Metric } from 'effect'
import { boundedHttpMethod, recordAutomationTickSkipped, recordHttpRequest } from './metrics'

describe('boundedHttpMethod', () => {
  test('the nine standard methods are kept', () => {
    for (const method of [
      'GET',
      'HEAD',
      'POST',
      'PUT',
      'DELETE',
      'CONNECT',
      'OPTIONS',
      'TRACE',
      'PATCH',
    ]) {
      expect(boundedHttpMethod(method)).toBe(method)
    }
  })

  test('any other method is _OTHER', () => {
    for (const method of ['PROPFIND', 'PURGE', 'SEARCH', 'get', 'X-ANYTHING']) {
      expect(boundedHttpMethod(method)).toBe('_OTHER')
    }
  })
})

describe('recordHttpRequest', () => {
  test('a non-standard method is recorded under _OTHER', async () => {
    const snapshots = await Effect.runPromise(
      Effect.provideService(
        Effect.andThen(recordHttpRequest('PROPFIND', '/api/health', '404', 0.01), Metric.snapshot),
        Metric.MetricRegistry,
        new Map()
      )
    )
    const methods = snapshots.flatMap((snapshot) =>
      snapshot.attributes?.['method'] === undefined ? [] : [snapshot.attributes['method']]
    )
    expect(methods.length).toBeGreaterThan(0)
    expect(new Set(methods)).toEqual(new Set(['_OTHER']))
  })
})

describe('recordAutomationTickSkipped', () => {
  test('counts each skipped tick under the automation name, and nothing else', async () => {
    const snapshots = await Effect.runPromise(
      Effect.provideService(
        Effect.andThen(
          Effect.all([
            recordAutomationTickSkipped('appointment-reminder-digest'),
            recordAutomationTickSkipped('appointment-reminder-digest'),
          ]),
          Metric.snapshot
        ),
        Metric.MetricRegistry,
        new Map()
      )
    )
    const skipped = snapshots.filter((snapshot) => snapshot.id === 'automation.ticks.skipped')
    expect(skipped).toHaveLength(1)
    expect(skipped[0]?.type).toBe('Counter')
    expect(skipped[0]?.attributes?.['automation']).toBe('appointment-reminder-digest')
    expect(skipped[0]?.state).toMatchObject({ count: 2 })
  })
})
