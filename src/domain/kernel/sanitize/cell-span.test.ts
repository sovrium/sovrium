/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { cellSpanBounded } from './cell-span'

describe('cellSpanBounded', () => {
  test('keeps a span from 1 to 100 and every other attribute', () => {
    for (const span of ['1', '9', '10', '99', '100']) {
      expect(cellSpanBounded('td', { colspan: span, rowspan: span, headers: 'h' })).toEqual({
        tagName: 'td',
        attribs: { colspan: span, rowspan: span, headers: 'h' },
      })
    }
  })

  test('drops a span that is not a whole number from 1 to 100', () => {
    for (const span of ['0', '01', '101', '1000', '1e3', '-1', '2.5', ' 2', '', 'x']) {
      expect(cellSpanBounded('th', { colspan: span, rowspan: span, scope: 'col' })).toEqual({
        tagName: 'th',
        attribs: { scope: 'col' },
      })
    }
  })
})
