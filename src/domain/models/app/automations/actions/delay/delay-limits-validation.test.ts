/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateDelayLimits } from './delay-limits-validation'

const appWith = (...actions: readonly unknown[]) => ({
  automations: [{ name: 'reminders', actions }],
})

const delay = (operator: string, props: Readonly<Record<string, unknown>>) => ({
  name: `${operator}Step`,
  type: 'delay',
  operator,
  props,
})

describe('validateDelayLimits', () => {
  test('a wait of 90 days or less is accepted, a longer one refused naming the ceiling', () => {
    expect(validateDelayLimits(appWith(delay('wait', { duration: '90d' })))).toEqual([])
    const [refusal] = validateDelayLimits(appWith(delay('wait', { duration: '91d' })))
    expect(refusal).toContain("Automation 'reminders', step 'waitStep'")
    expect(refusal).toContain('90 days')
  })

  test('a webhook timeout obeys the same ceiling', () => {
    expect(validateDelayLimits(appWith(delay('webhook', { timeout: '7d' })))).toEqual([])
    expect(validateDelayLimits(appWith(delay('webhook', { timeout: '100d' })))).toHaveLength(1)
  })

  test('a queue interval longer than one minute is refused, one minute is not', () => {
    expect(validateDelayLimits(appWith(delay('queue', { interval: '1m' })))).toEqual([])
    const [refusal] = validateDelayLimits(appWith(delay('queue', { interval: '5m' })))
    expect(refusal).toMatch(/one minute \(60s\)/)
  })

  test('a delay nested in a loop or a path branch is read too', () => {
    const loop = { type: 'loop', props: { actions: [delay('wait', { duration: '120d' })] } }
    const path = {
      type: 'path',
      props: { paths: [{ name: 'p', actions: [delay('queue', { interval: '2m' })] }] },
    }
    expect(validateDelayLimits(appWith(loop, path))).toHaveLength(2)
  })

  test('an `until` is judged when the run reaches it, and data is never a step', () => {
    expect(validateDelayLimits(appWith(delay('wait', { until: '2099-01-01' })))).toEqual([])
    const record = {
      type: 'record',
      props: { fields: { type: 'delay', operator: 'wait', props: { duration: '999d' } } },
    }
    expect(validateDelayLimits(appWith(record))).toEqual([])
    expect(validateDelayLimits(undefined)).toEqual([])
  })
})
