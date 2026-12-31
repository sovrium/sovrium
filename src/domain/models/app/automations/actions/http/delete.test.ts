/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { HttpDeleteActionSchema } from './delete'

describe('HttpDeleteActionSchema', () => {
  const decode = Schema.decodeUnknownSync(HttpDeleteActionSchema)

  test('accepts valid DELETE action without body', () => {
    const result = decode({
      name: 'removeUser',
      type: 'http',
      operator: 'delete',
      props: { url: 'https://api.example.com/users/{{userId}}' },
    })
    expect(result.operator).toBe('delete')
    expect(result.props.body).toBeUndefined()
  })

  test('accepts DELETE action with optional body', () => {
    const result = decode({
      name: 'bulkDelete',
      type: 'http',
      operator: 'delete',
      props: {
        url: 'https://api.example.com/users',
        body: { ids: [1, 2, 3] },
      },
    })
    expect(result.props.body).toEqual({ ids: [1, 2, 3] })
  })

  test('rejects wrong operator', () => {
    expect(() =>
      decode({
        name: 'del',
        type: 'http',
        operator: 'post',
        props: { url: 'https://example.com' },
      })
    ).toThrow()
  })
})
