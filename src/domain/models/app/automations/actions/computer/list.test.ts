/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComputerListActionSchema } from './list'

const decode = Schema.decodeUnknownSync(ComputerListActionSchema)

describe('ComputerListActionSchema', () => {
  test('should decode a list step', () => {
    const action = decode({
      name: 'step',
      type: 'computer',
      operator: 'list',
      props: { folder: 'bank', path: '2026' },
    })
    expect(action.operator).toBe('list')
  })

  test('should refuse a list step with no folder', () => {
    expect(() =>
      decode({ name: 'step', type: 'computer', operator: 'list', props: { path: '2026' } })
    ).toThrow()
  })
})
