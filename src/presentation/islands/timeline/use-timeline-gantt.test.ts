/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { settleGanttLoad, type GanttLoader } from './use-timeline-gantt'

describe('settleGanttLoad', () => {
  test('a chunk that fails to load settles as a failure carrying its reason', async () => {
    const offline = new TypeError('Failed to fetch dynamically imported module')
    const rejecting: GanttLoader = () => Promise.reject(offline)
    expect(await settleGanttLoad(rejecting)).toEqual({ error: offline })
  })

  test('a chunk that arrives settles as its factory', async () => {
    const make = (() => ({})) as never as Parameters<
      typeof settleGanttLoad
    >[0] extends () => Promise<{ readonly ganttExtras: infer M }>
      ? M
      : never
    const arriving: GanttLoader = () => Promise.resolve({ ganttExtras: make })
    expect(await settleGanttLoad(arriving)).toBe(make)
  })

  test('each load asks for the chunk again, so a later mount retries a failed one', async () => {
    const calls = { count: 0 }
    const flaky: GanttLoader = () => {
      calls.count += 1
      return calls.count === 1
        ? Promise.reject(new Error('offline'))
        : Promise.resolve({ ganttExtras: (() => ({})) as never })
    }
    expect(await settleGanttLoad(flaky)).toHaveProperty('error')
    expect(typeof (await settleGanttLoad(flaky))).toBe('function')
  })
})
