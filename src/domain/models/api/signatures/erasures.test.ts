/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { erasureRequestSchema } from './erasures'

describe('erasureRequestSchema', () => {
  test('names one signer', () => {
    expect(Schema.decodeSync(erasureRequestSchema)({ signer: 'employee' }).signer).toBe('employee')
    expect(() => Schema.decodeSync(erasureRequestSchema)({ signer: '' })).toThrow()
  })
})
