/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { runCanaries } from '../lib/drift/canaries'
import { CANARIES, evaluateSpecIdUniqueness, scanSpecIds } from './check-spec-id-uniqueness'

describe('scanSpecIds', () => {
  test('a collision across two files names both places with their lines', () => {
    const scan = scanSpecIds([
      { path: 'specs/a.spec.ts', source: "\n\ntest('APP-X-001: a')" },
      { path: 'specs/b.spec.ts', source: "test.fixme(\n  'APP-X-001: b')" },
    ])
    expect(scan.count).toBe(2)
    expect(scan.duplicates).toEqual([
      {
        id: 'APP-X-001',
        locations: [
          { path: 'specs/a.spec.ts', line: 3 },
          { path: 'specs/b.spec.ts', line: 1 },
        ],
      },
    ])
    const outcome = evaluateSpecIdUniqueness(scan)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('specs/a.spec.ts:3')
    expect(outcome.report).toContain('specs/b.spec.ts:1')
    expect(outcome.report).toContain('scripts/dev/next-ids.ts')
  })

  test('test.step references and distinct ids pass', () => {
    const scan = scanSpecIds([
      {
        path: 'specs/a.spec.ts',
        source:
          "test('APP-X-001: a')\ntest('APP-X-002: b')\ntest('APP-X-REGRESSION: all', async () => {\n  await test.step('APP-X-001: a', f)\n})",
      },
    ])
    expect(scan.count).toBe(3)
    expect(evaluateSpecIdUniqueness(scan).ok).toBe(true)
  })

  test('the canaries hold through the real scan', () => {
    expect(() =>
      runCanaries('test', CANARIES, (input) => scanSpecIds(input).duplicates.length > 0)
    ).not.toThrow()
  })
})
