/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  depthsOf,
  SELF_DISPATCH_ENV_KEY,
  selfDispatchMark,
  selfDispatchRecordEventDepth,
} from './app-self-dispatch'

const envWith = (mark: unknown) => ({ [SELF_DISPATCH_ENV_KEY]: mark })

describe('selfDispatchMark', () => {
  test('an outside request carries no mark, whatever its env holds under string keys', () => {
    expect(selfDispatchMark(undefined)).toBeUndefined()
    expect(selfDispatchMark({})).toBeUndefined()
    expect(
      selfDispatchMark({ 'x-sovrium-call-depth': 0, 'x-sovrium-record-event-depth': 4 })
    ).toBeUndefined()
  })

  test('reads the call depth and the record-event depth the process set', () => {
    expect(selfDispatchMark(envWith({ callDepth: 3, recordEventDepth: 2 }))).toEqual({
      callDepth: 3,
      recordEventDepth: 2,
    })
  })

  test('reads the run of the message that led to the asking run, and nothing else in its place', () => {
    expect(selfDispatchMark(envWith({ callDepth: 0, messageRunId: 'run-1' }))?.messageRunId).toBe(
      'run-1'
    )
    expect(selfDispatchMark(envWith({ callDepth: 0, messageRunId: 7 }))?.messageRunId).toBe(
      undefined
    )
  })

  test('refuses a mark whose call depth is not a whole number of zero or more', () => {
    expect(selfDispatchMark(envWith({ callDepth: '1' }))).toBeUndefined()
    expect(selfDispatchMark(envWith({ callDepth: -1 }))).toBeUndefined()
    expect(selfDispatchMark(envWith({ callDepth: 1.5 }))).toBeUndefined()
    expect(selfDispatchMark(envWith({ callDepth: Number.NaN }))).toBeUndefined()
  })

  test('reads an absent, negative, fractional or non-number record-event depth as 0', () => {
    for (const recordEventDepth of [undefined, -1, 2.5, '4', Number.POSITIVE_INFINITY, null]) {
      expect(selfDispatchRecordEventDepth(envWith({ callDepth: 1, recordEventDepth }))).toBe(0)
    }
  })

  test('an outside request has no record-event depth', () => {
    expect(selfDispatchRecordEventDepth({})).toBeUndefined()
  })
})

const markOf = (handed: unknown) => selfDispatchMark(envWith({ callDepth: 1, handed }))

describe('the values a mark hands on', () => {
  test('reads a list of strings, and nothing for an empty, mixed or absent one', () => {
    expect(markOf(['cs_live_one'])?.handed).toEqual(['cs_live_one'])
    expect(markOf([])?.handed).toBeUndefined()
    expect(markOf(['cs_live_one', 7])?.handed).toBeUndefined()
    expect(markOf(undefined)?.handed).toBeUndefined()
  })
})

describe('depthsOf', () => {
  test('carries both depths of a mark, and nothing for an outside request', () => {
    expect(depthsOf(undefined)).toBeUndefined()
    expect(depthsOf({ callDepth: 2, recordEventDepth: 4 })).toEqual({
      callDepth: 2,
      recordEventDepth: 4,
    })
    expect(depthsOf({ callDepth: 2 })).toEqual({ callDepth: 2, recordEventDepth: 0 })
  })
})
