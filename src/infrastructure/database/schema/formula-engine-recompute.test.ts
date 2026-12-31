/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FORMULA_ENGINE_VERSION } from '../formula/formula-engine-version'
import { storedFormulaEngineCurrent } from './formula-engine-recompute'

describe('storedFormulaEngineCurrent', () => {
  test('a stamp naming this engine, or a newer one, keeps the fast path', () => {
    expect(
      storedFormulaEngineCurrent({ checksum: 'x', formula_engine_version: FORMULA_ENGINE_VERSION })
    ).toBe(true)
    expect(
      storedFormulaEngineCurrent({
        checksum: 'x',
        formula_engine_version: FORMULA_ENGINE_VERSION + 1,
      })
    ).toBe(true)
  })

  test('the stamp the column migration leaves, or none, reads as older', () => {
    expect(storedFormulaEngineCurrent({ checksum: 'x', formula_engine_version: 0 })).toBe(false)
    expect(storedFormulaEngineCurrent({ checksum: 'x', formula_engine_version: null })).toBe(false)
  })

  test('a stamp a driver returns as text is read as its number', () => {
    expect(
      storedFormulaEngineCurrent({
        checksum: 'x',
        formula_engine_version: String(FORMULA_ENGINE_VERSION),
      })
    ).toBe(true)
  })
})
