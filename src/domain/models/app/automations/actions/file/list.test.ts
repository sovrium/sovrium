/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileListActionSchema } from './list'

describe('FileListActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FileListActionSchema)

  test('decodes valid minimal action', () => {
    const result = decode({
      name: 'testList',
      type: 'file',
      operator: 'list',
      props: {
        prefix: 'uploads/documents/',
      },
    })
    expect(result.operator).toBe('list')
    expect(result.props.prefix).toBe('uploads/documents/')
  })

  test('decodes with all optional props', () => {
    const result = decode({
      name: 'limitedList',
      type: 'file',
      operator: 'list',
      props: {
        prefix: 'uploads/',
        limit: 50,
      },
    })
    expect(result.props.limit).toBe(50)
  })

  test('rejects missing required props', () => {
    expect(() =>
      decode({
        name: 'test',
        type: 'file',
        operator: 'list',
        props: {},
      })
    ).toThrow()
  })

  test('rejects non-positive limit', () => {
    expect(() =>
      decode({
        name: 'test',
        type: 'file',
        operator: 'list',
        props: {
          prefix: 'uploads/',
          limit: 0,
        },
      })
    ).toThrow()
  })

  test('rejects non-integer limit', () => {
    expect(() =>
      decode({
        name: 'test',
        type: 'file',
        operator: 'list',
        props: {
          prefix: 'uploads/',
          limit: 10.5,
        },
      })
    ).toThrow()
  })
})
