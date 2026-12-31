/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { findCallToken, readArguments } from './formula-call-token'

const LPAD = /^(lpad)\s*\(/i

describe('findCallToken', () => {
  test('skips a call written inside a single- or double-quoted run, doubled quotes included', () => {
    expect(findCallToken('\'lpad(a, 1)\' || "lpad(b)"', LPAD)).toBeUndefined()
    expect(findCallToken("'it''s lpad(' || x", LPAD)).toBeUndefined()
    expect(findCallToken('"say ""lpad(""" || x', LPAD)).toBeUndefined()
  })

  test('skips a name that is the tail of a longer or qualified one', () => {
    expect(findCallToken('xlpad(a, 1) || t.lpad(a, 1)', LPAD)).toBeUndefined()
  })

  test('reads the arguments as written, keeping quotes, commas and parentheses inside literals', () => {
    const sql = "'(' || LPAD(code, 6, ''')--,(') || x"
    const call = findCallToken(sql, LPAD)
    expect(call).toEqual({
      name: 'lpad',
      start: 7,
      end: sql.indexOf(' || x'),
      args: ['code', '6', "''')--,('"],
    })
  })
})

describe('readArguments', () => {
  test('splits only top-level commas', () => {
    expect(readArguments('f(a, g(b, c), "d,e")', 1)).toEqual({
      args: ['a', 'g(b, c)', '"d,e"'],
      end: 20,
    })
  })
})
