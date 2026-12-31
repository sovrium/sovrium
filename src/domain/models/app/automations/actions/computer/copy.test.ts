/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComputerCopyActionSchema } from './copy'

const decode = Schema.decodeUnknownSync(ComputerCopyActionSchema)

describe('ComputerCopyActionSchema', () => {
  test('should decode a copy step', () => {
    const action = decode({
      name: 'step',
      type: 'computer',
      operator: 'copy',
      props: { folder: 'invoices', path: 'f-1042.pdf', to: 'archive/f-1042.pdf' },
    })
    expect(action.operator).toBe('copy')
  })

  test('should refuse a copy step with no target', () => {
    expect(() =>
      decode({
        name: 'step',
        type: 'computer',
        operator: 'copy',
        props: { folder: 'invoices', path: 'f-1042.pdf' },
      })
    ).toThrow()
  })
})
