/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readWithheld, storedWithheldOf } from './run-withheld-values-service'

const ALL = {
  handedValues: ['tok_1'],
  sentPasswords: ['Genet-Marine-47!'],
  unkeptPlaces: ['/body/code'],
}

describe('what a run row withholds', () => {
  test('is read back as it was stored, from both databases', () => {
    const stored = storedWithheldOf(ALL)
    expect(readWithheld(stored)).toEqual(ALL)
    expect(readWithheld(JSON.stringify(stored))).toEqual(ALL)
  })

  test('is stored as nothing when it withholds nothing', () => {
    expect(storedWithheldOf({})).toBeUndefined()
    expect(storedWithheldOf({ handedValues: [], sentPasswords: [] })).toBeUndefined()
    expect(readWithheld(null)).toEqual({})
  })

  test('reads the plain list an earlier version stored', () => {
    expect(readWithheld(['tok_1'])).toEqual({ handedValues: ['tok_1'] })
    expect(readWithheld('["tok_1"]')).toEqual({ handedValues: ['tok_1'] })
    expect(storedWithheldOf({ handedValues: ['tok_1'] })).toEqual(['tok_1'])
  })

  test('takes nothing from a column of another shape', () => {
    expect(readWithheld('not json')).toEqual({})
    expect(readWithheld({ passwords: [1, null], places: 'x' })).toEqual({})
  })

  test('a run that said it had no password differs from one that has not said', () => {
    const said = storedWithheldOf({ said: true })
    expect(said).toEqual({ said: true })
    expect(readWithheld(said)).toEqual({ said: true })
    expect(readWithheld(JSON.stringify({ handed: ['tok_1'], said: true }))).toEqual({
      handedValues: ['tok_1'],
      said: true,
    })
    expect(readWithheld(null).said).toBeUndefined()
    expect(readWithheld({ passwords: ['x'] }).said).toBeUndefined()
  })
})
