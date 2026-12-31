/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { hostFailureReason, jobsToDegrade } from './host-failure'
import type { ShotJob } from './matrix'

const job = (id: string): ShotJob =>
  ({
    id,
    host: 'kitchen-sink',
    dataset: 'empty',
    surface: 'console',
    scenario: 's',
    route: '/',
    state: 'default',
    viewport: 'desktop',
    scheme: 'light',
    role: 'admin',
    mode: 'full',
  }) as ShotJob

describe('jobsToDegrade', () => {
  test('an explore failure after every shot landed degrades nothing', () => {
    const pending = [job('a'), job('b')]
    expect(jobsToDegrade(pending, new Set(['a', 'b']), () => false)).toEqual([])
  })

  test('a boot failure degrades the pending shots without a complete record', () => {
    const pending = [job('a'), job('b'), job('c')]
    const done = new Set(['b'])
    expect(jobsToDegrade(pending, new Set(), (j) => done.has(j.id)).map((j) => j.id)).toEqual([
      'a',
      'c',
    ])
  })

  test('a failure mid-cells keeps what this run already wrote, invalid ones included', () => {
    const pending = [job('a'), job('b'), job('c')]
    expect(jobsToDegrade(pending, new Set(['a']), () => false).map((j) => j.id)).toEqual(['b', 'c'])
  })
})

describe('hostFailureReason', () => {
  test('names the stage and keeps the first line of the message only', () => {
    expect(hostFailureReason('explore', 'click: Timeout 5000ms exceeded.\nCall log: …')).toBe(
      'host did not capture (failed at explore): click: Timeout 5000ms exceeded.'
    )
  })
})
