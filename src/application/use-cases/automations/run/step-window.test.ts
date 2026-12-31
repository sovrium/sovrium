/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { stepWindowColumns } from './step-window'

const RUN_START = new Date('2020-01-01T00:00:00.000Z')
const RUN_END = new Date('2020-01-01T00:00:10.000Z')
const TIMED = { startedAt: '2026-10-21T09:00:02.000Z', completedAt: '2026-10-21T09:00:05.000Z' }

/** A pinned timeline: the real instants moved back by a fixed offset. */
const OFFSET_MS = Date.parse('2026-10-21T09:00:00.000Z') - Date.parse('2020-01-01T00:00:00.000Z')
const pinned = (at: Readonly<Date>): Readonly<Date> => new Date(at.getTime() - OFFSET_MS)

describe('stepWindowColumns', () => {
  test('a timed step keeps its own window when no timeline shift applies', () => {
    expect(stepWindowColumns(TIMED, RUN_START, RUN_END)).toEqual({
      startedAt: new Date(TIMED.startedAt),
      completedAt: new Date(TIMED.completedAt),
    })
  })

  test('a timed step is moved onto the run timeline, so it stays inside its run', () => {
    const window = stepWindowColumns(TIMED, RUN_START, RUN_END, pinned)
    expect(window).toEqual({
      startedAt: new Date('2020-01-01T00:00:02.000Z'),
      completedAt: new Date('2020-01-01T00:00:05.000Z'),
    })
    expect(window.startedAt.getTime()).toBeGreaterThanOrEqual(RUN_START.getTime())
    expect(window.completedAt.getTime()).toBeLessThanOrEqual(RUN_END.getTime())
  })

  test('an untimed step takes the run window as given, never shifted twice', () => {
    expect(stepWindowColumns({}, RUN_START, RUN_END, pinned)).toEqual({
      startedAt: RUN_START,
      completedAt: RUN_END,
    })
  })
})
