/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  actionKindOf,
  ranOnlyReads,
  summariseUnkeptRuns,
  unkeptRunCount,
  unkeptRunDurationMs,
  unkeptRunHour,
  type RunEnd,
} from './unkept-run-service'

const step = (type: string, operator: string, status = 'success') => ({ type, operator, status })

describe('actionKindOf', () => {
  test('joins type and operator, or keeps the bare type', () => {
    expect(actionKindOf('record', 'list')).toBe('record/list')
    expect(actionKindOf('ref', undefined)).toBe('ref')
  })
})

describe('ranOnlyReads', () => {
  test('record reads, a condition and the answer only read', () => {
    const steps = [
      step('record', 'list'),
      step('filter', 'continue'),
      step('record', 'aggregate'),
      step('webhook', 'response'),
    ]
    expect(ranOnlyReads(steps, [])).toBe(true)
  })

  test('a code step reads only when every call it made read', () => {
    const steps = [step('code', 'runTypescript'), step('webhook', 'response')]
    expect(ranOnlyReads(steps, ['record/list', 'record/read'])).toBe(true)
    expect(ranOnlyReads(steps, ['record/list', 'record/create'])).toBe(false)
    expect(ranOnlyReads(steps, ['email/send'])).toBe(false)
  })

  test('a write, a send, a call or an AI step is not a read', () => {
    for (const kind of [
      step('record', 'create'),
      step('email', 'send'),
      step('connection', 'call'),
      step('automation', 'call'),
      step('ai', 'generate'),
      step('loop', 'each'),
    ]) {
      expect(ranOnlyReads([kind, step('webhook', 'response')], [])).toBe(false)
    }
  })

  test('a step that never ran did nothing', () => {
    expect(ranOnlyReads([step('record', 'list'), step('record', 'create', 'skipped')], [])).toBe(
      true
    )
  })

  test('a run that read no record is not a read model', () => {
    expect(ranOnlyReads([], [])).toBe(false)
    expect(ranOnlyReads([step('code', 'runTypescript'), step('webhook', 'response')], [])).toBe(
      false
    )
    expect(ranOnlyReads([step('filter', 'continue'), step('webhook', 'response')], [])).toBe(false)
  })
})

const end = (overrides: Partial<RunEnd>): RunEnd => ({
  history: undefined,
  answeredWebhook: true,
  status: 'success',
  answerStatus: 200,
  readOnly: true,
  reveals: false,
  ...overrides,
})

describe('unkeptRunCount', () => {
  test('a read-only webhook run that answered below 500 is counted', () => {
    expect(unkeptRunCount(end({}))).toEqual({ clientError: false })
    expect(unkeptRunCount(end({ answerStatus: 404 }))).toEqual({ clientError: true })
  })

  test('a 5xx answer, a failure or a run without an answer is kept', () => {
    expect(unkeptRunCount(end({ answerStatus: 503 }))).toBeUndefined()
    expect(unkeptRunCount(end({ status: 'failure' }))).toBeUndefined()
    expect(unkeptRunCount(end({ status: 'timed-out' }))).toBeUndefined()
    expect(unkeptRunCount(end({ status: 'cancelled' }))).toBeUndefined()
    expect(unkeptRunCount(end({ answerStatus: undefined }))).toBeUndefined()
  })

  test('a run that wrote, or that no webhook caller received, is kept', () => {
    expect(unkeptRunCount(end({ readOnly: false }))).toBeUndefined()
    expect(unkeptRunCount(end({ answeredWebhook: false }))).toBeUndefined()
  })

  test('a run of a trigger revealing write-only fields is kept, whoever called it', () => {
    expect(unkeptRunCount(end({ reveals: true }))).toBeUndefined()
    expect(unkeptRunCount(end({ reveals: true, answerStatus: 404 }))).toBeUndefined()
  })

  test('an explicit history wins over a revealing trigger', () => {
    expect(unkeptRunCount(end({ reveals: true, history: 'full' }))).toBeUndefined()
    expect(unkeptRunCount(end({ reveals: true, history: 'minimal' }))).toBeUndefined()
    expect(unkeptRunCount(end({ reveals: true, history: 'none' }))).toEqual({ clientError: false })
  })

  test('an explicit history wins', () => {
    expect(unkeptRunCount(end({ history: 'full' }))).toBeUndefined()
    expect(unkeptRunCount(end({ history: 'minimal' }))).toBeUndefined()
    expect(
      unkeptRunCount(end({ history: 'none', readOnly: false, answeredWebhook: false }))
    ).toEqual({ clientError: false })
    expect(unkeptRunCount(end({ history: 'none', status: 'failure' }))).toBeUndefined()
  })
})

describe('unkeptRunHour and unkeptRunDurationMs', () => {
  test('the UTC hour, as sortable text', () => {
    expect(unkeptRunHour(new Date('2026-11-25T09:59:59.999Z'))).toBe('2026-11-25T09')
  })

  test('a duration is at least one millisecond', () => {
    const at = new Date('2026-11-25T09:00:00.000Z')
    expect(unkeptRunDurationMs(at, at)).toBe(1)
    expect(unkeptRunDurationMs(at, new Date(at.getTime() + 42))).toBe(42)
  })
})

describe('summariseUnkeptRuns', () => {
  test('sums each automation across its hours', () => {
    const summary = summariseUnkeptRuns([
      {
        automationName: 'a',
        hour: '2026-11-25T08',
        runs: 2,
        clientErrors: 0,
        totalMs: 30,
        slowestMs: 20,
      },
      {
        automationName: 'a',
        hour: '2026-11-25T09',
        runs: 1,
        clientErrors: 1,
        totalMs: 60,
        slowestMs: 60,
      },
      {
        automationName: 'b',
        hour: '2026-11-25T09',
        runs: 0,
        clientErrors: 0,
        totalMs: 0,
        slowestMs: 0,
      },
    ])
    expect(summary.get('a')).toEqual({ count: 3, clientErrors: 1, averageMs: 30, slowestMs: 60 })
    expect(summary.has('b')).toBe(false)
  })
})
