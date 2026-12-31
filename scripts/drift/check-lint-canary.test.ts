/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  BUN_SEED,
  BUN_SEEDED_RULES,
  TYPED_SEED,
  scopeSamples,
  shellQuote,
} from './check-lint-canary'

describe('scope samples', () => {
  test('one tracked file per top-level directory outside the typed targets', () => {
    expect(
      scopeSamples([
        'eslint.config.ts',
        'eslint/layout.ts',
        'eslint/rules/a.ts',
        'scripts/b.ts',
        'specs/c.spec.ts',
        'src/domain/d.ts',
        'top.ts',
      ])
    ).toEqual(['eslint/layout.ts', 'scripts/b.ts', 'specs/c.spec.ts'])
  })
})

describe('shell quoting', () => {
  test('survives the rule arguments and a quote', () => {
    expect(shellQuote('functional/immutable-data: off')).toBe("'functional/immutable-data: off'")
    expect(shellQuote("it's")).toBe(`'it'\\''s'`)
  })
})

describe('seeds', () => {
  test('the bun lint seed names every family it claims to reach', () => {
    expect(BUN_SEEDED_RULES.some((rule) => rule.startsWith('sovrium/'))).toBe(true)
    expect(BUN_SEEDED_RULES.some((rule) => !rule.includes('/'))).toBe(true)
    expect(BUN_SEED).toContain("from 'zod'")
    expect(TYPED_SEED).toContain('box.count =')
  })
})
