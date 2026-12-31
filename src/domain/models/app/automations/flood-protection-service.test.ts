/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  floodApprovalMessage,
  floodPlanOf,
  isHoldableStart,
  judgeStart,
} from './flood-protection-service'

describe('floodPlanOf', () => {
  test('no flood protection is no plan', () => {
    expect(floodPlanOf({})).toBeUndefined()
    expect(floodPlanOf({ concurrency: {} })).toBeUndefined()
  })

  test('the window defaults to sixty seconds', () => {
    expect(floodPlanOf({ concurrency: { floodProtection: { runs: 3 } } })).toEqual({
      runs: 3,
      windowMs: 60_000,
      approvers: undefined,
    })
    expect(
      floodPlanOf({
        concurrency: { floodProtection: { runs: 3, withinSeconds: 10, approvers: 'all-admins' } },
      })
    ).toEqual({ runs: 3, windowMs: 10_000, approvers: 'all-admins' })
  })
})

describe('isHoldableStart', () => {
  const start = { triggerType: 'webhook', startedByHand: false, callDepth: 0, continuation: false }

  test('a webhook, schedule, record event or form start may be held', () => {
    for (const triggerType of ['webhook', 'cron', 'record-created', 'form-submission']) {
      expect(isHoldableStart({ ...start, triggerType })).toBe(true)
    }
  })

  test('a start by hand, a call and a continuation are never held', () => {
    expect(isHoldableStart({ ...start, startedByHand: true })).toBe(false)
    expect(isHoldableStart({ ...start, callDepth: 1 })).toBe(false)
    expect(isHoldableStart({ ...start, continuation: true })).toBe(false)
    expect(isHoldableStart({ ...start, triggerType: 'manual' })).toBe(false)
    expect(isHoldableStart({ ...start, triggerType: 'automation-call' })).toBe(false)
  })
})

describe('judgeStart', () => {
  const plan = { runs: 3, windowMs: 60_000, approvers: undefined }

  test('below the threshold the start runs', () => {
    expect(judgeStart(plan, { started: 2, held: 0 })).toEqual({ kind: 'run' })
  })

  test('at the threshold it is held, opening a burst when none was held before', () => {
    expect(judgeStart(plan, { started: 3, held: 0 })).toEqual({ kind: 'hold', opensBurst: true })
    expect(judgeStart(plan, { started: 4, held: 1 })).toEqual({ kind: 'hold', opensBurst: false })
  })
})

test('the approval message names the automation', () => {
  expect(floodApprovalMessage('file-lead')).toBe('Release the held runs of file-lead?')
})
