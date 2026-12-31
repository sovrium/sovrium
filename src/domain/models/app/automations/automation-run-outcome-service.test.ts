/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  EMPTY_HOLD_BACK,
  HOLD_BACK_MAX_AUTOMATIONS,
  INTERRUPTED_RUN_ERROR,
  countInterruptedRuns,
  decideHoldBack,
  firstRecoveryAfter,
  groupHeldBackFailures,
  mergeRollupGroups,
  takeHeldBack,
  type HoldBackState,
  isFailureStreak,
  isFinalFailureStatus,
  lastFailures,
  qualifiesForImmediateAlert,
  recordRunSuccess,
  rollupErrorLine,
  runFailureKindOf,
  selectHeldBackFailures,
  type FinalFailure,
} from './automation-run-outcome-service'

const at = (minutes: number): Date => new Date(Date.UTC(2026, 8, 24, 10, 0) + minutes * 60_000)

const failure = (
  id: string,
  automationName: string,
  minutes: number,
  error: string | null = 'HTTP 500'
): FinalFailure => ({ id, automationName, completedAt: at(minutes), error })

describe('lastFailures', () => {
  test('answers the last held-back failure of each automation, one of two at the same instant', () => {
    const held = [
      failure('a2', 'billing', 5),
      failure('a1', 'billing', 1),
      failure('b1', 'orders', 2),
      failure('b2', 'orders', 2),
    ]
    expect(lastFailures(held).map(({ id }) => id)).toEqual(['a2', 'b2'])
    expect(lastFailures([])).toEqual([])
  })

  test('answers the failure whose error the roll-up tells', () => {
    const held = [
      failure('b1', 'orders', 2, 'first'),
      failure('b2', 'orders', 2, 'second'),
      failure('b0', 'orders', 1, 'zero'),
    ]
    const told = groupHeldBackFailures(held).map(({ lastError }) => lastError)
    expect(lastFailures(held).map(({ error }) => error)).toEqual(told)
  })
})

describe('isFinalFailureStatus', () => {
  test('failed, exhausted and timed-out are final failures', () => {
    expect(['failed', 'exhausted', 'timed-out'].every(isFinalFailureStatus)).toBe(true)
  })

  test('completed, skipped and in-flight statuses are not', () => {
    expect(['completed', 'skipped', 'running', 'waiting-approval'].some(isFinalFailureStatus)).toBe(
      false
    )
  })
})

describe('qualifiesForImmediateAlert', () => {
  test('the first failure of an automation is emailed at once', () => {
    const first = failure('a', 'sync', 0)
    expect(qualifiesForImmediateAlert(first, [first])).toBe(true)
  })

  test('a failure within the hour after another of the same automation is held back', () => {
    const all = [failure('a', 'sync', 0), failure('b', 'sync', 30)]
    expect(qualifiesForImmediateAlert(all[1]!, all)).toBe(false)
  })

  test('a failure more than an hour after the previous one is emailed again', () => {
    const all = [failure('a', 'sync', 0), failure('b', 'sync', 61)]
    expect(qualifiesForImmediateAlert(all[1]!, all)).toBe(true)
  })

  test('another automation failing does not hold a failure back', () => {
    const all = [failure('a', 'other', 0), failure('b', 'sync', 5)]
    expect(qualifiesForImmediateAlert(all[1]!, all)).toBe(true)
  })

  test('a failure completed after this one does not hold it back', () => {
    const all = [failure('a', 'sync', 10), failure('b', 'sync', 20)]
    expect(qualifiesForImmediateAlert(all[0]!, all)).toBe(true)
  })
})

describe('selectHeldBackFailures', () => {
  test('keeps only the held-back failures inside the window', () => {
    const all = [
      failure('a', 'sync', -70),
      failure('b', 'sync', -30),
      failure('c', 'sync', 10),
      failure('d', 'sync', 50),
      failure('e', 'solo', 20),
    ]
    const held = selectHeldBackFailures(all, at(0), at(60)).map((entry) => entry.id)
    expect(held).toEqual(['c', 'd'])
  })

  test('an interrupted run is never held back', () => {
    const all = [failure('a', 'sync', 0), failure('b', 'sync', 5, INTERRUPTED_RUN_ERROR)]
    expect(selectHeldBackFailures(all, at(0), at(60))).toEqual([])
  })
})

describe('rollupErrorLine', () => {
  test('keeps the first line only', () => {
    expect(rollupErrorLine('HTTP 500\nstack trace')).toBe('HTTP 500')
  })

  test('caps a long line at 200 characters', () => {
    const line = rollupErrorLine('x'.repeat(500))
    expect(line).toHaveLength(200)
    expect(line.endsWith('…')).toBe(true)
  })

  test('says so when no error was recorded', () => {
    expect(rollupErrorLine(null)).toBe('No error message was recorded.')
  })
})

describe('groupHeldBackFailures', () => {
  test('counts per automation and keeps the latest error, sorted by name', () => {
    const groups = groupHeldBackFailures([
      failure('a', 'sync', 10, 'first'),
      failure('b', 'sync', 20, 'second'),
      failure('c', 'export', 15, 'only'),
    ])
    expect(
      groups.map(({ name, extraFailures, lastError }) => ({ name, extraFailures, lastError }))
    ).toEqual([
      { name: 'export', extraFailures: 1, lastError: 'only' },
      { name: 'sync', extraFailures: 2, lastError: 'second' },
    ])
  })
})

describe('isFailureStreak', () => {
  test('N final failures in a row are a streak', () => {
    expect(isFailureStreak(['failed', 'exhausted', 'timed-out'], 3)).toBe(true)
  })

  test('fewer runs than the threshold are not a streak yet', () => {
    expect(isFailureStreak(['failed', 'failed'], 3)).toBe(false)
  })

  test('a success among the latest N breaks the streak', () => {
    expect(isFailureStreak(['failed', 'completed', 'failed', 'failed'], 3)).toBe(false)
  })

  test('only the latest N runs count', () => {
    expect(isFailureStreak(['failed', 'failed', 'failed', 'completed'], 3)).toBe(true)
  })
})

describe('runFailureKindOf', () => {
  test('a failed run with a recorded defect is the engine’s fault', () => {
    expect(runFailureKindOf('failed', true)).toBe('defect')
  })

  test('every final failure without a defect failed on its own step', () => {
    expect(runFailureKindOf('failed', false)).toBe('step')
    expect(runFailureKindOf('exhausted', false)).toBe('step')
    expect(runFailureKindOf('timed-out', false)).toBe('step')
  })

  test('a run that did not fail for good has no failure kind', () => {
    expect(runFailureKindOf('completed', false)).toBeUndefined()
    expect(runFailureKindOf('running', true)).toBeUndefined()
    expect(runFailureKindOf(null, true)).toBeUndefined()
  })
})

/** Run `failures` through the hold-back in order, as unrecorded or recorded. */
const decideAll = (
  failures: readonly FinalFailure[],
  historyOf: (failure: FinalFailure, index: number) => readonly FinalFailure[] | undefined
): { readonly decisions: readonly string[]; readonly state: HoldBackState } =>
  failures.reduce<{ readonly decisions: readonly string[]; readonly state: HoldBackState }>(
    (acc, item, index) => {
      const next = decideHoldBack(acc.state, item, historyOf(item, index))
      return { decisions: [...acc.decisions, next.decision], state: next.state }
    },
    { decisions: [], state: EMPTY_HOLD_BACK }
  )

describe('decideHoldBack', () => {
  const burst = [0, 1, 2, 3, 4].map((minutes) =>
    failure(`r${minutes}`, 'payout-sync', minutes, `HTTP 500 #${minutes}`)
  )

  test('an unwritable history sends one immediate alert, then holds the rest back', () => {
    const { decisions, state } = decideAll(burst, () => [])
    expect(decisions).toEqual(['immediate', 'held', 'held', 'held', 'held'])
    expect(state.entries.get('payout-sync')?.held).toEqual({
      extraFailures: 4,
      lastError: 'HTTP 500 #4',
      lastFailedAt: at(4),
    })
  })

  test('an unreadable history behaves the same', () => {
    expect(decideAll(burst, () => undefined).decisions).toEqual([
      'immediate',
      'held',
      'held',
      'held',
      'held',
    ])
  })

  test('a recorded failure is decided by the history alone, and never counted in memory', () => {
    const { decisions, state } = decideAll(burst, (_item, index) => burst.slice(0, index + 1))
    expect(decisions).toEqual(['immediate', 'held', 'held', 'held', 'held'])
    expect(state.entries.get('payout-sync')?.held).toBeUndefined()
  })

  test('an hour after the last alert, the next unrecorded failure is emailed again', () => {
    const later = [failure('a', 'payout-sync', 0), failure('b', 'payout-sync', 61)]
    expect(decideAll(later, () => []).decisions).toEqual(['immediate', 'immediate'])
  })

  test('an earlier recorded failure of the hour holds back an unrecorded one', () => {
    const recorded = failure('a', 'payout-sync', 0)
    const unrecorded = failure('b', 'payout-sync', 5)
    expect(decideHoldBack(EMPTY_HOLD_BACK, unrecorded, [recorded]).decision).toBe('held')
  })

  test('past the cap, an untracked automation is held in the overflow instead of emailed', () => {
    const full = Array.from({ length: HOLD_BACK_MAX_AUTOMATIONS }, (_, index) =>
      failure(`f${index}`, `automation-${index}`, 0)
    )
    const { state } = decideAll(full, () => [])
    const next = decideHoldBack(state, failure('x', 'one-too-many', 1, 'boom'), [])
    expect(next.decision).toBe('held')
    expect(next.state.entries.size).toBe(HOLD_BACK_MAX_AUTOMATIONS)
    expect(next.state.overflow).toEqual({
      extraFailures: 1,
      lastError: 'boom',
      lastFailedAt: at(1),
    })
  })

  test('entries whose window has closed and that hold nothing make room again', () => {
    const full = Array.from({ length: HOLD_BACK_MAX_AUTOMATIONS }, (_, index) =>
      failure(`f${index}`, `automation-${index}`, 0)
    )
    const { state } = decideAll(full, () => [])
    expect(decideHoldBack(state, failure('x', 'newcomer', 120), []).decision).toBe('immediate')
  })
})

describe('takeHeldBack', () => {
  test('takes the counted failures once and keeps the alert instants', () => {
    const { state } = decideAll(
      [failure('a', 'b-sync', 0), failure('b', 'b-sync', 1), failure('c', 'a-sync', 2)],
      () => []
    )
    const taken = takeHeldBack(state)
    expect(taken.groups).toEqual([
      { name: 'b-sync', extraFailures: 1, lastError: 'HTTP 500', lastFailedAt: at(1) },
    ])
    expect(takeHeldBack(taken.state).groups).toEqual([])
    expect(decideHoldBack(taken.state, failure('d', 'b-sync', 3), []).decision).toBe('held')
  })
})

describe('countInterruptedRuns', () => {
  test('counts the closed runs per automation, sorted by name', () => {
    const closed = ['order-fulfilment', 'loyalty-points', 'order-fulfilment', 'order-fulfilment']
    expect(countInterruptedRuns(closed.map((automationName) => ({ automationName })))).toEqual([
      { name: 'loyalty-points', runs: 1 },
      { name: 'order-fulfilment', runs: 3 },
    ])
  })

  test('a sweep that closed nothing counts nothing', () => {
    expect(countInterruptedRuns([])).toEqual([])
  })
})

describe('mergeRollupGroups', () => {
  test('sums one automation across both sources and keeps the latest error', () => {
    const merged = mergeRollupGroups(
      [{ name: 'sync', extraFailures: 2, lastError: 'old', lastFailedAt: at(1) }],
      [
        { name: 'sync', extraFailures: 3, lastError: 'new', lastFailedAt: at(5) },
        { name: 'alpha', extraFailures: 1, lastError: 'x', lastFailedAt: at(2) },
      ]
    )
    expect(merged).toEqual([
      { name: 'alpha', extraFailures: 1, lastError: 'x', lastFailedAt: at(2) },
      { name: 'sync', extraFailures: 5, lastError: 'new', lastFailedAt: at(5) },
    ])
  })
})

describe('alerted runs', () => {
  test('a failure emailed at once is named among the alerted runs a roll-up skips', () => {
    const { state } = decideAll(
      [failure('a', 'carrier-sync', 0), failure('b', 'carrier-sync', 1)],
      () => []
    )
    const taken = takeHeldBack(state)
    expect([...taken.alerted]).toEqual(['a'])
    expect(takeHeldBack(taken.state).alerted.has('a')).toBe(true)
  })

  test('an alert older than an hour is forgotten', () => {
    const { state } = decideAll(
      [failure('a', 'carrier-sync', 0), failure('b', 'other-sync', 61)],
      () => []
    )
    expect([...takeHeldBack(state).alerted]).toEqual(['b'])
  })
})

describe('recordRunSuccess and firstRecoveryAfter', () => {
  test('keeps the first success since the last failure, and a failure clears it', () => {
    const first = recordRunSuccess(EMPTY_HOLD_BACK, 'stock-sync', at(10))
    const second = recordRunSuccess(first, 'stock-sync', at(12))
    expect(second.recoveries.get('stock-sync')).toEqual(at(10))
    const failed = decideHoldBack(second, failure('x', 'stock-sync', 13), []).state
    expect(failed.recoveries.has('stock-sync')).toBe(false)
    expect(recordRunSuccess(failed, 'stock-sync', at(14)).recoveries.get('stock-sync')).toEqual(
      at(14)
    )
  })

  test('the recovery is the earliest success after the last failure, from either source', () => {
    expect(firstRecoveryAfter(at(5), [at(9), at(7)])).toEqual(at(7))
    expect(firstRecoveryAfter(at(5), [undefined, at(8)])).toEqual(at(8))
    expect(firstRecoveryAfter(at(5), [at(4), undefined])).toBeUndefined()
  })
})
