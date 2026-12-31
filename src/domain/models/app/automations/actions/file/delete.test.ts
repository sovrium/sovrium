/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileDeleteActionSchema } from './delete'

describe('FileDeleteActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FileDeleteActionSchema)

  test('decodes valid minimal action', () => {
    const result = decode({
      name: 'testDelete',
      type: 'file',
      operator: 'delete',
      props: {
        key: 'uploads/old-file.pdf',
      },
    })
    expect(result.operator).toBe('delete')
    expect(result.props.key).toBe('uploads/old-file.pdf')
  })

  test('decodes with template variable key', () => {
    const result = decode({
      name: 'dynamicDelete',
      type: 'file',
      operator: 'delete',
      props: {
        key: '{{uploadStep.result.key}}',
      },
    })
    expect(result.props.key).toBe('{{uploadStep.result.key}}')
  })

  test('rejects missing required props', () => {
    expect(() =>
      decode({
        name: 'test',
        type: 'file',
        operator: 'delete',
        props: {},
      })
    ).toThrow()
  })
})
