/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { selectPages } from './page-range-service'

describe('selectPages', () => {
  test('no selection takes every page', () => {
    expect(selectPages(undefined, 3)).toEqual({ ok: true, indexes: [0, 1, 2] })
  })

  test('pages and ranges, in the order written', () => {
    expect(selectPages('3,1-2', 3)).toEqual({ ok: true, indexes: [2, 0, 1] })
    expect(selectPages('2-', 4)).toEqual({ ok: true, indexes: [1, 2, 3] })
    expect(selectPages('2', 2)).toEqual({ ok: true, indexes: [1] })
  })

  test('a range past the last page is refused as written', () => {
    expect(selectPages('1,4-5', 3)).toEqual({ ok: false, range: '4-5' })
    expect(selectPages('4-', 3)).toEqual({ ok: false, range: '4-' })
    expect(selectPages('3-2', 3)).toEqual({ ok: false, range: '3-2' })
  })
})
