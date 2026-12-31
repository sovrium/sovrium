/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { MAX_PAGE_SIZE as API_MAX_PAGE_SIZE } from '@/domain/models/api/common'
import { MAX_PAGE_SIZE } from './page-window'

describe('MAX_PAGE_SIZE', () => {
  test('is the 100-row window the records API serves', () => {
    expect(MAX_PAGE_SIZE).toBe(100)
  })

  test('is the same number the API combinators re-export', () => {
    expect(API_MAX_PAGE_SIZE).toBe(MAX_PAGE_SIZE)
  })
})
