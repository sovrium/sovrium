/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readBoxText } from './written-box-service'

describe('readBoxText', () => {
  test('ticks the box for each word that says yes, in any case', () => {
    const words = ['true', 'yes', 'Y', 'Oui', 'VRAI', ' x ', '1', 'checked']
    expect(words.map(readBoxText)).toEqual(words.map(() => true))
  })

  test('leaves it unticked for each word that says no', () => {
    const words = ['false', 'No', 'n', 'NON', 'faux', '0', 'unchecked']
    expect(words.map(readBoxText)).toEqual(words.map(() => false))
  })

  test('reads nothing in any other text', () => {
    expect(['ask her first', 'maybe', 'no idea', '2', '', '-'].map(readBoxText)).toEqual([
      ...[undefined, undefined, undefined, undefined, undefined, undefined],
    ])
  })
})
