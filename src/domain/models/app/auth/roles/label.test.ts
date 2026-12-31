/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RoleLabelSchema } from './label'

describe('RoleLabelSchema', () => {
  test('accepts the words a person reads for a role', () => {
    expect(Schema.decodeSync(RoleLabelSchema)('Accounting (read only)')).toBe(
      'Accounting (read only)'
    )
  })

  test('rejects an empty label', () => {
    expect(() => Schema.decodeSync(RoleLabelSchema)('')).toThrow()
  })
})
