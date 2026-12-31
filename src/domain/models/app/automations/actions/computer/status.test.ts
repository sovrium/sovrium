/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComputerStatusActionSchema } from './status'

const decode = Schema.decodeUnknownSync(ComputerStatusActionSchema)

describe('ComputerStatusActionSchema', () => {
  test('should decode a status step with no props, or empty props', () => {
    expect(decode({ name: 'machine', type: 'computer', operator: 'status' }).props).toBeUndefined()
    expect(
      decode({ name: 'machine', type: 'computer', operator: 'status', props: {} }).props
    ).toEqual({})
  })

  test('should refuse a status step given a prop', () => {
    expect(() =>
      decode({ name: 'machine', type: 'computer', operator: 'status', props: { battery: true } })
    ).toThrow()
  })
})
