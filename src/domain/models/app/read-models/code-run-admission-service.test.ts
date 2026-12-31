/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  abandonCodeRun,
  arriveCodeRun,
  EMPTY_ADMISSION,
  releaseCodeRun,
  type CodeRunAdmissionState,
  type CodeRunArrival,
  type CodeRunCaller,
} from './code-run-admission-service'

const visitor = (address: string): CodeRunCaller => ({ key: `ip:${address}`, visitor: true })
const member = (id: string): CodeRunCaller => ({ key: `user:${id}`, visitor: false })

/** Arrive each run in turn, answering each outcome and the state after the last. */
const arriveAll = (
  slots: number,
  callers: readonly CodeRunCaller[],
  from: CodeRunAdmissionState = EMPTY_ADMISSION
): { readonly outcomes: readonly CodeRunArrival[]; readonly state: CodeRunAdmissionState } =>
  callers.reduce<{ outcomes: readonly CodeRunArrival[]; state: CodeRunAdmissionState }>(
    (acc, caller, index) => {
      const next = arriveCodeRun(acc.state, { id: `run-${String(index)}`, caller }, slots)
      return { outcomes: [...acc.outcomes, next.outcome], state: next.state }
    },
    { outcomes: [], state: from }
  )

describe('the admission of code runs', () => {
  test('runs up to the slots, then queues up to four per slot, then answers busy', () => {
    const callers = Array.from({ length: 6 }, (_, index) => member(String(index)))
    const { outcomes } = arriveAll(1, callers)
    expect(outcomes).toEqual(['run', 'wait', 'wait', 'wait', 'wait', 'busy'])
  })

  test("refuses one caller past her share at once: four for an account, two for a visitor's address", () => {
    expect(
      arriveAll(
        8,
        Array.from({ length: 5 }, () => member('ada'))
      ).outcomes
    ).toEqual(['run', 'run', 'run', 'run', 'share'])
    expect(
      arriveAll(
        8,
        Array.from({ length: 3 }, () => visitor('203.0.113.7'))
      ).outcomes
    ).toEqual(['run', 'run', 'share'])
  })

  test('counts a waiting run against its caller share too', () => {
    const { outcomes } = arriveAll(1, [member('max'), visitor('a'), visitor('a'), visitor('a')])
    expect(outcomes).toEqual(['run', 'wait', 'wait', 'share'])
  })

  test('lets visitors together hold at most half the slots, rounded up, while a member takes any free slot', () => {
    // Four slots: visitors from three addresses start two runs, the third waits
    const visitors = arriveAll(4, [visitor('a'), visitor('b'), visitor('c')])
    expect(visitors.outcomes).toEqual(['run', 'run', 'wait'])

    // A member arriving after them starts at once, past the waiting visitor
    const members = arriveAll(4, [member('ada'), member('max')], visitors.state)
    expect(members.outcomes).toEqual(['run', 'run'])

    // Three slots: half rounded up is two
    expect(arriveAll(3, [visitor('a'), visitor('b'), visitor('c')]).outcomes).toEqual([
      'run',
      'run',
      'wait',
    ])
  })

  test("keeps visitors to half the queue, so a member's run can still wait", () => {
    const visitors = Array.from({ length: 4 }, (_, index) => visitor(String(index)))
    const { state, outcomes } = arriveAll(1, [member('ada'), ...visitors])
    expect(outcomes).toEqual(['run', 'wait', 'wait', 'busy', 'busy'])
    expect(arriveAll(1, [member('max')], state).outcomes).toEqual(['wait'])
  })

  test('starts the oldest waiting run that may start when a slot frees, a member past a stuck visitor', () => {
    const { state } = arriveAll(2, [visitor('a'), member('ada'), visitor('b'), member('max')])
    expect(state.waiting.map((holder) => holder.id)).toEqual(['run-2', 'run-3'])

    // The member's slot frees: the waiting visitor may not start (one visitor already runs), the member may
    const released = releaseCodeRun(state, 'run-1', 2)
    expect(released.started).toEqual(['run-3'])

    // The running visitor's slot frees: the waiting visitor starts
    expect(releaseCodeRun(released.state, 'run-0', 2).started).toEqual(['run-2'])
  })

  test('takes a waiting run out of the queue when it gives up, and lets one started meanwhile go ahead', () => {
    const { state } = arriveAll(1, [member('ada'), member('max')])
    const gaveUp = abandonCodeRun(state, 'run-1')
    expect(gaveUp.started).toBe(false)
    expect(gaveUp.state.waiting).toEqual([])

    const startedMeanwhile = releaseCodeRun(state, 'run-0', 1)
    expect(abandonCodeRun(startedMeanwhile.state, 'run-1').started).toBe(true)
  })
})
