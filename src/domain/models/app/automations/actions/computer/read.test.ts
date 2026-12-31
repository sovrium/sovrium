/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComputerReadActionSchema } from './read'

const decode = Schema.decodeUnknownSync(ComputerReadActionSchema)

describe('ComputerReadActionSchema', () => {
  test('should decode a read step', () => {
    const action = decode({
      name: 'step',
      type: 'computer',
      operator: 'read',
      props: { folder: 'bank', path: 'statement-2026-11.csv' },
    })
    expect(action.operator).toBe('read')
  })

  test('should refuse a read step with no path', () => {
    expect(() =>
      decode({ name: 'step', type: 'computer', operator: 'read', props: { folder: 'bank' } })
    ).toThrow()
  })
})
