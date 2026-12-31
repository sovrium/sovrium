/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllPageNodeKeys } from './node-key-validation'

describe('validateAllPageNodeKeys', () => {
  test('refuses a key used twice on one page, naming the page, the key and both nodes', () => {
    const verdict = validateAllPageNodeKeys({
      pages: [
        {
          name: 'dashboard',
          components: [
            { type: 'text', key: 'intro' },
            { type: 'flex', children: [{ type: 'text', key: 'intro' }] },
          ],
        },
      ],
    })
    expect(verdict).toContain('"dashboard"')
    expect(verdict).toContain('"intro"')
    expect(verdict).toContain('/components/0')
    expect(verdict).toContain('/components/1/children/0')
  })

  test('accepts the same key on two pages, and pages with no keys', () => {
    expect(
      validateAllPageNodeKeys({
        pages: [
          { name: 'a', components: [{ type: 'text', key: 'intro' }] },
          { name: 'b', components: [{ type: 'text', key: 'intro' }, { type: 'text' }] },
        ],
      })
    ).toBe(true)
    expect(validateAllPageNodeKeys({})).toBe(true)
  })
})
