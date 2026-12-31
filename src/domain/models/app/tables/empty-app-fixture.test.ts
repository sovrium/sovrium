/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { EMPTY_APP } from './empty-app-fixture'

describe('EMPTY_APP', () => {
  it('holds nothing, in its files and in its database', () => {
    expect(EMPTY_APP.tables).toEqual([])
    expect(EMPTY_APP.stored).toEqual({ kind: 'none' })
  })
})
