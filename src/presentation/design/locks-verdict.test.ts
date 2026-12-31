/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { deleteLocked, lockedOnRecord, nextValuesOf, recordLocked } from './locks-verdict'

const MESSAGE = 'A fulfilled order keeps its amount.'

describe('lockedOnRecord', () => {
  test('a named field reads as locked with its reason', () => {
    const record = { amount: 75, _locks: { fields: ['amount'], reasons: { amount: MESSAGE } } }
    expect(lockedOnRecord(record, 'amount')).toEqual({ reason: MESSAGE })
    expect(lockedOnRecord(record, 'customer')).toBeUndefined()
  })

  test("'*' locks every field with the whole-record reason", () => {
    const record = { _locks: { fields: '*', reasons: { '*': MESSAGE } } }
    expect(lockedOnRecord(record, 'anything')).toEqual({ reason: MESSAGE })
  })

  test('a lock without a message has no reason', () => {
    expect(lockedOnRecord({ _locks: { fields: ['amount'] } }, 'amount')).toEqual({
      reason: undefined,
    })
  })

  test('no block, or a malformed one, locks nothing', () => {
    expect(lockedOnRecord(undefined, 'amount')).toBeUndefined()
    expect(lockedOnRecord({ amount: 1 }, 'amount')).toBeUndefined()
    expect(lockedOnRecord({ _locks: 'x' }, 'amount')).toBeUndefined()
    expect(lockedOnRecord({ _locks: { fields: 'amount' } }, 'amount')).toBeUndefined()
  })
})

describe('nextValuesOf', () => {
  test('reads the moves a transition allows, keeping only text', () => {
    const record = { status: 'open', _locks: { fields: [], next: { status: ['packed', 3] } } }
    expect(nextValuesOf(record, 'status')).toEqual(['packed'])
  })

  test('is undefined for a field no transition governs', () => {
    expect(nextValuesOf({ _locks: { fields: [], next: {} } }, 'status')).toBeUndefined()
    expect(nextValuesOf({}, 'status')).toBeUndefined()
  })
})

describe('deleteLocked', () => {
  test('a delete lock reads with its reason', () => {
    const record = { _locks: { fields: [], delete: true, deleteReason: MESSAGE } }
    expect(deleteLocked(record)).toEqual({ reason: MESSAGE })
  })

  test('a record without a delete lock may be deleted', () => {
    expect(deleteLocked({ _locks: { fields: ['amount'] } })).toBeUndefined()
    expect(deleteLocked({ amount: 75 })).toBeUndefined()
    expect(deleteLocked(undefined)).toBeUndefined()
  })
})

describe('recordLocked', () => {
  test("'*' closes the record with the whole-record reason", () => {
    expect(recordLocked({ _locks: { fields: '*', reasons: { '*': MESSAGE } } })).toEqual({
      reason: MESSAGE,
    })
  })

  test('a lock naming fields does not close the record', () => {
    expect(recordLocked({ _locks: { fields: ['amount'] } })).toBeUndefined()
    expect(recordLocked(undefined)).toBeUndefined()
  })
})
