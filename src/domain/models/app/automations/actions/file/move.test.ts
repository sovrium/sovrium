/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileMoveActionSchema } from './move'

describe('FileMoveActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FileMoveActionSchema)

  test('decodes valid minimal action', () => {
    const result = decode({
      name: 'testMove',
      type: 'file',
      operator: 'move',
      props: {
        sourceKey: 'uploads/temp/file.pdf',
        destinationKey: 'uploads/permanent/file.pdf',
      },
    })
    expect(result.operator).toBe('move')
    expect(result.props.sourceKey).toBe('uploads/temp/file.pdf')
    expect(result.props.destinationKey).toBe('uploads/permanent/file.pdf')
  })

  test('decodes with template variables', () => {
    const result = decode({
      name: 'dynamicMove',
      type: 'file',
      operator: 'move',
      props: {
        sourceKey: '{{uploadStep.result.key}}',
        destinationKey: 'processed/{{now}}/{{uploadStep.result.filename}}',
      },
    })
    expect(result.props.sourceKey).toBe('{{uploadStep.result.key}}')
  })

  test('rejects missing required props', () => {
    expect(() =>
      decode({
        name: 'test',
        type: 'file',
        operator: 'move',
        props: {},
      })
    ).toThrow()
  })

  test('rejects missing destinationKey', () => {
    expect(() =>
      decode({
        name: 'test',
        type: 'file',
        operator: 'move',
        props: {
          sourceKey: 'uploads/file.pdf',
        },
      })
    ).toThrow()
  })
})
