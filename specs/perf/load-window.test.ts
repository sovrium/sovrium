/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { gaugeArea, percentile } from './_load-answers'
import {
  DEFAULT_LOAD_GATE_MAX,
  loadGated,
  loadGateMax,
  loadGateOpen,
  loadGateWaitMs,
} from './_load-measure'
import { peopleRoles, roleOf, sameAccount, saveVerdict, sortPath } from './_load-people'
import {
  classifyAnswer,
  counterDelta,
  perRequest,
  refusalSplit,
  requestsByRoute,
  routeMetric,
} from './_load-window'

const samples = (entries: Record<string, number>): ReadonlyMap<string, number> =>
  new Map(Object.entries(entries))

describe('the load gate', () => {
  test('defaults to 10 and reads a positive override', () => {
    expect(loadGateMax(undefined)).toBe(DEFAULT_LOAD_GATE_MAX)
    expect(loadGateMax('')).toBe(10)
    expect(loadGateMax('25')).toBe(25)
    expect(loadGateMax('2.5')).toBe(2.5)
  })

  test('ignores a value that is not a load above zero', () => {
    expect(loadGateMax('0')).toBe(10)
    expect(loadGateMax('-3')).toBe(10)
    expect(loadGateMax('high')).toBe(10)
  })

  test('gates timed runs only: a count does not depend on the load', () => {
    expect(loadGated('timed')).toBe(true)
    expect(loadGated('counts')).toBe(false)
  })

  test('opens at or under the gate, never above it', () => {
    expect(loadGateOpen(9.99, 10)).toBe(true)
    expect(loadGateOpen(10, 10)).toBe(true)
    expect(loadGateOpen(10.01, 10)).toBe(false)
  })

  test('waits one minute inside a run unless told otherwise', () => {
    expect(loadGateWaitMs(undefined)).toBe(60_000)
    expect(loadGateWaitMs('60')).toBe(60_000)
  })
})

describe('the database time of a window', () => {
  test('a waiting gauge integrates to statement-milliseconds, each reading held until the next', () => {
    expect(
      gaugeArea([
        { at: 0, value: 0 },
        { at: 100, value: 4 },
        { at: 300, value: 2 },
        { at: 400, value: 0 },
      ])
    ).toBe(4 * 200 + 2 * 100)
  })

  test('a gauge never read is unknown, never 0', () => {
    expect(gaugeArea([])).toBeNull()
  })

  test('a total per request is rounded to a tenth and unknown without requests', () => {
    expect(perRequest(1000, 3)).toBe(333.3)
    expect(perRequest(null, 3)).toBeNull()
    expect(perRequest(50, 0)).toBeNull()
  })

  test('requests are counted by route, the probes left out', () => {
    const before = samples({
      'http_server_request_duration_count{method="GET",route="/projects",status="200"}': 1,
    })
    const after = samples({
      'http_server_request_duration_count{method="GET",route="/projects",status="200"}': 201,
      'http_server_request_duration_count{method="GET",route="/api/tables/:tableId/records",status="200"}': 200,
      'http_server_request_duration_count{method="GET",route="/api/health",status="200"}': 40,
      'http_server_request_duration_count{method="GET",route="/api/metrics",status="200"}': 90,
    })
    expect([...requestsByRoute(before, after)]).toEqual([
      ['/projects', 200],
      ['/api/tables/:tableId/records', 200],
    ])
    expect(routeMetric('/api/tables/:tableId/records')).toBe('api-tables-tableid-records')
    expect(routeMetric('/')).toBe('root')
  })
})

describe('busy answers told apart', () => {
  const before = samples({
    'http_admission_refused_total{class="page-load"}': 2,
    'http_admission_refused_early_total{class="page-load"}': 1,
  })
  const after = samples({
    'http_admission_refused_total{class="page-load"}': 12,
    'http_admission_refused_early_total{class="page-load"}': 7,
  })

  test('a class splits into early and at the deadline', () => {
    expect(refusalSplit(before, after, 'page-load')).toEqual({ total: 10, early: 6, atDeadline: 4 })
  })

  test('a build without the early count leaves both halves unknown, never 0', () => {
    const plain = samples({ 'http_admission_refused_total{class="page-load"}': 3 })
    expect(refusalSplit(plain, plain, 'page-load')).toEqual({
      total: 0,
      early: null,
      atDeadline: null,
    })
    expect(counterDelta(null, after, 'http_admission_refused_total')).toBeNull()
  })

  test("an answer is classed by its status and, for a 503, the idle guard's words", () => {
    expect(classifyAnswer(200)).toBe('ok')
    expect(classifyAnswer(201)).toBe('ok')
    expect(classifyAnswer(429)).toBe('rate-limited')
    expect(
      classifyAnswer(
        503,
        '{"success":false,"message":"The server did not answer this request in time. Try again later."}'
      )
    ).toBe('idle-guard')
    expect(classifyAnswer(503, '<!doctype html><title>Busy</title>')).toBe('admission-busy')
    expect(classifyAnswer('error')).toBe('other')
  })
})

describe('the people', () => {
  test('are distinct unless the run asks for the one account', () => {
    expect(sameAccount(undefined)).toBe(false)
    expect(sameAccount('0')).toBe(false)
    expect(sameAccount('1')).toBe(true)
  })

  test('are all admins by default, or given the listed roles in turn', () => {
    expect(peopleRoles(undefined)).toEqual(['admin'])
    expect(peopleRoles('')).toEqual(['admin'])
    expect(peopleRoles('admin, member')).toEqual(['admin', 'member'])
    expect([0, 1, 2, 3].map((i) => roleOf(i, ['admin', 'member']))).toEqual([
      'admin',
      'member',
      'admin',
      'member',
    ])
  })

  test('ask 28 distinct sorts, each column both ways', () => {
    const asked = new Set(Array.from({ length: 200 }, (_, i) => sortPath(i)))
    expect(asked.size).toBe(28)
  })
})

describe('percentiles over a window', () => {
  test('are nearest-rank over every value of the window', () => {
    const values = Array.from({ length: 200 }, (_, i) => i + 1)
    expect(percentile(values, 50)).toBe(100)
    expect(percentile(values, 95)).toBe(190)
    expect(percentile([], 95)).toBeNull()
  })
})

describe('the verdict of the saves scenario (DEC-1782 A1)', () => {
  test('stays closed when every save is stored and answered 201 and none is slower than first content', () => {
    const verdict = saveVerdict({
      sent: 50,
      created: 50,
      stored: 50,
      saveP95: 4000,
      firstContentP95: 6000,
    })
    expect(verdict.reopens).toBe(false)
    expect(verdict.line).toContain('stays closed')
  })

  test('reopens on one save not stored', () => {
    const verdict = saveVerdict({
      sent: 50,
      created: 50,
      stored: 49,
      saveP95: 100,
      firstContentP95: 6000,
    })
    expect(verdict.allStoredAnd201).toBe(false)
    expect(verdict.reopens).toBe(true)
  })

  test('reopens on one save answered anything but 201', () => {
    expect(
      saveVerdict({ sent: 50, created: 49, stored: 50, saveP95: 100, firstContentP95: 6000 })
        .reopens
    ).toBe(true)
  })

  test("reopens when the saves' p95 exceeds first content's", () => {
    const verdict = saveVerdict({
      sent: 50,
      created: 50,
      stored: 50,
      saveP95: 6001,
      firstContentP95: 6000,
    })
    expect(verdict.p95WithinFirstContent).toBe(false)
    expect(verdict.reopens).toBe(true)
    expect(verdict.line).toContain('REOPENS')
  })

  test('reopens when nothing was sent or a clock is missing: no verdict is a pass', () => {
    expect(
      saveVerdict({ sent: 0, created: 0, stored: 0, saveP95: null, firstContentP95: 10 }).reopens
    ).toBe(true)
  })
})
