/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEPRECATED_KEYS, collectDeprecationWarnings } from './app-deprecated-keys'
import type { DeprecatedKey } from './app-deprecated-keys'

/** A fixture entry, so the walk is tested apart from the production table. */
const ON_TABLE: DeprecatedKey = {
  node: /^pages\[\d+\]\.components\[\d+\]$/,
  discriminant: 'table',
  key: 'legacyDensity',
  replacement: 'Set the grid’s `rowHeight` instead.',
  deprecatedIn: '0.32',
  removedIn: '0.33',
}

const config = (component: Readonly<Record<string, unknown>>) => ({
  name: 'app',
  pages: [{ name: 'home', path: '/', components: [{ type: 'text' }, component] }],
})

describe('collectDeprecationWarnings', () => {
  test('warns once per occurrence, naming the path, the replacement and the removal release', () => {
    const warnings = collectDeprecationWarnings(
      config({ type: 'table', legacyDensity: 'compact' }),
      [ON_TABLE]
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.path).toBe('pages[0].components[1]')
    expect(warnings[0]?.message).toContain('`rowHeight`')
    expect(warnings[0]?.message).toContain('0.33')
  })

  test('the discriminant scopes the key to one component type', () => {
    expect(
      collectDeprecationWarnings(config({ type: 'kanban', legacyDensity: 'compact' }), [ON_TABLE])
    ).toEqual([])
  })

  test('the node pattern scopes the key to one place in the tree', () => {
    expect(collectDeprecationWarnings({ legacyDensity: 1 }, [ON_TABLE])).toEqual([])
  })

  test('works on a config that would not decode', () => {
    const broken = { pages: [{ components: [null, { type: 'table', legacyDensity: 1 }] }] }
    expect(collectDeprecationWarnings(broken, [ON_TABLE])).toHaveLength(1)
  })

  test('a config without the key gets no warning', () => {
    expect(collectDeprecationWarnings(config({ type: 'table' }), [ON_TABLE])).toEqual([])
  })
})

describe('DEPRECATED_KEYS', () => {
  test('every entry names a replacement in backticks and a removal release after its warning', () => {
    for (const entry of DEPRECATED_KEYS) {
      expect(entry.replacement).toMatch(/`[^`]+`/)
      expect(Number(entry.removedIn)).toBeGreaterThan(Number(entry.deprecatedIn))
    }
  })

  test('every entry names the release that removes it, after the one that warns', () => {
    for (const entry of DEPRECATED_KEYS) {
      expect(entry.deprecatedIn).toMatch(/^0\.\d+$/)
      expect(entry.removedIn).toMatch(/^0\.\d+$/)
    }
  })
})

describe('DEPRECATED_KEYS — the production table', () => {
  test("is empty: an event calendar's maxEventsPerDay, its last entry, is a removed key", () => {
    expect(DEPRECATED_KEYS).toEqual([])
  })

  test('warns on nothing a config may still carry, removed keys included', () => {
    // GIVEN: an app still carrying three removed keys, which validation now refuses
    const app = {
      name: 'signup',
      pages: [{ name: 'agenda', components: [{ type: 'event-calendar', maxEventsPerDay: 3 }] }],
      design: { colorScheme: 'system', codeBlock: { theme: 'nord', darkTheme: 'dracula' } },
      forms: [
        {
          name: 'signup',
          fields: [
            { kind: 'table-field', column: 'plan' },
            { kind: 'table-field', column: 'company', disabledWhen: { field: 'plan' } },
          ],
        },
      ],
    }

    // WHEN/THEN: the production table has nothing to say; the refusal is the removed-key reporter's
    expect(collectDeprecationWarnings(app)).toEqual([])
  })
})
