/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
import { describe, expect, test } from 'bun:test'
import {
  FormulaRefusal,
  PRECEDENCE,
  atom,
  branchType,
  caseWhen,
  concatAll,
  integerArgument,
  sqlNumber,
  sqlString,
  truthy,
  typed,
  wrap,
} from './emit-primitives-service'

const refusalOf = (run: () => unknown): FormulaRefusal | undefined => {
  try {
    run()
    return undefined
  } catch (error) {
    return error instanceof FormulaRefusal ? error : undefined
  }
}

describe('literals', () => {
  test('a text literal doubles its quotes and marks the empty string', () => {
    expect(sqlString("it's").sql).toBe("'it''s'")
    expect(sqlString('').emptyText).toBe(true)
  })

  test('a negative number is parenthesised so no operator precedes it directly', () => {
    expect(sqlNumber(-2).sql).toBe('(-2)')
    expect(sqlNumber(0.5).sql).toBe('0.5')
  })
})

describe('wrap', () => {
  test('parenthesises a piece that binds looser than its parent', () => {
    const sum = { ...atom('a + b', 'number'), precedence: PRECEDENCE.add }
    expect(wrap(sum, PRECEDENCE.multiply)).toBe('(a + b)')
    expect(wrap(sum, PRECEDENCE.compare)).toBe('a + b')
  })
})

describe('truthy', () => {
  test('reads each type the way the sources do', () => {
    expect(truthy(atom('done', 'boolean')).sql).toBe('done')
    expect(truthy(atom('n', 'number')).sql).toBe('COALESCE(n, 0) <> 0')
    expect(truthy(atom('t', 'text')).sql).toBe("COALESCE(t, '') <> ''")
    expect(truthy(atom('d', 'date')).sql).toBe('d IS NOT NULL')
    expect(truthy(atom('NULL', 'null')).sql).toBe('FALSE')
  })

  test('refuses a value of unknown type', () => {
    expect(refusalOf(() => truthy(atom('tags', 'unknown')))?.outcome).toBe('unsupported')
  })
})

describe('concatAll', () => {
  test('never lets a blank operand blank the whole text', () => {
    expect(concatAll([atom('a', 'text'), sqlString('-'), atom('n', 'number')]).sql).toBe(
      "COALESCE(a, '') || '-' || COALESCE(CAST(n AS TEXT), '')"
    )
  })

  test('notes that a number is printed by the database', () => {
    expect(concatAll([atom('a', 'text'), atom('n', 'number')]).notes).toHaveLength(1)
  })

  test('refuses a date, because the engines print it differently', () => {
    expect(refusalOf(() => concatAll([atom('d', 'date'), sqlString('x')]))?.outcome).toBe(
      'degraded'
    )
  })
})

describe('integerArgument', () => {
  test('keeps an integer literal, floors and casts anything else', () => {
    expect(integerArgument('LEFT', sqlNumber(3)).sql).toBe('3')
    expect(integerArgument('LEFT', atom('n', 'number')).sql).toBe('CAST(FLOOR(n) AS INTEGER)')
  })

  test('refuses text', () => {
    expect(refusalOf(() => integerArgument('LEFT', atom('t', 'text')))?.reason).toBe(
      'LEFT expects a number but receives text'
    )
  })
})

describe('typed', () => {
  test('accepts blank as any type', () => {
    expect(typed('ABS', 'number', atom('NULL', 'null')).sql).toBe('NULL')
  })
})

describe('branchType and caseWhen', () => {
  test('reads "" as blank beside a non-text branch', () => {
    expect(branchType([atom('n', 'number'), sqlString('')])).toBe('number')
    expect(caseWhen([[atom('c', 'boolean'), atom('n', 'number')]], sqlString('')).sql).toBe(
      'CASE WHEN c THEN n ELSE NULL END'
    )
  })

  test('refuses to merge a date with a date-time, which PostgreSQL converts through its time zone', () => {
    expect(refusalOf(() => branchType([atom('d', 'date'), atom('t', 'datetime')]))?.reason).toBe(
      'The branches return different kinds of value (a date and a date and time)'
    )
  })

  test('refuses branches of different kinds', () => {
    expect(refusalOf(() => branchType([atom('n', 'number'), sqlString('n/a')]))?.reason).toBe(
      'The branches return different kinds of value (a number and text)'
    )
  })
})
