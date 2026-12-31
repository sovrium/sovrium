/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComputerImportActionSchema } from './import'

const decode = Schema.decodeUnknownSync(ComputerImportActionSchema)

describe('ComputerImportActionSchema', () => {
  test('should decode a import step', () => {
    const action = decode({
      name: 'step',
      type: 'computer',
      operator: 'import',
      props: {
        folder: 'bank',
        path: 'statement.csv',
        bucket: 'statements',
        key: 'nov/statement.csv',
      },
    })
    expect(action.operator).toBe('import')
  })

  test('should refuse an import step with no bucket', () => {
    expect(() =>
      decode({
        name: 'step',
        type: 'computer',
        operator: 'import',
        props: { folder: 'bank', path: 'statement.csv' },
      })
    ).toThrow()
  })
})
