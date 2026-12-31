/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MIN_ROWS,
  SHADCN_TOKEN_ROWS,
  declaredNames,
  evaluateContract,
  rowSetParity,
  runShadcnTokenContract,
} from './check-shadcn-token-contract'

const all = (names: readonly string[]) => new Set(names)

describe('Shadcn Token Contract', () => {
  test('the row set is the §6.1 set plus radius: 32 names, no duplicate', () => {
    expect(SHADCN_TOKEN_ROWS).toHaveLength(32)
    expect(new Set(SHADCN_TOKEN_ROWS).size).toBe(32)
  })

  test('declarations are read with their value; an empty value does not resolve', () => {
    expect([
      ...declaredNames(':root { --primary: oklch(0.2 0 0); --ring: ; --sv-bg: #fff; }'),
    ]).toEqual(['primary', 'sv-bg'])
  })

  test('a name missing from one mode is reported against that mode only', () => {
    const full = all(['primary'])
    const readings = evaluateContract(
      { light: full, dark: full, replace: all([]), 'eco-off': full },
      ['primary']
    )
    expect(readings).toEqual([{ name: 'primary', missing: ['replace'] }])
  })

  test('the row set is held to the transformer: an extra and a missing name are both named', () => {
    expect(rowSetParity(['primary', 'ring', 'chart-6'], ['primary', 'ring', 'radius'])).toEqual({
      extra: ['chart-6'],
      missing: ['radius'],
    })
    expect(rowSetParity(SHADCN_TOKEN_ROWS)).toEqual({ extra: [], missing: [] })
  })

  test('the floor is the full row set', () => {
    expect(MIN_ROWS).toBe(SHADCN_TOKEN_ROWS.length)
  })

  test('the real tree is enforcing and green: every row resolves in every mode', () => {
    const outcome = runShadcnTokenContract()
    expect(outcome.report).toContain('32/32 resolve in every mode')
    expect(outcome.ok).toBe(true)
  })
})
