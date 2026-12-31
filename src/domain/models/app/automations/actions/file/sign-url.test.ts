/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileSignUrlActionSchema } from './sign-url'

describe('FileSignUrlActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FileSignUrlActionSchema)

  test('decodes valid minimal action', () => {
    const result = decode({
      name: 'testSignUrl',
      type: 'file',
      operator: 'signUrl',
      props: {
        key: 'uploads/documents/report.pdf',
      },
    })
    expect(result.operator).toBe('signUrl')
    expect(result.props.key).toBe('uploads/documents/report.pdf')
  })

  test('decodes with all optional props', () => {
    const result = decode({
      name: 'fullSignUrl',
      type: 'file',
      operator: 'signUrl',
      props: {
        key: 'uploads/file.pdf',
        expiresIn: 7200,
        operation: 'upload',
      },
    })
    expect(result.props.expiresIn).toBe(7200)
    expect(result.props.operation).toBe('upload')
  })

  test('accepts download operation', () => {
    const result = decode({
      name: 'downloadUrl',
      type: 'file',
      operator: 'signUrl',
      props: {
        key: 'uploads/file.pdf',
        operation: 'download',
      },
    })
    expect(result.props.operation).toBe('download')
  })

  test('rejects missing required props', () => {
    expect(() =>
      decode({
        name: 'test',
        type: 'file',
        operator: 'signUrl',
        props: {},
      })
    ).toThrow()
  })

  test('rejects invalid operation', () => {
    expect(() =>
      decode({
        name: 'test',
        type: 'file',
        operator: 'signUrl',
        props: {
          key: 'uploads/file.pdf',
          operation: 'delete',
        },
      })
    ).toThrow()
  })

  test('rejects non-positive expiresIn', () => {
    expect(() =>
      decode({
        name: 'test',
        type: 'file',
        operator: 'signUrl',
        props: {
          key: 'uploads/file.pdf',
          expiresIn: 0,
        },
      })
    ).toThrow()
  })
})
