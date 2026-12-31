/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateComponentSemantics } from './component-semantic-validation'

describe('validateComponentSemantics', () => {
  test('gathers the refusals of every component-type rule', () => {
    const messages = validateComponentSemantics({
      pages: [
        {
          name: 'p',
          path: '/',
          components: [
            { type: 'aspect-ratio', ratio: 1, children: [{ type: 'text', content: 'x' }] },
            { type: 'label', text: 'Email', for: 'missing' },
          ],
        },
      ],
    })
    expect(messages).toHaveLength(2)
  })

  test('a clean config has nothing to report', () => {
    expect(validateComponentSemantics({ pages: [] })).toEqual([])
  })
})
