/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComputerWriteActionSchema } from './write'

const decode = Schema.decodeUnknownSync(ComputerWriteActionSchema)

describe('ComputerWriteActionSchema', () => {
  test('should decode a write step', () => {
    const action = decode({
      name: 'step',
      type: 'computer',
      operator: 'write',
      props: {
        folder: 'reports',
        path: 'november.csv',
        content: '{{steps.csv.text}}',
        replace: true,
      },
    })
    expect(action.operator).toBe('write')
  })

  test('should refuse a write step with no content', () => {
    expect(() =>
      decode({
        name: 'step',
        type: 'computer',
        operator: 'write',
        props: { folder: 'reports', path: 'november.csv' },
      })
    ).toThrow()
  })
})
