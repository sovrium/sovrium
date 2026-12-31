/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  firesEveryMinuteOrMoreOften,
  isRoutineTrigger,
  routineRunSources,
} from './routine-run-service'
import type { Trigger } from './trigger'

describe('firesEveryMinuteOrMoreOften', () => {
  test('an every-minute schedule is routine', () => {
    expect(firesEveryMinuteOrMoreOften('* * * * *')).toBe(true)
  })

  test('a quarter-hourly, hourly or daily schedule is not', () => {
    expect(firesEveryMinuteOrMoreOften('*/15 * * * *')).toBe(false)
    expect(firesEveryMinuteOrMoreOften('*/2 * * * *')).toBe(false)
    expect(firesEveryMinuteOrMoreOften('0 * * * *')).toBe(false)
    expect(firesEveryMinuteOrMoreOften('0 9 * * 1-5')).toBe(false)
  })

  test('two fires a minute apart anywhere in the schedule make it routine', () => {
    expect(firesEveryMinuteOrMoreOften('0,1 9 * * *')).toBe(true)
    expect(firesEveryMinuteOrMoreOften('59,0 * * * *')).toBe(true)
  })

  test('a six-field expression with several seconds is routine, with one second it reads the minutes', () => {
    expect(firesEveryMinuteOrMoreOften('*/30 * * * * *')).toBe(true)
    expect(firesEveryMinuteOrMoreOften('0 * * * * *')).toBe(true)
    expect(firesEveryMinuteOrMoreOften('0 */5 * * * *')).toBe(false)
  })

  test('an expression that does not parse is not routine', () => {
    expect(firesEveryMinuteOrMoreOften('every minute')).toBe(false)
  })
})

describe('isRoutineTrigger', () => {
  test('a minimal or none history is routine, full or absent is not', () => {
    const webhook = { type: 'webhook', method: 'POST' } as const
    expect(isRoutineTrigger({ ...webhook, history: 'minimal' } as Trigger)).toBe(true)
    expect(isRoutineTrigger({ ...webhook, history: 'none' } as Trigger)).toBe(true)
    expect(isRoutineTrigger({ ...webhook, history: 'full' } as Trigger)).toBe(false)
    expect(isRoutineTrigger(webhook as Trigger)).toBe(false)
  })

  test('a schedule is routine by its frequency', () => {
    expect(isRoutineTrigger({ type: 'cron', expression: '* * * * *' } as Trigger)).toBe(true)
    expect(isRoutineTrigger({ type: 'cron', expression: '*/15 * * * *' } as Trigger)).toBe(false)
  })
})

describe('routineRunSources', () => {
  const heartbeat = { type: 'cron', expression: '* * * * *' } as Trigger
  const nightly = { name: 'nightly', type: 'cron', expression: '0 2 * * *' } as Trigger
  const tick = { name: 'tick', type: 'webhook', method: 'POST', history: 'minimal' } as Trigger

  test('names every automation with a routine entry, and only those', () => {
    expect(
      routineRunSources([
        { name: 'heartbeat', triggers: [heartbeat] },
        { name: 'nightly-report', triggers: [nightly] },
      ])
    ).toEqual([{ automationName: 'heartbeat', orUnrecorded: true }])
  })

  test('an automation with routine and other entries names the routine ones', () => {
    expect(routineRunSources([{ name: 'sync', triggers: [nightly, tick] }])).toEqual([
      { automationName: 'sync', triggerNames: ['tick'], orUnrecorded: false },
    ])
    expect(routineRunSources([{ name: 'sync', triggers: [tick, nightly] }])).toEqual([
      { automationName: 'sync', triggerNames: ['tick'], orUnrecorded: true },
    ])
  })

  test('no automations, no sources', () => {
    expect(routineRunSources(undefined)).toEqual([])
  })
})
