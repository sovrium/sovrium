/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  RUN_STATUS_LABELS,
  isRunsEndpoint,
  localizeRun,
  localizeRunRecord,
} from './automation-run-status'

describe('isRunsEndpoint', () => {
  test('recognises the list feed and one run’s detail', () => {
    expect(isRunsEndpoint('/api/admin/automations/runs')).toBe(true)
    expect(isRunsEndpoint('/api/admin/automations/runs/:runId')).toBe(true)
  })

  test('rejects any other system endpoint', () => {
    expect(isRunsEndpoint('/api/admin/automations')).toBe(false)
    expect(isRunsEndpoint('/api/admin/mcp/tools')).toBe(false)
  })
})

describe('localizeRun', () => {
  test('maps every engine status to its label', () => {
    expect(RUN_STATUS_LABELS).toEqual({
      completed: 'Success',
      failed: 'Failed',
      'completed-with-errors': 'Partial',
      'waiting-approval': 'Waiting for approval',
      'waiting-delay': 'Waiting to resume',
      rejected: 'Rejected',
      cancelled: 'Cancelled',
      exhausted: 'Retries exhausted',
      'timed-out': 'Timed out',
      queued: 'Queued',
      running: 'Running',
      skipped: 'Skipped',
      filtered: 'Filtered out',
      waiting: 'Waiting',
    })
    expect(localizeRun({ status: 'completed' })).toEqual({ status: 'Success' })
    expect(localizeRun({ status: 'failed' })).toEqual({ status: 'Failed' })
    expect(localizeRun({ status: 'completed-with-errors' })).toEqual({ status: 'Partial' })
  })

  test('a run a filter stopped reads Skipped, and its filter step Filtered out', () => {
    expect(
      localizeRun({ status: 'skipped', steps: [{ name: 'only-big', status: 'filtered' }] })
    ).toEqual({ status: 'Skipped', steps: [{ name: 'only-big', status: 'Filtered out' }] })
  })

  test('leaves an unknown or non-string status as it arrived', () => {
    const unknown = { status: 'paused-by-operator' }
    expect(localizeRun(unknown)).toBe(unknown)
    const numeric = { status: 3 }
    expect(localizeRun(numeric)).toBe(numeric)
  })

  test('localizes each step at its own depth, leaving non-objects alone', () => {
    const run = {
      id: 'r1',
      status: 'completed',
      steps: [{ name: 'a', status: 'failed' }, null, 'raw', { name: 'b', status: 'completed' }],
    }
    expect(localizeRun(run)).toEqual({
      id: 'r1',
      status: 'Success',
      steps: [{ name: 'a', status: 'Failed' }, null, 'raw', { name: 'b', status: 'Success' }],
    })
  })

  test('does not mutate its input', () => {
    const run = { status: 'completed', steps: [{ status: 'completed' }] }
    localizeRun(run)
    expect(run).toEqual({ status: 'completed', steps: [{ status: 'completed' }] })
  })
})

describe('localizeRunRecord', () => {
  test('applies on a runs endpoint only', () => {
    const record = { status: 'completed' }
    expect(localizeRunRecord('/api/admin/automations/runs/:id', record)).toEqual({
      status: 'Success',
    })
    expect(localizeRunRecord('/api/admin/other/:id', record)).toBe(record)
  })
})
