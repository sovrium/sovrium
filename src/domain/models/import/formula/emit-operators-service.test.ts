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
  arithmetic,
  binary,
  compare,
  logical,
  minus,
  negation,
  plus,
} from './emit-operators-service'
import { FormulaRefusal, atom, sqlNumber, sqlString } from './emit-primitives-service'

const n = atom('n', 'number')
const m = atom('m', 'number')
const t = atom('t', 'text')

const refusalOf = (run: () => unknown): FormulaRefusal | undefined => {
  try {
    run()
    return undefined
  } catch (error) {
    return error instanceof FormulaRefusal ? error : undefined
  }
}

describe('arithmetic', () => {
  test('divides as decimals, and a zero divisor gives blank', () => {
    expect(arithmetic('/', n, m).sql).toBe('n * 1.0 / NULLIF(m, 0)')
    expect(arithmetic('/', n, sqlNumber(4)).sql).toBe('n * 1.0 / 4')
    expect(arithmetic('/', atom('2.5', 'number'), m).sql).toBe('2.5 / NULLIF(m, 0)')
  })

  test('keeps precedence with the fewest parentheses', () => {
    const sum = arithmetic('+', n, m)
    expect(arithmetic('*', sum, n).sql).toBe('(n + m) * n')
    expect(arithmetic('-', n, sum).sql).toBe('n - (n + m)')
    expect(arithmetic('+', sum, n).sql).toBe('n + m + n')
  })

  test('spells % and ^ as calls', () => {
    expect(arithmetic('%', n, m).sql).toBe('MOD(n, NULLIF(m, 0))')
    expect(arithmetic('^', n, sqlNumber(2)).sql).toBe('POWER(n, 2)')
  })

  test('refuses text operands', () => {
    expect(refusalOf(() => arithmetic('*', t, n))?.outcome).toBe('degraded')
  })
})

describe('plus (Notion)', () => {
  test('joins text and adds numbers', () => {
    expect(plus(t, sqlString('!')).sql).toBe("COALESCE(t, '') || '!'")
    expect(plus(n, m).sql).toBe('n + m')
  })
})

describe('compare', () => {
  test('a comparison with blank or "" is a test for an empty value', () => {
    expect(compare('=', t, sqlString('')).sql).toBe("COALESCE(t, '') = ''")
    expect(compare('!=', n, atom('NULL', 'null')).sql).toBe('n IS NOT NULL')
  })

  test('spells != as <>', () => {
    expect(compare('!=', t, sqlString('x')).sql).toBe("t <> 'x'")
  })

  test('compares a date with a text literal', () => {
    expect(compare('<', atom('d', 'date'), sqlString('2026-01-01')).sql).toBe("d < '2026-01-01'")
  })

  test('refuses the date comparisons the two engines read differently', () => {
    const date = atom('d', 'date')
    const datetime = atom('s', 'datetime')
    const reasonOf = (left: ReturnType<typeof atom>, right: ReturnType<typeof atom>) =>
      refusalOf(() => compare('<', left, right))?.reason
    expect(reasonOf(date, sqlString('01/02/2026'))).toBe(
      'A date is compared with text that is not written YYYY-MM-DD'
    )
    expect(reasonOf(datetime, sqlString('2026-01-01'))).toBe(
      "A date and time is compared with text, which PostgreSQL reads in the server's time zone"
    )
    expect(reasonOf(datetime, date)).toBe(
      'Comparing a date and time with a date needs a cast the sources do implicitly'
    )
    expect(reasonOf(datetime, atom('CURRENT_TIMESTAMP', 'datetime'))).toBe(
      'A date and time is compared with the current time, which SQLite writes in another format'
    )
    expect(compare('<', datetime, atom('e', 'datetime')).sql).toBe('s < e')
  })

  test('refuses a number against text, and an unknown type', () => {
    expect(refusalOf(() => compare('=', n, t))?.outcome).toBe('degraded')
    expect(refusalOf(() => compare('=', atom('l', 'unknown'), t))?.outcome).toBe('unsupported')
  })
})

describe('logic', () => {
  test('reads each operand as a condition', () => {
    expect(logical('and', [atom('b', 'boolean'), t]).sql).toBe("b AND COALESCE(t, '') <> ''")
    expect(
      logical('or', [
        logical('and', [atom('a', 'boolean'), atom('b', 'boolean')]),
        atom('c', 'boolean'),
      ]).sql
    ).toBe('a AND b OR c')
    expect(negation(atom('b', 'boolean')).sql).toBe('NOT b')
    expect(negation(compare('=', n, m)).sql).toBe('NOT (n = m)')
  })
})

describe('minus and binary', () => {
  test('negates in parentheses', () => {
    expect(minus(n).sql).toBe('(-n)')
  })

  test('dispatches every operator; Airtable + never joins text', () => {
    expect(binary('&', t, n, 'airtable').type).toBe('text')
    expect(binary('>=', n, m, 'airtable').sql).toBe('n >= m')
    expect(refusalOf(() => binary('+', t, t, 'airtable'))?.outcome).toBe('degraded')
    expect(binary('+', t, t, 'notion').type).toBe('text')
  })
})
