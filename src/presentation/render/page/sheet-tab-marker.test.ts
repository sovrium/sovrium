/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sheetTabMarker } from './sheet-tab-marker'

describe('sheetTabMarker', () => {
  test('a page declaring `tab` marks its sheets’ tab as drawerTab', () => {
    const page = { query: { tab: { default: 'drafts', enum: ['drafts', 'sent'] } } }
    expect(sheetTabMarker(page)).toEqual({ 'data-sheet-tab': 'drawerTab' })
  })

  test('a page that does not declare `tab` carries no mark', () => {
    expect(sheetTabMarker({ query: { period: { default: '30d', enum: ['7d', '30d'] } } })).toEqual(
      {}
    )
    expect(sheetTabMarker({})).toEqual({})
  })
})
