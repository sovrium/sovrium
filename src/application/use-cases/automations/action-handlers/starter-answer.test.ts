/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { clientErrorOf } from '../run/step-record'
import { isShownToStarter } from './starter-answer'

describe('isShownToStarter', () => {
  test('is true for a run a person started by hand', () => {
    expect(isShownToStarter({ startedByHand: true })).toBe(true)
  })

  test('is true for a press the system runs, in an app with no sign-in', () => {
    expect(isShownToStarter({ shownToPresser: true })).toBe(true)
  })

  test('is false for a run nobody started', () => {
    expect(isShownToStarter({})).toBe(false)
    expect(isShownToStarter(undefined)).toBe(false)
  })
})

describe('the error a starter reads for a value another record holds', () => {
  const refused = {
    status: 'failure',
    error: 'Failed to create record',
    refusedWrite: { unique: true },
  } as const
  const run = { name: 'join', id: 'automation-1' }

  test('is any refused write, to a person and to whoever pressed with no sign-in', () => {
    for (const starter of [{ startedByHand: true }, { shownToPresser: true }] as const) {
      expect(clientErrorOf(refused, { automation: { ...run, ...starter } })).toEqual({
        clientError: 'Resource not found',
      })
    }
  })

  test('is not set for a run nobody started', () => {
    expect(clientErrorOf(refused, { automation: run })).toEqual({})
  })
})
