/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileGetMetadataActionSchema } from './get-metadata'

describe('FileGetMetadataActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FileGetMetadataActionSchema)

  test('decodes valid minimal action', () => {
    const result = decode({
      name: 'testGetMetadata',
      type: 'file',
      operator: 'getMetadata',
      props: {
        key: 'uploads/documents/report.pdf',
      },
    })
    expect(result.operator).toBe('getMetadata')
    expect(result.props.key).toBe('uploads/documents/report.pdf')
  })

  test('decodes with template variable key', () => {
    const result = decode({
      name: 'dynamicMetadata',
      type: 'file',
      operator: 'getMetadata',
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
        operator: 'getMetadata',
        props: {},
      })
    ).toThrow()
  })
})
