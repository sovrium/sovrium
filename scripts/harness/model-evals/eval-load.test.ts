/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { loadLine, loadVerdict, measuredLoad, sampleLoad } from './eval-load'

describe('the load a model was measured under', () => {
  test('every run at or under the threshold: counted', () => {
    const load = measuredLoad([12.5, 20, 28], 28)
    expect(load).toEqual({ counted: true, highest: 28, threshold: 28 })
    expect(loadVerdict(load)).toBe('load: counted (highest 28.00, threshold 28)')
  })

  test('one run above it: not counted, with the highest load', () => {
    const load = measuredLoad([12.5, 31.4, 20], 28)
    expect(load).toEqual({ counted: false, highest: 31.4, threshold: 28 })
    expect(loadVerdict(load)).toBe('load: NOT COUNTED, highest 31.40, above 28')
  })

  test('a run that kept no load, or no run at all, is no evidence of a quiet machine', () => {
    for (const loads of [[12.5, undefined], [undefined], []]) {
      const load = measuredLoad(loads, 28)
      expect(load).toEqual({ counted: false, highest: null, threshold: 28 })
      expect(loadVerdict(load)).toBe('load: NOT COUNTED, the load was not recorded for every run')
    }
  })

  test('a sample is the machine’s 1-minute load, a number, labelled where it was taken', () => {
    const sample = sampleLoad('before add-field pass 1')
    expect(sample.at).toBe('before add-field pass 1')
    expect(Number.isFinite(sample.load)).toBe(true)
    expect(loadLine({ at: 'after add-field pass 1', load: 3 })).toBe(
      'load 3.00 (after add-field pass 1)'
    )
  })
})
