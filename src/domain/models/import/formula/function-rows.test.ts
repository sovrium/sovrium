/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { MANY, conditional, degraded, rename, special, unsupported } from './function-rows'

describe('row constructors', () => {
  test('a special row names its emitter and arity, and a note only when given', () => {
    expect(special('IF', 'if', [2, 3])).toEqual({
      source: 'IF',
      outcome: 'mapped',
      emit: { kind: 'special', name: 'if' },
      arity: [2, 3],
    })
    expect(special('ROUND', 'round', [1, 2], 'halfway')).toMatchObject({ note: 'halfway' })
  })

  test('a conditional row is a special row that says when it maps', () => {
    expect(conditional('YEAR', 'year', [1, 1], 'over a date field')).toEqual({
      source: 'YEAR',
      outcome: 'mapped',
      emit: { kind: 'special', name: 'year' },
      arity: [1, 1],
      when: 'over a date field',
    })
  })

  test('a rename row carries the target name and its types', () => {
    expect(rename('LEN', 'LENGTH', { accepts: 'text', returns: 'number' }, [1, 1])).toEqual({
      source: 'LEN',
      outcome: 'mapped',
      emit: { kind: 'rename', name: 'LENGTH', accepts: 'text', returns: 'number' },
      arity: [1, 1],
    })
  })

  test('refusal rows carry their outcome and reason', () => {
    expect(degraded('YEAR', 'why')).toEqual({ source: 'YEAR', outcome: 'degraded', reason: 'why' })
    expect(unsupported('T', 'why')).toEqual({ source: 'T', outcome: 'unsupported', reason: 'why' })
  })

  test('MANY is an open upper bound', () => {
    expect(MANY).toBe(Number.POSITIVE_INFINITY)
  })
})
