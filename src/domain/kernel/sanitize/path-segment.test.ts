/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from 'bun:test'
import { decodedPathSegment } from './path-segment'

test('decodes a path segment as the router does, and a malformed one to nothing', () => {
  expect(decodedPathSegment('sum%20up')).toBe('sum up')
  expect(decodedPathSegment('notes')).toBe('notes')
  expect(decodedPathSegment('%E0%A4%A')).toBeUndefined()
})
