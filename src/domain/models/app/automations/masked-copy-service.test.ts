/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { hiddenPartsOf, saidLengthOf } from './masked-copy-service'

describe('hiddenPartsOf', () => {
  test('reads what stands at each place hidden, at the end, in the middle and at the start', () => {
    expect(hiddenPartsOf('Your code is ***', 'Your code is Lin&Soie-88')).toEqual(['Lin&Soie-88'])
    expect(hiddenPartsOf('For ***: ***. Go on?', 'For lea: abc. Go on?')).toEqual(['lea', 'abc'])
    expect(hiddenPartsOf('*** is the code', 'x-1 is the code')).toEqual(['x-1'])
  })

  test('says nothing of a text the masked one is no copy of', () => {
    expect(hiddenPartsOf('Your code is ***', 'Her code is Lin&Soie-88')).toBeUndefined()
    expect(hiddenPartsOf('For ***. Go on?', 'For lea. Stop.')).toBeUndefined()
    expect(hiddenPartsOf('ab***ba', 'aba')).toBeUndefined()
    expect(hiddenPartsOf('Your code is ***', 'Your code is ')).toBeUndefined()
  })

  test('says nothing from a text that hides nothing, or everything', () => {
    expect(hiddenPartsOf('Your code', 'Your code')).toBeUndefined()
    expect(hiddenPartsOf('***', 'Lin&Soie-88')).toBeUndefined()
  })
})

test('saidLengthOf counts what is not hidden', () => {
  expect(saidLengthOf('For ***: ***.')).toBe(7)
  expect(saidLengthOf('***')).toBe(0)
})
