/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from 'bun:test'
import { ERASED_ORGANIZATIONS } from './erased-organizations-service'

test('the word a list is asked with stands in an address as it is written', () => {
  expect(ERASED_ORGANIZATIONS).toBe('erased')
  expect(encodeURIComponent(ERASED_ORGANIZATIONS)).toBe(ERASED_ORGANIZATIONS)
})
