/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileCopyActionSchema } from './copy'

describe('FileCopyActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FileCopyActionSchema)

  test('decodes valid minimal action', () => {
    const result = decode({
      name: 'testCopy',
      type: 'file',
      operator: 'copy',
      props: {
        sourceKey: 'uploads/original.pdf',
        destinationKey: 'backups/original.pdf',
      },
    })
    expect(result.operator).toBe('copy')
    expect(result.props.sourceKey).toBe('uploads/original.pdf')
    expect(result.props.destinationKey).toBe('backups/original.pdf')
  })

  test('decodes with template variables', () => {
    const result = decode({
      name: 'dynamicCopy',
      type: 'file',
      operator: 'copy',
      props: {
        sourceKey: '{{uploadStep.result.key}}',
        destinationKey: 'archive/{{now}}/{{uploadStep.result.filename}}',
      },
    })
    expect(result.props.sourceKey).toBe('{{uploadStep.result.key}}')
  })

  test('rejects missing required props', () => {
    expect(() =>
      decode({
        name: 'test',
        type: 'file',
        operator: 'copy',
        props: {},
      })
    ).toThrow()
  })

  test('rejects missing destinationKey', () => {
    expect(() =>
      decode({
        name: 'test',
        type: 'file',
        operator: 'copy',
        props: {
          sourceKey: 'uploads/file.pdf',
        },
      })
    ).toThrow()
  })
})
