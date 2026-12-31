/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withGridChipPart } from './option-badge-paints'

const props = {
  columns: [{ field: 'title' }, { field: 'state', badgeForm: 'outline-dot' }],
  fieldMeta: {
    title: { type: 'single-line-text' },
    state: { type: 'single-line-text' },
    status: { type: 'single-select' },
  },
}

describe('withGridChipPart', () => {
  test('the chip part reaches option fields and badgeForm columns, nothing else', () => {
    const fieldMeta = withGridChipPart(props, 'px-1')['fieldMeta'] as Record<
      string,
      { readonly display?: { readonly chipClassName?: string } }
    >
    expect(fieldMeta['status']?.display?.chipClassName).toBe('px-1')
    expect(fieldMeta['state']?.display?.chipClassName).toBe('px-1')
    expect(fieldMeta['title']?.display).toBeUndefined()
  })

  test('without a chip part the props come back as they were', () => {
    expect(withGridChipPart(props, undefined)).toBe(props)
  })
})
