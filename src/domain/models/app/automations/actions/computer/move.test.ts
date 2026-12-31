/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComputerMoveActionSchema } from './move'

const decode = Schema.decodeUnknownSync(ComputerMoveActionSchema)

describe('ComputerMoveActionSchema', () => {
  test('should decode a move step', () => {
    const action = decode({
      name: 'step',
      type: 'computer',
      operator: 'move',
      props: { folder: 'invoices', path: 'f-1042.pdf', to: 'f-1042.pdf', toFolder: 'paid' },
    })
    expect(action.operator).toBe('move')
  })

  test('should refuse a toFolder that is not a folder name', () => {
    expect(() =>
      decode({
        name: 'step',
        type: 'computer',
        operator: 'move',
        props: { folder: 'invoices', path: 'f-1042.pdf', to: 'x.pdf', toFolder: 'Paid Invoices' },
      })
    ).toThrow()
  })
})
