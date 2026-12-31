/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SHEET_ENGINES } from './sheet-engines-service'
import { SHEET_FIND_ENGINE } from './sheet-find-service'
import { SHEET_LAYOUT_ENGINE } from './sheet-layout-engine-service'

describe('SHEET_ENGINES', () => {
  test('the server passes both engines', () => {
    expect(SHEET_ENGINES.layout).toBe(SHEET_LAYOUT_ENGINE)
    expect(SHEET_ENGINES.find).toBe(SHEET_FIND_ENGINE)
  })
})
