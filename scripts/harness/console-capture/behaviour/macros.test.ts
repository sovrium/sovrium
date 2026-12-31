/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CHROME_SELECTORS } from './macros'

describe('CHROME_SELECTORS', () => {
  test('no chrome selector names an element by its label: the console speaks the operator language', () => {
    for (const selector of Object.values(CHROME_SELECTORS))
      expect(selector).not.toMatch(/aria-label|:has-text|text=/)
  })

  test('the palette is found by its command input', () => {
    expect(CHROME_SELECTORS.palette).toContain('input[data-slot="command-input"]')
  })
})
