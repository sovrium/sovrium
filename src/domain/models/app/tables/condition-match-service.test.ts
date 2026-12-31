/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  matchesConditionOperators,
  isPartDrawnOn,
  offeredOn,
  PRESENCE_FLAG_PREFIX,
  satisfiesFieldCondition,
} from './condition-match-service'
import type { FieldCondition } from './condition-operators'

describe('satisfiesFieldCondition', () => {
  test('reads a checkbox literal against a boolean value', () => {
    expect(satisfiesFieldCondition({ field: 'ok', eq: false }, { ok: false })).toBe(true)
    expect(satisfiesFieldCondition({ field: 'ok', eq: false }, { ok: true })).toBe(false)
  })

  test('an absent condition is met', () => {
    expect(satisfiesFieldCondition(undefined, {})).toBe(true)
  })
})

const field = '_writeOnly.key'
const holding = (flag: unknown) => ({ id: 1, _writeOnly: { key: flag } })

describe('satisfiesFieldCondition on a presence flag', () => {
  test('a flag that is true matches eq: true, not neq: true', () => {
    expect(satisfiesFieldCondition({ field, eq: true }, holding(true))).toBe(true)
    expect(satisfiesFieldCondition({ field, neq: true }, holding(true))).toBe(false)
  })

  test('a flag that is false matches eq: false and neq: true', () => {
    expect(satisfiesFieldCondition({ field, eq: false }, holding(false))).toBe(true)
    expect(satisfiesFieldCondition({ field, neq: true }, holding(false))).toBe(true)
  })

  test('an absent flag matches under no operator', () => {
    const conditions = [
      { field, eq: true },
      { field, eq: false },
      { field, neq: true },
      { field, in: [true] },
      { field, notIn: [true] },
      { field, isEmpty: true },
      { field, isNotEmpty: true },
      { field, contains: 't' },
      { field, gt: 0 },
      { field, lte: 1 },
    ] as const
    const records = [
      {},
      { _writeOnly: {} },
      { _writeOnly: { other: true } },
      { [field]: undefined },
    ]
    conditions.forEach((condition) =>
      records.forEach((record) => expect(satisfiesFieldCondition(condition, record)).toBe(false))
    )
  })

  test('a non-boolean flag is no flag', () => {
    expect(satisfiesFieldCondition({ field, eq: 'true' }, holding('true'))).toBe(false)
    expect(satisfiesFieldCondition({ field, isNotEmpty: true }, holding(1))).toBe(false)
    expect(satisfiesFieldCondition({ field, isEmpty: true }, holding(null))).toBe(false)
  })

  test('a flag already read to its own key is used as it is', () => {
    expect(satisfiesFieldCondition({ field, eq: true }, { [field]: true })).toBe(true)
    expect(satisfiesFieldCondition({ field, neq: true }, { [field]: false })).toBe(true)
  })

  test('a field that names no flag reads as before', () => {
    expect(satisfiesFieldCondition({ field: 'note', isEmpty: true }, {})).toBe(true)
    expect(satisfiesFieldCondition({ field: 'note', neq: 'x' }, { note: undefined })).toBe(true)
    expect(satisfiesFieldCondition({ field: 'note', eq: 'x' }, { note: 'x' })).toBe(true)
  })
})

describe('matchesConditionOperators', () => {
  test('ANDs every operator given', () => {
    expect(matchesConditionOperators({ gte: 2, lt: 5 }, 3)).toBe(true)
    expect(matchesConditionOperators({ gte: 2, lt: 5 }, 7)).toBe(false)
  })
})

describe('PRESENCE_FLAG_PREFIX', () => {
  test('names the flag block, so the field name follows the dot', () => {
    expect(PRESENCE_FLAG_PREFIX).toBe('_writeOnly.')
    expect(
      satisfiesFieldCondition(
        { field: `${PRESENCE_FLAG_PREFIX}api_key`, eq: true },
        { _writeOnly: { api_key: true } }
      )
    ).toBe(true)
  })
})

describe('offeredOn', () => {
  test('never offers an action whose condition names a field the record does not carry', () => {
    for (const condition of [
      { field: 'priority', eq: 'urgent' },
      { field: 'priority', isEmpty: true },
      { field: 'priority', neq: 'urgent' },
      { field: 'priority', notIn: ['urgent'] },
    ]) {
      expect(offeredOn(condition as never, { id: 1, subject: 'Printer jam' })).toBe(false)
    }
  })

  test('judges a field the record carries as the matcher does, an empty value included', () => {
    expect(offeredOn({ field: 'priority', isEmpty: true } as never, { priority: null })).toBe(true)
    expect(offeredOn({ field: 'priority', eq: 'urgent' } as never, { priority: 'urgent' })).toBe(
      true
    )
    expect(offeredOn(undefined, {})).toBe(true)
  })
})

describe('isPartDrawnOn', () => {
  const ABSENT = { id: 1, client: 'Atelier Perrin' }
  const EMPTY = { ...ABSENT, profit: null }
  const HELD = { ...ABSENT, profit: 700 }

  /** Whether the part is drawn on a record without the field, on one holding none, on one holding 700. */
  const drawnOn = (operators: object, marked: boolean) => {
    const record = { field: 'profit', ...operators } as FieldCondition
    const part = { visibility: { record }, ...(marked && { _onlyWhereCarried: [record] }) }
    return [ABSENT, EMPTY, HELD].map((held) => isPartDrawnOn(part, held))
  }

  const OPERATORS: readonly (readonly [string, object, readonly boolean[]])[] = [
    ['eq', { eq: 700 }, [false, false, true]],
    ['neq', { neq: 12 }, [true, true, true]],
    ['in', { in: [700] }, [false, false, true]],
    ['notIn', { notIn: [12] }, [true, true, true]],
    ['isEmpty', { isEmpty: true }, [true, true, false]],
    ['isNotEmpty', { isNotEmpty: true }, [false, false, true]],
    ['contains', { contains: '70' }, [false, false, true]],
    ['gt', { gt: 500 }, [false, false, true]],
    ['gte', { gte: 700 }, [false, false, true]],
    ['lt', { lt: 900 }, [false, true, true]],
    ['lte', { lte: 700 }, [false, true, true]],
  ]

  test.each(OPERATORS)('reads %s as written on a part without a mark', (_name, given, drawn) => {
    expect(drawnOn(given, false)).toEqual([...drawn])
  })

  test.each(OPERATORS)('never holds %s of a marked part without the field', (_n, given, drawn) => {
    expect(drawnOn(given, true)).toEqual([false, ...drawn.slice(1)])
  })

  test('draws a part under no condition on every record', () => {
    expect([ABSENT, HELD].map((record) => isPartDrawnOn({}, record))).toEqual([true, true])
  })

  test('holds a marked part to the conditions of its mark beside its own', () => {
    const record: FieldCondition = { field: 'created_at', isEmpty: true }
    const part = { visibility: { record }, _onlyWhereCarried: [{ field: 'profit', gt: 500 }] }
    expect([ABSENT, EMPTY, HELD].map((held) => isPartDrawnOn(part, held))).toEqual([
      false,
      false,
      true,
    ])
  })
})
